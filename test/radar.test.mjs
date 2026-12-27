// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";

const feed = "https://ethereum-magicians.org/latest.rss";
const topic = "https://ethereum-magicians.org/t/example/123";
const pubDate = "Sat, 26 Dec 2026 09:10:18 +0000";
const rss = (body) =>
  '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>' + body + "</channel></rss>";
function row(id = 123, options = {}) {
  const {
    url = topic.replace("123", String(id)),
    title = "Testing &amp; research",
    guid = "topic-" + id,
    date = pubDate,
    extra = "",
  } = options;
  return (
    "<item><title>" +
    title +
    "</title><description><![CDATA[<img src='leak'>]]></description>" +
    "<link>" +
    url +
    "</link><guid>" +
    guid +
    "</guid><pubDate>" +
    date +
    "</pubDate>" +
    extra +
    "</item>"
  );
}
let sequence = 0;
async function source(t, respond) {
  const { radar } = await import("../lib/radar.mjs?test=" + sequence++);
  const fixture = { radar, calls: [], time: Date.UTC(2026, 11, 27) };
  t.mock.method(Date, "now", () => fixture.time);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const n = fixture.calls.push({ url, options });
    return respond(n);
  });
  return fixture;
}

test("only title, category, canonical link, exact GUID and UTC date survive", async (t) => {
  const body =
    row(123, { extra: "<category>AI &amp; governance</category>" }) +
    row(124, { date: "Sun, 27 Dec 2026 02:10:18 +0200", title: "<![CDATA[Compare   tools]]>" });
  const f = await source(t, () => new Response(rss(body)));
  const [one, two] = await Promise.all([f.radar(), f.radar()]);
  assert.equal(one, two);
  assert.equal(one.state, "live");
  assert.equal(one.checked, new Date(f.time).toISOString());
  assert.deepEqual(one.items, [
    {
      title: "Testing & research",
      category: "AI & governance",
      url: topic,
      date: "2026-12-26T09:10:18.000Z",
      guid: "topic-123",
    },
    {
      title: "Compare tools",
      category: "General",
      url: topic.replace("123", "124"),
      date: "2026-12-27T00:10:18.000Z",
      guid: "topic-124",
    },
  ]);
  assert.equal(f.calls.length, 1);
  const [{ url, options }] = f.calls;
  assert.equal(url, feed);
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  assert.equal(options.headers.Authorization, undefined);
  assert.throws(() => {
    one.items[0].title = "edited";
  });
});

test("conditional refresh, shared stale response and recovery keep the last successful time", async (t) => {
  const headers = { etag: '"test"', "last-modified": "Sat, 26 Dec 2026 09:10:18 GMT" };
  const f = await source(t, (n) => {
    if (n === 1) return new Response(rss(row()), { headers });
    if (n === 2) return new Response(null, { status: 304 });
    if (n === 3) throw Error("connection unavailable");
    if (n === 4) return new Response(rss(row(125)));
    return new Response(rss(row(126)));
  });
  const first = await f.radar();
  f.time += 899999;
  assert.equal(await f.radar(), first);
  assert.equal(f.calls.length, 1);
  f.time++;
  const fresh = await f.radar();
  assert.equal(fresh.state, "live");
  assert.notEqual(fresh.checked, first.checked);
  assert.equal(fresh.items, first.items);
  assert.equal(f.calls[1].options.headers["If-None-Match"], headers.etag);
  assert.equal(f.calls[1].options.headers["If-Modified-Since"], headers["last-modified"]);
  f.time += 900000;
  assert.deepEqual(await f.radar(), { ...fresh, state: "stale" });
  f.time += 29999;
  assert.equal((await f.radar()).state, "stale");
  assert.equal(f.calls.length, 3);
  f.time++;
  const recovered = await f.radar();
  assert.equal(recovered.state, "live");
  assert.equal(recovered.items[0].guid, "topic-125");
  f.time += 900000;
  await f.radar();
  assert.equal(f.calls[4].options.headers["If-None-Match"], undefined);
});

test("reject duplicates, unsafe targets, bad dates and nested fields", async (t) => {
  const blocked = [
    "https://other.example/t/topic/123",
    "https://ethereum-magicians.org.evil/t/topic/123",
    "http://ethereum-magicians.org/t/example/123",
    topic + "?invite=x",
    topic + "#id",
    topic + "/../../other",
    "https://ethereum-magicians.org@other.example/t/topic/123",
  ];
  const body =
    row() +
    row(200, { guid: "topic-123" }) +
    row(201, { url: topic }) +
    blocked.map((url, i) => row(202 + i, { url })).join("") +
    row(300, { date: "31 Feb 2026 01:01:00 GMT" }) +
    row(301, { date: "31 Dec 9999 23:59:59 -1200" }) +
    row(302, { title: "<b>Markup</b>" }) +
    row(303, { date: "not a time" }) +
    row(304, { extra: "<link>" + topic + "</link>" }) +
    row(305, { guid: "g".repeat(513) }) +
    row(306, { title: " " }) +
    row(307, { date: "Sun, 27 Dec 2026 08:30:00 +9999" });
  const f = await source(t, () => new Response(rss(body)));
  const result = await f.radar();
  assert.equal(result.state, "live");
  assert.deepEqual(
    result.items.map((x) => x.guid),
    ["topic-123"],
  );
});

test("only first 90 items are projected", async (t) => {
  const f = await source(
    t,
    () => new Response(rss(Array.from({ length: 100 }, (_, i) => row(100 + i)).join(""))),
  );
  assert.equal((await f.radar()).items.length, 90);
});

for (const [name, respond] of Object.entries({
  redirect: () => new Response(null, { status: 302, headers: { location: "https://untrusted.invalid/" } }),
  "unexpected 304": () => new Response(null, { status: 304 }),
  "malformed XML": () => new Response(rss(row()) + "<"),
  "DOCTYPE and entity": () =>
    new Response('<!DOCTYPE rss [<!ENTITY e "x">]><rss version="2.0"><channel>' + row() + "</channel></rss>"),
  "deep XML": () => new Response(rss(row() + "<x>".repeat(30) + "</x>".repeat(30))),
  "incorrect schema": () => new Response(rss(row()).replace("2.0", "1.0")),
  "invalid UTF-8": () => new Response(Buffer.concat([Buffer.from(rss(row())), Buffer.from([255])])),
  "incorrect encoding": () => new Response(rss(row()).replace("UTF-8", "ISO-8859-1")),
  "over-limit stream": () => new Response(rss(row() + " ".repeat(1048576))),
  "over-limit declared size": () => new Response(rss(row()), { headers: { "content-length": "1048577" } }),
  "no usable topics": () => new Response(rss("")),
}))
  test(name + " yields no feed or external navigation", async (t) => {
    const f = await source(t, respond);
    assert.deepEqual(await f.radar(), { state: "unavailable", items: [], checked: null });
    assert.equal(f.calls.length, 1);
  });
