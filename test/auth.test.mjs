// SPDX-License-Identifier: Apache-2.0
// Run under node --test. Generate ephemeral issuer keys, no real accounts or credentials.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { PUBLIC_PIN } from "../lib/vendor/identity-pin.mjs";
import { parsePins } from "../lib/vendor/jws.mjs";

const origin = "https://commons.citrate.ai";
const issuer = "https://auth.citrate.ai";
const client = "citrate-commons";
const callback = origin + "/auth/callback";
const random = () => randomBytes(32).toString("base64url");
const hash = (data) => createHash("sha256").update(data).digest();
const b64 = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
const pair = (cookie) => cookie.split(";")[0];
const now = () => Math.floor(Date.now() / 1000);
const rejected = (status) => (e) =>
  e.status === status && e.message === (status === 503 ? "Identity unavailable" : "Sign in again");
const rsa = generateKeyPairSync("rsa", { modulusLength: 3072 });
const pq = generateKeyPairSync("ml-dsa-65");
const rsaPub = { kid: "rsa", ...rsa.publicKey.export({ format: "jwk" }) };
const pqPub = { kid: "pq", ...pq.publicKey.export({ format: "jwk" }) };

// Exercise the unmodified auth module in disposable directories. Only the public
// issuer pin and membership adapter are fixtures. The production module has no
// configurable verifier, issuer, callback or signature bypass.
const dir = mkdtempSync(join(tmpdir(), "commons-check-"));
after(() => rmSync(dir, { recursive: true, force: true }));
async function load(tier) {
  const path = join(dir, tier);
  cpSync(new URL("../lib/vendor/", import.meta.url), join(path, "vendor"), { recursive: true });
  cpSync(new URL("../lib/auth.mjs", import.meta.url), join(path, "auth.mjs"));
  writeFileSync(join(path, "transport.mjs"),
    "export * from " + JSON.stringify(new URL("../lib/transport.mjs", import.meta.url).href));
  writeFileSync(
    join(path, "membership.mjs"),
    [
      "export async function memberStatus(access, sub) {",
      '  if (sub === "outage") throw Error("unavailable");',
      '  if (sub !== "active" || !access) return {member:false, voter:null};',
      '  return {member:true, voter:{tokenId:"1"}};',
      "}",
    ].join("\n"),
  );
  if (tier === "integrated") {
    cpSync(new URL("../lib/membership.mjs", import.meta.url), join(path, "membership.mjs"));
  }
  if (tier !== "production") {
    writeFileSync(
      join(path, "vendor/identity-pin.mjs"),
      "export const PUBLIC_PIN = " + JSON.stringify("pq:" + pqPub.pub) + ";",
    );
  }
  return import(pathToFileURL(join(path, "auth.mjs")).href);
}
const auth = await load("disposable");
const pinned = await load("production");
const integrated = await load("integrated");
const key = random();
const accountKey = random();
process.env.COMMONS_SESSION_KEY = key;
process.env.COMMONS_ACCOUNT_KEY = accountKey;

function signed(claims) {
  const body = b64(claims);
  const classic = b64({ alg: "RS256", kid: "rsa", typ: "JWT" });
  const secondary = b64({ alg: "ML-DSA-65", kid: "pq", typ: "JWT" });
  const first = classic + "." + body;
  return {
    id_token: first + "." + sign("RSA-SHA256", Buffer.from(first), rsa.privateKey).toString("base64url"),
    citrate_pq_sig:
      secondary + "." + sign(null, Buffer.from(secondary + "." + body), pq.privateKey).toString("base64url"),
  };
}

