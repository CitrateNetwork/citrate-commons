// SPDX-License-Identifier: Apache-2.0
// CIT-S4.1. Only the dedicated Citrate issuer can establish a subject. See AUTH.md.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { parsePins, verifyDualCompact } from "./vendor/jws.mjs";
import { PUBLIC_PIN } from "./vendor/identity-pin.mjs";
import { memberStatus } from "./membership.mjs";
import { hybridFetch } from "./transport.mjs";

const ORIGIN = "https://commons.citrate.ai";
const CALLBACK = ORIGIN + "/auth/callback";
const ISSUER = "https://auth.citrate.ai";
const CLIENT = "citrate-commons";
const FLOW = "__Host-commons-flow";
const SESSION = "__Host-commons-session";
const PINS = parsePins(PUBLIC_PIN);
const FLOW_TTL = 600;
const SESSION_TTL = 900;
const now = () => Math.floor(Date.now() / 1000);
const random = () => randomBytes(32).toString("base64url");
const digest = (text) => createHash("sha256").update(text).digest();

function fail(status) {
  throw Object.assign(new Error(status === 503 ? "Identity unavailable" : "Sign in again"), { status });
}

function keys() {
  function decode(raw) {
    if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw)) fail(503);
    const key = Buffer.from(raw, "base64url");
    if (key.toString("base64url") !== raw || new Set(key).size < 8) fail(503);
    return key;
  }
  const session = decode(process.env.COMMONS_SESSION_KEY);
  const account = decode(process.env.COMMONS_ACCOUNT_KEY);
  if (session.equals(account)) fail(503);
  return { session, account };
}

const setCookie = (name, value, ttl) =>
  name + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + ttl;
const context = (name) => Buffer.from([ORIGIN, CLIENT, name, "v1"].join("|"));

function seal(name, data, exp) {
  const ttl = exp - now();
  if (ttl < 1) fail(401);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys().session, iv);
  cipher.setAAD(context(name));
  const plaintext = JSON.stringify({ ...data, exp });
  const sealed = Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  if (sealed.length > 2700) fail(503);
  return setCookie(name, sealed.toString("base64url"), ttl);
}

function open(name, header) {
  const prefix = name + "=";
  if (typeof header !== "string") fail(401);
  const matches = header
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x.startsWith(prefix));
  if (matches.length !== 1) fail(401);
  const text = matches[0].slice(prefix.length);
  if (!/^[A-Za-z0-9_-]{40,3600}$/.test(text)) fail(401);
  const bytes = Buffer.from(text, "base64url");
  if (bytes.toString("base64url") !== text) fail(401);
  const secret = keys().session;
  try {
    const cipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(0, 12));
    cipher.setAAD(context(name));
    cipher.setAuthTag(bytes.subarray(-16));
    const data = JSON.parse(
      Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString(),
    );
    if (Number.isSafeInteger(data.exp) && data.exp > now()) return data;
  } catch {
    // No cookie contents or library errors leave the authentication boundary.
  }
  fail(401);
}

export const clearAuth = () => setCookie(SESSION, "", 0);
export const clearFlow = () => setCookie(FLOW, "", 0);

async function request(path, { access, form, empty = false } = {}) {
  const headers = { Accept: "application/json" };
  if (access) headers.Authorization = "Bearer " + access;
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  let response;
  try {
    response = await hybridFetch(ISSUER + path, {
      method: form ? "POST" : "GET",
      headers,
      body: form && new URLSearchParams(form),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    fail(503);
  }
  if ([400, 401, 403].includes(response.status)) fail(401);
  if (!response.ok) fail(503);
  if (empty) return;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 131072) fail(503);
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data) && !data.error) return data;
  } catch {
    // Suppress body fragments, parse errors and transport diagnostics.
  }
  fail(503);
}

export async function beginAuth(origin) {
  if (origin !== ORIGIN) fail(401);
  const flow = { state: random(), nonce: random(), verifier: random() };
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: CALLBACK,
    scope: "openid",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: digest(flow.verifier).toString("base64url"),
    code_challenge_method: "S256",
  });
  return { url: ISSUER + "/auth?" + params, cookie: seal(FLOW, flow, now() + FLOW_TTL) };
}

