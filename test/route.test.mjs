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
const topicId = randomUUID();
const profileId = randomUUID();
const topic = { title: "Proposal timing", category: "Governance", text: marker, consent: true };
const reply = { id: topicId, text: marker, consent: true };
const profile = { name: "Reader", bio: marker, published: false, version: 0 };
const changes = { submit: draft, comment, vote: ballot, topic, reply, profile };
const writes = [...Object.keys(changes), "logout"];
const endpoint = (op) => "/api/commons?op=" + op;
let authenticatedRoute;
let principal;
let queries;
let lookups;
let membershipChecks;

// For the authenticated branch only, substitute the verified session and SQL
// transport. Keep route dispatch, CSRF, access checks, consent validation,
// serialization and error mapping intact. No database or issuer connections.
export async function testSession(_cookie, { checkMembership = true } = {}) {
  membershipChecks.push(checkMembership);
  const user = checkMembership ? principal : { ...principal, member: false, voter: null };
  return { user, csrf };
}
export function testDatabase() {
  function sql(parts, ...values) {
    if (!Array.isArray(parts)) return parts;
    const query = parts.join("?");
    // postgres.js also uses the SQL tag for interpolated fragments.
    if (!/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/.test(query)) return query;
    queries.push(query);
    if (query.includes("FROM owner LEFT JOIN profiles")) {
      lookups.push(values[0]);
      return [{ activity: [], replies: [] }];
    }
    if (query.includes("SELECT choice,version FROM ballots")) {
      lookups.push(values[1]);
      return [{ choice: -1, version: 2 }];
    }
    if (query.includes("FROM profiles WHERE id="))
      return [{ id: profileId, name: "Public name", bio: "", activity: [] }];
    if (query.includes("INSERT INTO profiles")) return [{ id: profileId, version: 1 }];
    if (query.includes("FROM forum_topics WHERE id=")) return [{ id: topicId }];
    if (query.includes("FROM forum_topics t") && query.includes("thread.*"))
      return [{ id: topicId, title: topic.title, comments: [], more: false }];
    if (query.includes("FROM forum_topics t"))
      return [{ id: topicId, title: topic.title, category: topic.category }];
    if (query.includes("count(*)")) return [{ n: 0 }];
    if (query.includes("FROM submissions")) return [{ id: ref.id }];
    return [];
  }
  sql.json = (value) => value;
  sql.begin = (fn) => fn(sql);
  return sql;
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
  lookups = [];
  membershipChecks = [];
  const session = await call(authenticatedRoute, endpoint("session"));
  ballot.binding = JSON.parse(session.text).user.binding;
  membershipChecks.length = 0;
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
    assert.equal((await call(route, url, { method: "POST", body: changes[op] })).status, 401, op);
    if (op !== "topic" && op !== "profile") assert.equal((await call(route, url)).status, 404);
    for (const method of ["PUT", "DELETE", "PATCH", "HEAD"]) {
      assert.equal((await call(route, url, { method })).status, 405);
    }
  }
  assert.equal((await call(route, endpoint("personal"))).status, 401);
  assert.equal((await call(route, endpoint("dashboard"))).status, 401);
  assert.deepEqual(JSON.parse((await call(route, endpoint("session"))).text), { user: null });
});

test("auth entry points require the canonical host, fixed issuer and exact callback", async () => {
  for (const url of ["/auth/login", endpoint("login"), "/auth/callback", endpoint("session"), endpoint("personal"), endpoint("dashboard")]) {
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
    ]) assert.equal((await write(op, changes[op], { headers })).status, 403, op);
    assert.equal((await write(op, changes[op], { headers: { "content-type": "text/plain" } })).status, 415, op);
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
  for (const [op, payload] of Object.entries(changes))
    assert.equal((await write(op, payload)).status, 503, op);
  assert.equal(queries.length, 0);
});

