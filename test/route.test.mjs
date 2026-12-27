// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import test, { before, beforeEach } from "node:test";
import route from "../api/commons.js";

const host = "commons.citrate.ai";
const origin = "https://" + host;
const csrf = randomBytes(32).toString("base64url");
const marker = "private-test-content";
const ref = { id: "CIT-0002", revision: "a".repeat(64) };
const comment = { ...ref, text: marker, consent: true };
const ballot = { ...ref, choice: 1, version: 0, confirm: true };
const draft = {
  title: "Publish review windows",
  summary: "Allow participants to plan ahead.",
  body: marker,
  track: "Process",
  origin: "human",
  trace: { test: "Compare the published dates." },
  consent: true,
};
const writes = ["submit", "comment", "vote", "logout"];
const endpoint = (op) => "/api/commons?op=" + op;
let authenticatedRoute;
let principal;
let queries;

// For the authenticated branch only, substitute the verified session and SQL
// transport. Keep route dispatch, CSRF, access checks, consent validation,
// serialization and error mapping intact. No database or issuer connections.
export async function testSession(_cookie, { checkMembership = true } = {}) {
  const user = checkMembership ? principal : { ...principal, member: false, voter: null };
  return { user, csrf };
}
export function testDatabase() {
  function sql(parts) {
    if (!Array.isArray(parts)) return parts;
    const query = parts.join("?");
    queries.push(query);
    if (query.includes("count(*)")) return [{ n: 0 }];
    if (query.includes("FROM submissions")) return [{ id: ref.id }];
    return [];
  }
  sql.json = (value) => value;
  return { begin: (fn) => fn(sql) };
}

before(async () => {
  const target = new URL("../api/commons.js?isolated-test", import.meta.url).href;
  const replacements = new Map([
    ["../lib/auth.mjs", "testSession as authenticate"],
    ["../lib/store.mjs", "testDatabase as database"],
  ]);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      const name = replacements.get(specifier);
      if (context.parentURL !== target || !name) return next(specifier, context);
      const mod = JSON.stringify(new URL(specifier, target).href);
      const source = "export * from " + mod + "; export { " + name + " } from " + JSON.stringify(import.meta.url);
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(source) };
    },
  });
  try {
    authenticatedRoute = (await import(target)).default;
  } finally {
    hook.deregister();
  }
});

beforeEach(async (t) => {
  const original = process.env;
  process.env = {
    COMMONS_ACCOUNT_KEY: randomBytes(32).toString("base64url"),
    COMMONS_SESSION_KEY: randomBytes(32).toString("base64url"),
  };
  t.after(() => { process.env = original; });
  const transport = t.mock.method(globalThis, "fetch", async () => { throw Error("No network in route tests"); });
  t.after(() => assert.equal(transport.mock.callCount(), 0));
  principal = {
    id: "test-actor", login: "Test author", member: true,
    voter: { address: "0x" + "a1".repeat(20), chainId: 40204,
      contract: "0xb35848ea81b1070849641d382b6052b486c7ad3c", tokenId: "7" },
  };
  queries = [];
  const session = await call(authenticatedRoute, endpoint("session"));
  ballot.binding = JSON.parse(session.text).user.binding;
});

async function call(handler, url, { method = "GET", headers = {}, body, chunks = [] } = {}) {
  const req = {
    method, url, body,
    headers: { host, origin, "content-type": "application/json", "x-commons-csrf": csrf,
      "idempotency-key": randomUUID(), ...headers },
    async *[Symbol.asyncIterator]() {
      for (const part of chunks) yield Buffer.from(part);
    },
  };
  const result = { headers: {} };
  await handler(req, {
    setHeader: (name, value) => { result.headers[name.toLowerCase()] = value; },
    set statusCode(value) { result.status = value; },
    end(value) { result.text = value ?? ""; },
  });
  assert.equal(result.headers["cache-control"], "private, no-store");
  assert.equal(result.headers["referrer-policy"], "no-referrer");
  assert.equal(result.headers["x-content-type-options"], "nosniff");
  assert.equal(result.text.includes(marker), false);
  if (result.status >= 400) {
    const error = JSON.parse(result.text);
    assert.deepEqual(Object.keys(error), ["error"]);
    assert.equal(typeof error.error, "string");
    assert.ok(!result.text.includes(csrf));
  }
  return result;
}
const write = (op, body, options = {}) =>
  call(authenticatedRoute, endpoint(op), { method: "POST", body, ...options });

test("real route refuses anonymous writes, private lookups and unsupported methods", async () => {
  for (const op of writes) {
    const url = endpoint(op);
    assert.equal((await call(route, url, { method: "POST", body: comment })).status, 401);
    assert.equal((await call(route, url)).status, 404);
    for (const method of ["PUT", "DELETE", "PATCH", "HEAD"]) {
      assert.equal((await call(route, url, { method })).status, 405);
    }
  }
  assert.equal((await call(route, endpoint("personal"))).status, 401);
  assert.deepEqual(JSON.parse((await call(route, endpoint("session"))).text), { user: null });
});

