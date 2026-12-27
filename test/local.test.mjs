// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import test from "node:test";
import { createLocalServer } from "../local.mjs";

const id = "c6a18aba-7d9a-4cf0-8196-9753eeecf49f";
const focus = "da411a27-1e1e-4547-87e4-d24b6997b615";

async function setup(t, responder = () => Response.json([])) {
  const calls = [];
  const server = await createLocalServer({
    // Do not write a build or use an outside network in these tests.
    directory: new URL("../ui/", import.meta.url),
    fetcher: async (url, options) => {
      calls.push({ url: url.href, options });
      return responder(url);
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  function read(path, options = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        { hostname: "127.0.0.1", port: server.address().port, path, agent: false, ...options },
        async (res) => {
          try {
            let body = "";
            res.setEncoding("utf8");
            for await (const part of res) body += part;
            resolve({ status: res.statusCode, headers: res.headers, body });
          } catch (error) {
            reject(error);
          }
        },
      );
      req.on("error", reject);
      req.end();
    });
  }
  return { read, calls };
}

test("the header and favicon share a self-contained mark with four Citrate icons", async (t) => {
  const { read, calls } = await setup(t);
  const page = (await read("/")).body;
  assert.match(page, /<link rel="icon" href="\/mark\.svg"/);
  assert.match(page, /<img src="\/mark\.svg" alt=""/);
  const { status, headers, body } = await read("/mark.svg");
  assert.equal(status, 200);
  assert.match(headers["content-type"], /^image\/svg\+xml/);
  assert.equal(body.match(/<use\b/g)?.length, 4);
  assert.equal(body.match(/(?:xlink:)?href="#citrate"/g)?.length, 4);
  assert.equal(body.match(/rotate\(180\)/g)?.length, 1);
  assert.doesNotMatch(body, /<(?:image|script|foreignObject)\b/i);
  assert.equal(calls.length, 0);
});

test("serve only the known public files, never server code, dotfiles or query paths", async (t) => {
  const { read, calls } = await setup(t);
  for (const filename of [
    "",
    "index.html",
    "main.js",
    "motion.js",
    "loader.js",
    "torus.js",
    "style.css",
    "mark.svg",
    "orbit.svg",
    "studio.css",
    "studio.js",
    "format.js",
    "comms.js",
    "community.js",
    "community.css",
    "forum.js",
    "forum.css",
    "profile.js",
    "profile.css",
  ]) {
    const response = await read("/" + filename);
    assert.equal(response.status, 200, filename);
    assert.ok(response.body.length);
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    if (filename.endsWith(".js")) assert.match(response.headers["content-type"], /^text\/javascript/);
    if (filename.endsWith(".css")) assert.match(response.headers["content-type"], /^text\/css/);
    assert.match(response.headers["content-security-policy"], /frame-ancestors 'none'/);
  }
  for (const path of [
    "/.env",
    "/schema.sql",
    "/api/commons.js",
    "/../lib/store.mjs",
    "/lib/forum.mjs",
    "/lib/profile.mjs",
    "/profile.js?user=other",
    "/main.js?extra",
    "//example.org",
    "/%2e%2e/.git/config",
    "/auth/callback?code=invalid",
  ]) {
    assert.equal((await read(path)).status, 404, path);
  }
  assert.equal(calls.length, 0);
});

test("local session stays anonymous and an explicit login leaves for the fixed hosted origin", async (t) => {
  const { read, calls } = await setup(t);
  const session = await read("/api/commons?op=session", { headers: { cookie: "ignored=sample" } });
  assert.equal(session.status, 200);
  assert.deepEqual(JSON.parse(session.body), { user: null });
  assert.equal(session.headers["set-cookie"], undefined);
  const login = await read("/auth/login");
  assert.equal(login.status, 303);
  assert.equal(login.headers.location, "https://commons.citrate.ai/auth/login");
  assert.equal(login.headers["set-cookie"], undefined);
  assert.equal((await read("/auth/login?returnTo=https://example.org")).status, 404);
  assert.equal(calls.length, 0);
});