async function setup(t, mod = auth) {
  const begun = await mod.beginAuth(origin);
  const start = new URL(begun.url);
  const code = random();
  const redirect = new URL(callback);
  redirect.searchParams.set("state", start.searchParams.get("state"));
  redirect.searchParams.set("code", code);
  const access = random();
  const state = {
    access,
    start,
    redirect,
    transaction: begun.cookie,
    claims: {
      aud: client,
      iss: issuer,
      sub: "active",
      nonce: start.searchParams.get("nonce"),
      iat: now(),
      exp: now() + 3600,
      at_hash: hash(access).subarray(0, 16).toString("base64url"),
    },
    token: {},
    live: { sub: "active" },
    status: {},
    calls: [],
    async finish() {
      return mod.finishAuth(origin, redirect, pair(begun.cookie));
    },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = url.slice(issuer.length);
    state.calls.push({ url, path, options });
    if (state.status[path]) return new Response("private server diagnostic", { status: state.status[path] });
    if (path === "/token") {
      return Response.json({
        access_token: access,
        token_type: "Bearer",
        expires_in: 3600,
        ...signed(state.claims),
        ...state.token,
      });
    }
    if (path === "/jwks") return Response.json({ keys: [rsaPub, pqPub] });
    if (path === "/me") return Response.json(state.live);
    if (path === "/membership/commons") return Response.json(state.standing);
    if (path === "/token/revocation") return new Response(null, { status: 200 });
    throw Error("Unexpected upstream");
  });
  return state;
}

test("federation verifier bytes, stripped derivative and one pinned public key", () => {
  const verify = (name, expected) =>
    assert.equal(
      hash(readFileSync(new URL("../lib/vendor/" + name, import.meta.url))).toString("hex"),
      expected,
    );
  verify("jws.ts", "ff91452eec7c8711d69ca7cf381f1525b79d2f91a9c28a11f2becc596655c05c");
  verify("jws.mjs", "20e78ec9edb225c829fbab6f7b9f232e1d2b11a9b83f490963de9e137c0e7ca4");
  const pins = parsePins(PUBLIC_PIN);
  assert.equal(pins.length, 1);
  assert.equal(pins[0].kid, "citrate-soak-pq-a1058a139f423782");
  assert.equal(
    hash(pins[0].publicKey).toString("hex"),
    "a1058a139f423782aaa0ec14de950aba445a3dc7096c0023f3e00cb494fd8068",
  );
});