test("auth entry points require the canonical host, fixed issuer and exact callback", async () => {
  for (const url of ["/auth/login", endpoint("login"), "/auth/callback", endpoint("session"), endpoint("personal")]) {
    for (const bad of [undefined, host + ".invalid", "preview.invalid", host + ":443"]) {
      const r = await call(route, url, { headers: { host: bad, "x-forwarded-host": host } });
      assert.equal(r.status, 403);
      assert.equal(r.headers.location, undefined);
      assert.equal(r.headers["set-cookie"], undefined);
    }
  }
  for (const url of ["/auth/login?redirect_uri=https://example.invalid", endpoint("login")]) {
    const r = await call(route, url);
    assert.equal(r.status, 303);
    const location = new URL(r.headers.location);
    assert.equal(location.origin, "https://auth.citrate.ai");
    assert.equal(location.pathname, "/auth");
    assert.equal(location.searchParams.get("redirect_uri"), origin + "/auth/callback");
    assert.equal(location.searchParams.get("client_id"), "citrate-commons");
    assert.equal(location.searchParams.get("scope"), "openid");
    assert.equal(location.searchParams.get("code_challenge_method"), "S256");
    assert.match(r.headers["set-cookie"][0], /^__Host-commons-flow=.+; Path=\/; Secure; HttpOnly; SameSite=Lax;/);
  }
  const rejected = await call(route, "/auth/callback?code=" + marker);
  assert.equal(rejected.status, 303);
  assert.equal(rejected.headers.location, "/#signin-error");
  assert.equal(rejected.text, "");
});

test("every authenticated write checks origin, host, CSRF, fetch site and content type", async () => {
  for (const op of writes) {
    for (const headers of [
      { origin: undefined }, { origin: "https://evil.invalid" }, { host: host + ".invalid" },
      { "x-commons-csrf": undefined }, { "x-commons-csrf": "z".repeat(43) }, { "sec-fetch-site": "cross-site" },
    ]) assert.equal((await write(op, comment, { headers })).status, 403);
    assert.equal((await write(op, comment, { headers: { "content-type": "text/plain" } })).status, 415);
  }
  assert.equal(queries.length, 0);
});

test("no raw request content leaks on malformed, streamed, oversized or disabled writes", async () => {
  for (const data of ["{" + marker, "[1]", "null", [marker], null, 12]) {
    assert.equal((await write("comment", data)).status, 400);
  }
  assert.equal((await write("comment", undefined, { chunks: ["{", marker] })).status, 400);
  assert.equal((await write("comment", undefined, { chunks: [" ".repeat(32768), marker] })).status, 413);
  assert.equal((await write("comment", { text: marker + "é".repeat(17000) })).status, 413);
  assert.equal((await write("comment", comment, { headers: { "content-length": "40000" } })).status, 413);
  process.env.COMMONS_READ_ONLY = "1";
  assert.equal((await write("comment", comment)).status, 503);
  assert.equal(queries.length, 0);
});

test("real validators require affirmative consent and refuse client identity fields", async () => {
  for (const [op, payload, field] of [
    ["comment", comment, "consent"], ["vote", ballot, "confirm"], ["submit", draft, "consent"],
  ]) {
    for (const value of [false, "true", 1, null, undefined]) {
      assert.equal((await write(op, JSON.stringify({ ...payload, [field]: value }))).status, 400);
    }
    assert.equal((await write(op, { ...payload, member: true })).status, 400);
    assert.equal((await write(op, { ...payload, author: "Other" })).status, 400);
  }
  assert.ok(queries.length > 0);
  assert.ok(queries.every(q => !/INSERT|UPDATE|DELETE/.test(q)));
});

test("only the current authenticated principal can supply membership and voting rights", async () => {
  const voter = principal.voter;
  principal.voter = null;
  principal.member = false;
  assert.equal((await write("submit", draft)).status, 403);
  assert.equal((await write("vote", { ...ballot, voter })).status, 403);
  assert.equal((await write("comment", comment)).status, 200);
  principal.member = true;
  assert.equal((await write("vote", ballot)).status, 403);
  assert.equal((await write("submit", draft)).status, 200);
  principal.voter = voter;
  const voted = await write("vote", ballot);
  assert.equal(voted.status, 200);
  assert.deepEqual(JSON.parse(voted.text), { id: ref.id, choice: 1, version: 1 });
});

test("a voter must review the same Core address and SBT that will be recorded", async () => {
  assert.match(ballot.binding, /^[a-zA-Z0-9_-]{43}$/);
  const initial = principal.voter;
  for (const change of [{ address: "0x" + "bb".repeat(20) }, { tokenId: "28" },
    { chainId: 1 }, { contract: "0x" + "cc".repeat(20) }]) {
    principal.voter = { ...initial, ...change };
    assert.equal((await write("vote", ballot)).status, 409);
  }
  principal.voter = initial;
  assert.equal((await write("vote", { ...ballot, binding: undefined })).status, 409);
  assert.equal((await write("vote", { ...ballot, binding: "wrong" })).status, 409);
  assert.equal(queries.length, 0);
});