function checkCallback(origin, url, flow) {
  if (
    origin !== ORIGIN ||
    !(url instanceof URL) ||
    url.origin !== origin ||
    url.pathname !== "/auth/callback" ||
    url.username ||
    url.password ||
    url.hash
  )
    fail(401);
  const p = url.searchParams;
  if (
    p.has("error") ||
    p.getAll("state").length !== 1 ||
    p.getAll("code").length !== 1 ||
    p.getAll("iss").length > 1 ||
    (p.has("iss") && p.get("iss") !== ISSUER)
  )
    fail(401);
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(p.get("state")) ||
    !timingSafeEqual(Buffer.from(flow.state), Buffer.from(p.get("state")))
  )
    fail(401);
  const code = p.get("code");
  if (!/^[A-Za-z0-9._~-]{8,1024}$/.test(code)) fail(401);
  return code;
}

async function verified(tokens, nonce) {
  const access = tokens.access_token;
  if (
    typeof access !== "string" ||
    !/^[A-Za-z0-9._~-]{8,1024}$/.test(access) ||
    typeof tokens.token_type !== "string" ||
    tokens.token_type.toLowerCase() !== "bearer" ||
    !Number.isSafeInteger(tokens.expires_in) ||
    tokens.expires_in <= 0 ||
    typeof tokens.id_token !== "string" ||
    typeof tokens.citrate_pq_sig !== "string"
  )
    fail(401);
  const jwks = await request("/jwks");
  if (!Array.isArray(jwks.keys)) fail(503);
  let claims;
  try {
    ({ claims } = verifyDualCompact(tokens.id_token, tokens.citrate_pq_sig, {
      rsaJwks: jwks.keys.filter((k) => k?.kty === "RSA"),
      pins: PINS,
    }));
  } catch {
    fail(401);
  }
  const audience = Array.isArray(claims.aud) && claims.aud.length === 1 ? claims.aud[0] : claims.aud;
  const t = now();
  if (
    claims.iss !== ISSUER ||
    audience !== CLIENT ||
    (claims.azp !== undefined && claims.azp !== CLIENT) ||
    claims.nonce !== nonce ||
    typeof claims.sub !== "string" ||
    !/^[!-~]{1,255}$/.test(claims.sub) ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= t ||
    !Number.isSafeInteger(claims.iat) ||
    claims.iat > t + 30 ||
    claims.iat < t - FLOW_TTL ||
    claims.exp <= claims.iat ||
    (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > t)) ||
    (claims.at_hash !== undefined && claims.at_hash !== digest(access).subarray(0, 16).toString("base64url"))
  ) {
    fail(401);
  }
  return { access, sub: claims.sub, until: Math.min(t + tokens.expires_in, t + SESSION_TTL, claims.exp) };
}

async function principal({ sub, access }, checkMembership) {
  // /me uses the current account epoch. Never serve a stale subject during an outage.
  const live = await request("/me", { access });
  if (live.sub !== sub || (live.iss !== undefined && live.iss !== ISSUER)) fail(401);
  const id = createHmac("sha256", keys().account)
    .update([ISSUER, CLIENT, sub].join("\0"))
    .digest("base64url");
  const user = { id, login: "Citrate-" + id.slice(0, 12), member: false, voter: null };
  if (!checkMembership) return user;
  try {
    const status = await memberStatus(access, sub);
    if (status.unavailable) user.unavailable = true;
    if (status.member === true) {
      user.member = true;
      user.voter = status.voter ?? null;
    }
  } catch {
    // A membership outage removes privileged actions, not access to ordinary discussion.
    user.unavailable = true;
  }
  return user;
}

export async function finishAuth(origin, url, cookieHeader) {
  const flow = open(FLOW, cookieHeader);
  const code = checkCallback(origin, url, flow);
  const tokens = await request("/token", {
    form: {
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      client_id: CLIENT,
      code_verifier: flow.verifier,
    },
  });
  const { sub, access, until } = await verified(tokens, flow.nonce);
  const user = await principal({ sub, access }, true);
  if (flow.exp <= now()) fail(401);
  const cookie = seal(SESSION, { sub, access, csrf: random() }, until);
  return { cookie, clear: clearFlow(), user };
}

export async function authenticate(cookieHeader, { checkMembership = true } = {}) {
  const session = open(SESSION, cookieHeader);
  const user = await principal(session, checkMembership);
  if (session.exp <= now()) fail(401);
  return { user, csrf: session.csrf };
}

export async function revokeAuth(cookieHeader) {
  const { access } = open(SESSION, cookieHeader);
  await request("/token/revocation", {
    form: { client_id: CLIENT, token: access, token_type_hint: "access_token" },
    empty: true,
  });
}