test("only public parameters reach the fixed upstream with no header forwarding", async (t) => {
  const { read, calls } = await setup(t, () =>
    Response.json({ ok: true }, { headers: { "Set-Cookie": "remote=example", "X-Remote": "bad" } }),
  );
  const idea = "IDEA-" + id;
  const cases = [
    ["op=list", "op=list"],
    ["offset=50&op=list", "op=list&offset=50"],
    ["offset=0&op=detail&id=CIT-0002", "op=detail&id=CIT-0002&offset=0"],
    ["op=detail&id=" + idea, "op=detail&id=" + idea],
    [`focus=${focus}&op=detail&id=CIT-0002`, `op=detail&id=CIT-0002&focus=${focus}`],
    ["op=forum", "op=forum"],
    ["op=forum&category=&q=&offset=0", "op=forum&offset=0"],
    [
      "offset=50&q=chain%20%26%20node&op=forum&category=Research",
      "op=forum&category=Research&q=chain+%26+node&offset=50",
    ],
    ["op=forum&q=" + "a".repeat(120), "op=forum&q=" + "a".repeat(120)],
    [`op=topic&id=${id}`, `op=topic&id=${id}`],
    [`offset=0&op=topic&focus=${focus}&id=${id}`, `op=topic&id=${id}&focus=${focus}&offset=0`],
    [`id=${id}&op=profile`, `op=profile&id=${id}`],
    ["op=radar", "op=radar"],
    ["op=discussions", "op=discussions"],
  ];
  for (const [input, expected] of cases) {
    const result = await read("/api/commons?" + input, {
      headers: {
        Cookie: "ignored=test", Authorization: "ignored", Referer: "https://example.org/",
        "X-Commons-CSRF": "ignored", "Idempotency-Key": "ignored",
      },
    });
    assert.equal(result.status, 200, input);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.equal(result.headers["set-cookie"], undefined);
    assert.equal(result.headers["x-remote"], undefined);
    const { url, options } = calls.at(-1);
    assert.equal(url, "https://citrate-commons.vercel.app/api/commons?" + expected);
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.deepEqual(options.headers, { Accept: "application/json" });
    assert.equal(options.body, undefined);
  }
  assert.equal(calls.length, cases.length);
});

test("reject invalid hosts, foreign origins, ambiguous reads and all writes before upstream access", async (t) => {
  const { read, calls } = await setup(t);
  const prefix = "/api/commons?";
  for (const headers of [{ Host: "localhost:4185" }, { Origin: "https://example.org" }]) {
    assert.equal((await read(prefix + "op=list", { headers })).status, 403);
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const result = await read(prefix + "op=vote", { method });
    assert.equal(result.status, 405);
    assert.equal(result.headers.allow, "GET");
  }
  for (const op of ["topic", "reply", "profile"]) {
    const result = await read(prefix + "op=" + op, { method: "POST" });
    assert.equal(result.status, 405);
    assert.equal(result.headers.allow, "GET");
  }
  for (const bad of [
    "op=personal",
    "op=dashboard",
    "op=dashboard&id=" + id,
    "op=reply",
    "op=profile",
    "op=profile&id=CIT-0001",
    "op=profile&id=" + id + "&offset=0",
    "op=profile&id=" + id + "&actor=other",
    "op=profile&id=" + id + "&id=" + focus,
    "op=topic",
    "op=topic&id=invalid",
    "op=topic&id=" + id + "&focus=invalid",
    "op=topic&id=" + id + "&focus=" + focus + "&focus=" + id,
    "op=topic&id=" + id + "&offset=100001",
    "op=detail&id=CIT-0002&focus=invalid",
    "op=forum&op=dashboard",
    "op=forum&category=Unknown",
    "op=forum&category=Research&category=Support",
    "op=forum&q=" + "a".repeat(121),
    "op=forum&q=one%00two",
    "op=forum&q=one%C2%80two",
    "op=forum&q=one%E2%80%A8two",
    "op=forum&q=one&q=two",
    "op=forum&offset=-1",
    "op=forum&actor=other",
    "op=forum&csrf=private",
    "op=callback",
    "op=login",
    "op=logout",
    "op=comment",
    "op=vote",
    "op=submit",
    "op=detail",
    "op=detail&id=CIT-0002&id=CIT-0001",
    "op=detail&id=IDEA-not-uuid",
    "op=detail&id=https%3A%2F%2Fexample.org",
    "op=radar&offset=2",
    "op=radar&code=abc",
    "op=discussions&id=CIT-0002",
    "op=discussions&offset=0",
    "op=session&scope=admin",
    "op=list&op=session",
    "op=list&id=CIT-0001",
    "op=list&offset=-1",
    "op=list&offset=100001",
    "op=list&offset=1.5",
    "op=list&offset=2&offset=0",
    "op=list&offset=0%26op%3Dsubmit",
  ]) {
    assert.equal((await read(prefix + bad)).status, 400, bad);
  }
  assert.equal(calls.length, 0);
});

test("fail closed on redirects, upstream errors, wrong MIME, broken JSON and oversized data", async (t) => {
  const replies = [
    () => Response.redirect("https://example.org/", 302),
    () => new Response("hidden", { status: 404 }),
    () => new Response("hidden", { status: 503 }),
    () => new Response("hidden", { headers: { "Content-Type": "text/html" } }),
    () => new Response("hidden", { headers: { "Content-Type": "application/json" } }),
    () => Response.json("hidden".repeat(360000)),
    () => {
      throw new Error("hidden");
    },
  ];
  const { read, calls } = await setup(t, () => replies.shift()());
  for (const code of [502, 404, 502, 502, 502, 502, 502]) {
    const result = await read("/api/commons?op=list");
    assert.equal(result.status, code);
    assert.equal(result.headers.location, undefined);
    assert.doesNotMatch(result.body, /hidden/);
  }
  assert.equal(calls.length, 7);
});