test("PKCE authorization, subject-bound session, opaque alias and fresh session checks", async (t) => {
  const s = await setup(t);
  const params = s.start.searchParams;
  assert.equal(s.start.origin + s.start.pathname, issuer + "/auth");
  assert.equal(params.get("scope"), "openid");
  assert.equal(params.get("response_type"), "code");
  assert.equal(params.get("redirect_uri"), callback);
  assert.equal(params.get("client_id"), client);
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.match(params.get("nonce"), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(params.get("state"), params.get("nonce"));
  const done = await s.finish();
  const form = s.calls[0].options.body;
  assert.equal(hash(form.get("code_verifier")).toString("base64url"), params.get("code_challenge"));
  assert.equal(form.get("code"), s.redirect.searchParams.get("code"));
  assert.equal(form.get("redirect_uri"), callback);
  assert.equal(done.clear, auth.clearFlow());
  assert.match(done.clear, /Max-Age=0$/);
  assert.match(
    s.transaction,
    /^__Host-commons-flow=.*; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/,
  );
  assert.match(
    done.cookie,
    /^__Host-commons-session=.*; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+$/,
  );
  assert.ok(Number(done.cookie.split("Max-Age=")[1]) <= 900);
  assert.equal(done.cookie.includes(s.access), false);
  assert.equal(JSON.stringify(done.user).includes(s.claims.sub), false);
  assert.match(done.user.id, /^[A-Za-z0-9_-]{43}$/);
  const current = await auth.authenticate(pair(done.cookie));
  assert.match(current.csrf, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(current.user, done.user);
  assert.equal(current.user.member, true);
  assert.equal(current.user.voter.tokenId, "1");
  assert.deepEqual(
    s.calls.map((c) => c.path),
    ["/token", "/jwks", "/me", "/me"],
  );
  for (const { url, path, options } of s.calls) {
    assert.equal(url, issuer + path);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.headers.Authorization, path === "/me" ? "Bearer " + s.access : undefined);
  }
  const read = await auth.authenticate(pair(done.cookie), { checkMembership: false });
  assert.equal(read.user.id, done.user.id);
  assert.equal(read.user.member, false);
  assert.equal(read.user.voter, null);
  assert.equal(read.csrf, current.csrf);
});

test("only the committed public pin is trusted, even if JWKS advertises a second signing key", async (t) => {
  const s = await setup(t, pinned);
  await assert.rejects(s.finish(), rejected(401));
  assert.deepEqual(
    s.calls.map((c) => c.path),
    ["/token", "/jwks"],
  );
});

test("issuer membership adapter refreshes standing and keeps submission separate from voting", async (t) => {
  const s = await setup(t, integrated);
  s.standing = { sub: s.claims.sub, member: true, address: null };
  const done = await s.finish();
  assert.equal(done.user.member, true);
  assert.equal(done.user.voter, null);
  assert.equal(s.calls.at(-1).url, issuer + "/membership/commons");
  assert.equal(s.calls.at(-1).options.headers.authorization, "Bearer " + s.access);
  for (const standing of [
    { sub: s.claims.sub, member: false, address: null },
    { sub: "other", member: true, address: null },
  ]) {
    s.standing = standing;
    const current = await integrated.authenticate(pair(done.cookie));
    assert.equal(current.user.id, done.user.id);
    assert.equal(current.user.member, false);
    assert.equal(current.user.voter, null);
  }
  s.status["/membership/commons"] = 503;
  const current = await integrated.authenticate(pair(done.cookie));
  assert.equal(current.user.id, done.user.id);
  assert.equal(current.user.member, false);
  assert.equal(current.user.voter, null);
});

test("missing, same and malformed deployment secrets deny session creation", async () => {
  for (const bad of ["", "missing", "A".repeat(43), accountKey]) {
    try {
      process.env.COMMONS_SESSION_KEY = bad;
      await assert.rejects(auth.beginAuth(origin), rejected(503));
    } finally {
      process.env.COMMONS_SESSION_KEY = key;
    }
  }
  try {
    delete process.env.COMMONS_ACCOUNT_KEY;
    await assert.rejects(auth.beginAuth(origin), rejected(503));
  } finally {
    process.env.COMMONS_ACCOUNT_KEY = accountKey;
  }
});

test("origin, callback, transaction substitution and duplicate parameters fail before exchange", async (t) => {
  const s = await setup(t);
  const thirdParty = "https://not-commons.invalid";
  await assert.rejects(auth.beginAuth(thirdParty), rejected(401));
  const another = await auth.beginAuth(origin);
  await assert.rejects(auth.finishAuth(origin, s.redirect, pair(another.cookie)), rejected(401));
  await assert.rejects(auth.finishAuth(thirdParty, s.redirect, pair(s.transaction)), rejected(401));
  const start = s.redirect.href;
  for (const url of [
    start.replace(origin, thirdParty),
    start.replace("callback", "evil"),
    start + "&error=access_denied",
    start + "&state=wrong",
    start + "&code=duplicate",
    start + "&iss=evil",
    start + "#fragment",
    callback + "?code=missingstate",
  ])
    await assert.rejects(auth.finishAuth(origin, new URL(url), pair(s.transaction)), rejected(401));
  assert.equal(s.calls.length, 0);
});

for (const sub of ["ordinary", "outage"]) {
  test("discussion access, no privileged rights for " + sub, async (t) => {
    const s = await setup(t);
    s.live.sub = s.claims.sub = sub;
    const done = await s.finish();
    assert.equal(done.user.member, false);
    assert.equal(done.user.voter, null);
    assert.equal((await auth.authenticate(pair(done.cookie))).user.id, done.user.id);
  });
}

test("signed wrong issuer, audience, nonce, timing, subject, authorized party or token hash rejected", async (t) => {
  const s = await setup(t);
  const valid = s.claims;
  for (const mismatch of [
    { iss: "other" },
    { aud: ["other", client] },
    { azp: "other" },
    { aud: "other" },
    { nonce: "wrong" },
    { exp: now() },
    { iat: now() + 600 },
    { nbf: now() + 600 },
    { sub: "" },
    { at_hash: random() },
  ]) {
    s.claims = { ...valid, ...mismatch };
    await assert.rejects(s.finish(), rejected(401));
  }
  assert.ok(s.calls.every((c) => c.path !== "/me"));
});

test("missing or invalid signature halves and token fields denied", async (t) => {
  const s = await setup(t);
  for (const token of [
    { citrate_pq_sig: undefined },
    { id_token: undefined },
    { citrate_pq_sig: signed({ ...s.claims, sub: "alien" }).citrate_pq_sig },
    { id_token: signed({ ...s.claims, sub: "alien" }).id_token },
    { token_type: "other" },
    { access_token: "" },
    { expires_in: 0 },
  ]) {
    s.token = token;
    await assert.rejects(s.finish(), rejected(401));
  }
  assert.ok(s.calls.every((c) => c.path !== "/me"));
});

test("revocation, userinfo outage and subject mismatch invalidate sessions on the next read", async (t) => {
  const s = await setup(t);
  const done = await s.finish();
  s.live.sub = "reassigned";
  await assert.rejects(auth.authenticate(pair(done.cookie)), rejected(401));
  s.live.sub = "active";
  s.status["/me"] = 401;
  await assert.rejects(auth.authenticate(pair(done.cookie)), rejected(401));
  s.status["/me"] = 500;
  await assert.rejects(auth.authenticate(pair(done.cookie)), rejected(503));
});

test("tampering, duplicate, missing, expired and wrong-purpose cookies denied", async (t) => {
  const s = await setup(t);
  const done = await s.finish();
  const c = pair(done.cookie);
  const swapped = pair(s.transaction).replace("commons-flow", "commons-session");
  const tamper = c.slice(0, -3) + (c.at(-3) === "A" ? "B" : "A") + c.slice(-2);
  for (const bad of ["", swapped, c + "; " + c, c + "!", tamper, undefined]) {
    await assert.rejects(auth.authenticate(bad), rejected(401));
  }
  const late = Date.now() + 901000;
  t.mock.method(Date, "now", () => late);
  await assert.rejects(auth.authenticate(c), rejected(401));
  await assert.rejects(s.finish(), rejected(401));
});

test("session key rotation invalidates cookies without changing the account key", async (t) => {
  const s = await setup(t);
  const done = await s.finish();
  try {
    process.env.COMMONS_SESSION_KEY = random();
    await assert.rejects(auth.authenticate(pair(done.cookie)), rejected(401));
    const login = await auth.beginAuth(origin);
    const params = new URL(login.url).searchParams;
    s.redirect.searchParams.set("state", params.get("state"));
    s.claims.nonce = params.get("nonce");
    const second = await auth.finishAuth(origin, s.redirect, pair(login.cookie));
    assert.equal(second.user.id, done.user.id);
    assert.notEqual(second.cookie, done.cookie);
  } finally {
    process.env.COMMONS_SESSION_KEY = key;
  }
});

test("logout sends exactly the current access token to the authority only", async (t) => {
  const s = await setup(t);
  const done = await s.finish();
  await auth.revokeAuth(pair(done.cookie));
  const { url, options } = s.calls.at(-1);
  assert.equal(url, issuer + "/token/revocation");
  assert.equal(options.method, "POST");
  assert.equal(options.body.get("client_id"), client);
  assert.equal(options.body.get("token"), s.access);
  assert.match(auth.clearAuth(), /^__Host-commons-session=;.*Max-Age=0$/);
});
