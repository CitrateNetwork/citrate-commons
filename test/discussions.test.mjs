// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";

const path = "/CitrateNetwork/citrate-commons/discussions";
const board = "https://github.com" + path;
const atom = (body = "") =>
  '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">' +
  "<id>tag:github.com,2008:" +
  path +
  "</id>" +
  '<link rel="alternate" href="' +
  board +
  '"/><title>Recent discussions</title>' +
  "<updated>2026-12-26T19:57:47-08:00</updated>" +
  body +
  "</feed>";
const entry = (
  id = 1,
  {
    url = board + "/" + id,
    title = "Research &amp;   governance",
    date = "2026-12-26T19:57:47-08:00",
    extra = "",
  } = {},
) =>
  '<entry><link rel="self" href="https://example.invalid/"/>' +
  '<link type="text/html" rel="alternate" href="' +
  url +
  '"/>' +
  "<title>" +
  title +
  "</title><updated>" +
  date +
  "</updated>" +
  "<author><name>A private name</name></author>" +
  '<content type="html"><![CDATA[<img src="https://example.invalid/"/>]]></content>' +
  "<summary><title>Not a title</title><updated>invalid</updated></summary>" +
  extra +
  "</entry>";
const unavailable = { state: "unavailable", checked: null, items: [] };

let sequence = 0;
async function source(t, respond) {
  const { discussions } = await import("../lib/discussions.mjs?test=" + sequence++);
  const fixture = { discussions, calls: [], time: Date.UTC(2026, 11, 27, 4) };
  t.mock.method(Date, "now", () => fixture.time);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const n = fixture.calls.push({ url, options });
    return respond(n, options);
  });
  return fixture;
}

test("the genuine empty board is live and fetches anonymously from the fixed URL only", async (t) => {
  const f = await source(t, () => new Response(atom()));
  const [first, second] = await Promise.all([f.discussions(), f.discussions()]);
  assert.equal(first, second);
  assert.deepEqual(first, { state: "live", checked: new Date(f.time).toISOString(), items: [] });
  assert.equal(f.calls.length, 1);
  const [{ url, options }] = f.calls;
  assert.equal(url, board + ".atom");
  assert.equal(options.redirect, "error");
  assert.equal(options.credentials, "omit");
  assert.equal(options.cache, "no-store");
  assert.deepEqual(Object.keys(options.headers).sort(), ["Accept", "User-Agent"]);
});

test("only unique titles, canonical URLs and UTC updates survive", async (t) => {
  const body =
    entry() +
    entry() +
    entry(9, {
      title: "<![CDATA[Second thread]]>",
      date: "2026-12-27T04:05:06.789Z",
    }).replace(' rel="alternate"', "");
  const f = await source(t, () => new Response(atom(body)));
  const result = await f.discussions();
  assert.deepEqual(result.items, [
    { title: "Research & governance", url: board + "/1", updated: "2026-12-27T03:57:47.000Z" },
    { title: "Second thread", url: board + "/9", updated: "2026-12-27T04:05:06.789Z" },
  ]);
  assert.throws(() => {
    result.items[0].title = "edited";
  });
  assert.throws(() => {
    result.items.pop();
  });
});

test("no previous posts on failed refresh, removal or recovery", async (t) => {
  const f = await source(t, (n) => {
    if (n === 1) return new Response(atom(entry()));
    if (n === 2) throw new Error("unreachable");
    if (n === 3) return new Response(atom(entry(7)));
    return new Response(atom());
  });
  const first = await f.discussions();
  f.time += 299_999;
  assert.equal(await f.discussions(), first);
  f.time++;
  assert.deepEqual(await f.discussions(), unavailable);
  f.time += 29_999;
  assert.deepEqual(await f.discussions(), unavailable);
  assert.equal(f.calls.length, 2);
  f.time++;
  assert.equal((await f.discussions()).items[0].url, board + "/7");
  f.time += 300_000;
  assert.deepEqual(await f.discussions(), {
    state: "live",
    checked: new Date(f.time).toISOString(),
    items: [],
  });
});