test("real validators require affirmative consent and refuse client identity fields", async () => {
  for (const [op, payload, field] of [
    ["comment", comment, "consent"], ["vote", ballot, "confirm"], ["submit", draft, "consent"],
    ["topic", topic, "consent"], ["reply", reply, "consent"],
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

test("private reads require the active tab's session and use only its authenticated actor", async () => {
  const stale = randomBytes(32).toString("base64url");
  const personal = endpoint("personal") + "&id=" + ref.id;
  const dashboard = endpoint("dashboard");
  for (const url of [personal, dashboard]) {
    for (const token of [undefined, "short", stale]) {
      const denied = await call(authenticatedRoute, url, { headers: { "x-commons-csrf": token } });
      assert.equal(denied.status, 403);
    }
  }
  assert.equal(queries.length, 0);
  process.env.COMMONS_READ_ONLY = "1";
  principal.member = false;
  principal.voter = null;
  const ballotView = await call(authenticatedRoute, personal);
  assert.equal(ballotView.status, 200);
  assert.deepEqual(JSON.parse(ballotView.text), { choice: -1, version: 2 });
  const home = await call(authenticatedRoute, dashboard);
  assert.equal(home.status, 200);
  assert.deepEqual(JSON.parse(home.text), {
    profile: { id: null, name: "", bio: "", published: false, version: 0 },
    activity: [],
    replies: [],
  });
  assert.deepEqual(lookups, [principal.id, principal.id]);
  assert.ok(membershipChecks.every((required) => !required));
});

test("public forum, topic and profile reads are available on preview hosts without authentication", async () => {
  process.env.COMMONS_READ_ONLY = "1";
  const headers = { host: "preview.invalid", "x-commons-csrf": undefined };
  for (const [op, expected] of [
    ["forum&category=Governance&q=timing&offset=0", {
      items: [{ id: topicId, title: topic.title, category: topic.category }], more: false,
    }],
    ["topic&id=" + topicId, { id: topicId, title: topic.title, comments: [], more: false }],
    ["profile&id=" + profileId, { id: profileId, name: "Public name", bio: "", activity: [] }],
  ]) {
    const response = await call(authenticatedRoute, endpoint(op), { headers });
    assert.equal(response.status, 200, op);
    assert.deepEqual(JSON.parse(response.text), expected);
  }
  assert.deepEqual(membershipChecks, []);
});

test("ambiguous and malformed public queries stop before the first SQL statement", async () => {
  for (const op of [
    "forum&op=dashboard",
    "forum&q=first&q=second",
    "forum&category=Unknown",
    "forum&q=" + "x".repeat(121),
    "forum&offset=-1",
    "topic&id=" + topicId + "&id=" + randomUUID(),
    "topic&id=" + topicId + "&focus=wrong",
    "profile&id=" + profileId + "&id=" + randomUUID(),
  ]) {
    assert.equal((await call(authenticatedRoute, endpoint(op))).status, 400, op);
  }
  assert.equal((await call(authenticatedRoute, endpoint("profile&id=unknown"))).status, 404);
  assert.equal(queries.length, 0);
  assert.deepEqual(membershipChecks, []);
});

test("a membership outage blocks a ballot while account-only writes continue without membership checks", async () => {
  Object.assign(principal, { unavailable: true, voter: null, member: false });
  const session = JSON.parse((await call(authenticatedRoute, endpoint("session"))).text);
  assert.deepEqual(session.user, {
    login: principal.login, member: false, voter: null, unavailable: true, binding: null,
  });
  assert.equal((await write("vote", ballot)).status, 503);
  assert.equal(queries.length, 0);
  assert.deepEqual(membershipChecks, [true, true]);
  membershipChecks.length = 0;
  for (const [op, payload] of Object.entries({ topic, reply, profile, comment })) {
    const response = await write(op, payload);
    assert.equal(response.status, 200, op);
    const receipt = JSON.parse(response.text);
    if (op === "profile") assert.deepEqual(receipt, { id: profileId, version: 1 });
    else if (op === "topic") assert.match(receipt.id, /^[a-f0-9-]{36}$/);
    else {
      assert.equal(receipt.id, payload.id);
      assert.match(receipt.comment, /^[a-f0-9-]{36}$/);
    }
  }
  assert.deepEqual(membershipChecks, [false, false, false, false]);
});

test("profile changes reject client account fields and require an explicit visibility choice", async () => {
  for (const fields of [
    { actor: "another" }, { member: true }, { id: profileId }, { published: undefined }, { published: "true" },
  ]) {
    assert.equal((await write("profile", { ...profile, ...fields })).status, 400);
  }
  assert.ok(queries.every((q) => !/INSERT|UPDATE|DELETE/.test(q)));
});