test("unsafe destinations, invalid dates, nested or duplicated fields and HTML are discarded", async (t) => {
  const unsafe = [
    board + "/0",
    board + "/01",
    board + "/1/",
    board + "/1#x",
    board + "/1?query=1",
    board + "/1/../2",
    board + "/%31",
    board + "/-1",
    path + "/1",
    board.replace("github.com", "github.com.example.invalid") + "/1",
    board.replace("https:", "http:") + "/1",
    board.replace("citrate-commons", "another-project") + "/1",
    board.replace("github.com", "user@github.com") + "/1",
  ];
  const body =
    unsafe.map((url) => entry(1, { url })).join("") +
    entry(2, { date: "2026-02-30T00:00:00Z" }) +
    entry(3, { date: "2026-12-27" }) +
    entry(4, { title: "<b>nested</b>" }) +
    entry(5, { title: "&lt;img src='x'&gt;" }) +
    entry(6, { title: "<![CDATA[<script>]]>" }) +
    entry(7, { title: " " }) +
    entry(8, { title: "x".repeat(4097) }) +
    entry(9, { extra: "<title>duplicate</title>" }) +
    entry(10, { extra: '<link href="' + board + '/10"/>' }) +
    entry(11).replace("<title>", '<title type="html">') +
    entry(12).replace("<title>", '<title xmlns="urn:other">') +
    entry(13);
  const f = await source(t, () => new Response(atom(body)));
  assert.deepEqual(
    (await f.discussions()).items.map((x) => x.url),
    [board + "/13"],
  );
});

test("at most twenty entries and 260 Unicode code points per title", async (t) => {
  const body = Array.from({ length: 30 }, (_, i) => entry(i + 1, { title: "🚀".repeat(300) })).join("");
  const f = await source(t, () => new Response(atom(body)));
  const { items } = await f.discussions();
  assert.equal(items.length, 20);
  assert.equal(items[19].url, board + "/20");
  assert.equal(items[0].title, "🚀".repeat(260));
});

test("a deadline applies through a stalled body read", async (t) => {
  const abort = new AbortController();
  let timeout;
  t.mock.method(AbortSignal, "timeout", (ms) => {
    timeout = ms;
    return abort.signal;
  });
  const f = await source(
    t,
    (_, { signal }) =>
      new Response(
        new ReadableStream({
          start(controller) {
            signal.addEventListener("abort", () => controller.error(signal.reason));
            queueMicrotask(() => abort.abort());
          },
        }),
      ),
  );
  assert.deepEqual(await f.discussions(), unavailable);
  assert.equal(timeout, 8000);
});

for (const [name, respond] of Object.entries({
  redirect: () => new Response(null, { status: 302 }),
  "unexpected 304": () => new Response(null, { status: 304 }),
  "wrong repository": () => new Response(atom(entry()).replace(path, "/wrong")),
  "duplicate feed ID": () => new Response(atom("<id>tag:github.com,2008:" + path + "</id>")),
  "missing feed ID": () => new Response(atom(entry()).replace(/<id>.*?<\/id>/, "")),
  "wrong namespace": () => new Response(atom(entry()).replace("/Atom", "/NotAtom")),
  "malformed XML": () => new Response(atom(entry()) + "<"),
  DOCTYPE: () => new Response(atom(entry()).replace("<feed ", "<!DOCTYPE feed><feed ")),
  "deep XML": () => new Response(atom(entry() + "<x>".repeat(30) + "</x>".repeat(30))),
  "encoding mismatch": () => new Response(atom().replace("UTF-8", "ISO-8859-1")),
  "invalid UTF-8": () => new Response(Buffer.concat([Buffer.from(atom()), Buffer.from([255])])),
  "over-limit stream": () => new Response(atom(" ".repeat(1_048_576))),
  "over-limit declared size": () => new Response(atom(), { headers: { "content-length": "1048577" } }),
  "no usable entries": () => new Response(atom(entry(0))),
})) {
  test(name + " fails closed", async (t) => {
    const f = await source(t, respond);
    assert.deepEqual(await f.discussions(), unavailable);
    assert.equal(f.calls.length, 1);
  });
}
