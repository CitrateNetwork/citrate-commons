// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { forumLink, forumQuery, mountForum } from "../ui/forum.js";

test("forum links round-trip the search and category across pages, including hash delimiters", () => {
  for (const offset of [0, 50, 100000])
    for (const category of ["", "General", "Research", "Development", "Governance", "Support"])
      for (const q of ["", 'A & B "C"', "C++/#1?%20", "参数 🎲", "a".repeat(120)]) {
        const url = new URL(forumLink({ q, category, offset }), "https://commons.citrate.ai/");
        const [key, tab, extra] = url.hash.split("/");
        assert.equal(key, "#discussions");
        assert.equal(extra, undefined);
        assert.deepEqual(forumQuery(tab), { q, category, offset });
      }
});

test("forum hash keeps only bounded, supported query fields", () => {
  for (const tab of ["-50", "41", "100050", "abc", "Infinity"]) assert.equal(forumQuery(tab).offset, 0);
  assert.equal(forumQuery("0?q=one%00two%E2%80%A8three").q, "one two three");
  assert.ok(forumQuery("0?q=" + "a".repeat(119) + "🎲").q.isWellFormed());
  assert.deepEqual(forumQuery("50?q=" + "a".repeat(121) + "&category=Other&op=session"), {
    q: "a".repeat(120),
    category: "",
    offset: 50,
  });
});

// Drive the actual mount and its handlers. Only the DOM and transport are local to this test.
function view(t, overrides = {}) {
  const elements = {
    q: { value: "" },
    title: { value: "  Share an example  " },
    text: { value: " A\nB " },
    category: { value: "Research" },
    consent: { checked: true },
  };
  for (const field of Object.values(elements)) field.focus = t.mock.fn();
  const nodes = new Map();
  const get = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, { innerHTML: "", elements, focus() {} });
    return nodes.get(selector);
  };
  const root = { querySelector: get };
  for (const [key, value] of Object.entries({
    location: new URL("https://commons.citrate.ai/#discussions"),
    document: {},
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const ctx = {
    user: null,
    esc: (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;"),
    short: (p) => p.id,
    date: (x) => x,
    byline: (item) => item.profile?.name || item.author,
    login: () => '<a href="/auth/login">Sign in</a>',
    isCurrent: () => true,
    loadDiscussions: t.mock.fn(),
    notify: t.mock.fn(),
    api: async (op) =>
      op === "list" ? [{ id: "CIT-0001", title: "How to decide", comments: 1 }] : { items: [], more: false },
    ...overrides,
  };
  return {
    root,
    ctx,
    get,
    elements,
    mount: (tab) => mountForum(root, ctx, { key: "discussions", tab }),
    submit: () => get("#new-topic").onsubmit({ preventDefault() {} }),
  };
}

test("a public forum with no posts still has proposal conversations, GitHub, radar and a new topic link", async (t) => {
  const { root, mount, get, ctx } = view(t);
  await mount();
  assert.match(root.innerHTML, /href="#forum\/new"/);
  assert.match(root.innerHTML, /href="#radar"/);
  assert.match(get("#forum-topics").innerHTML, /No topics yet/);
  assert.match(get("#forum-proposals").innerHTML, /href="#CIT-0001\/discussion"/);
  assert.equal(ctx.loadDiscussions.mock.callCount(), 1);
});

test("topic results link by ID, escape markup, and keep both filters on later pages", async (t) => {
  const topic = {
    id: "09e98457-1b18-46fb-a539-325e6036cc0c",
    title: "<img> Reproduction",
    category: "Research",
    profile: { name: "Public name" },
    replies: 1,
    updated: "2026-12-27",
  };
  const { root, mount, get } = view(t, {
    api: async (op, query) => {
      if (op === "list") return [];
      assert.deepEqual(query, { offset: 50, q: '"<tag>', category: "Research" });
      return { items: [topic], more: true };
    },
  });
  await mount("50?q=%22%3Ctag%3E&category=Research");
  const html = get("#forum-topics").innerHTML;
  assert.doesNotMatch(root.innerHTML + html, /<img>|<tag>/);
  assert.ok(html.includes(`href="#topic/${topic.id}"`));
  assert.match(html, /Public name/);
  assert.match(html, /1 reply\b/);
  assert.match(html, /#discussions\/100\?q=%22%3Ctag%3E&amp;category=Research/);
  assert.match(html, /Previous/);
});

test("topics failing to load can be retried without losing other conversations", async (t) => {
  const { ctx, mount, get } = view(t);
  const api = ctx.api;
  ctx.api = async (op) => {
    if (op === "forum") throw Error("private diagnostic");
    return api(op);
  };
  await mount();
  assert.match(get("#forum-proposals").innerHTML, /How to decide/);
  assert.match(get("#forum-topics").innerHTML, /Try again/);
  assert.doesNotMatch(get("#forum-topics").innerHTML, /private diagnostic/);
  ctx.api = api;
  await get("#retry-forum").onclick();
  assert.match(get("#forum-topics").innerHTML, /No topics yet/);
});

test("a search starts on page one and a late response cannot overwrite the next route", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  let current = true;
  const { get, mount, elements } = view(t, {
    api: async (op) => (op === "forum" ? promise : []),
    isCurrent: () => current,
  });
  const first = mount("100");
  elements.q.value = "  C++ & data  ";
  get("#forum-search").onsubmit({ preventDefault() {} });
  assert.equal(location.hash, "#discussions/0?q=C%2B%2B+%26+data&category=Research");
  current = false;
  get("#forum-topics").innerHTML = "New route";
  resolve({ items: [], more: false });
  await first;
  assert.equal(get("#forum-topics").innerHTML, "New route");
});

test("a remote feed failure leaves the filtered forum and proposal links available", async (t) => {
  const { mount, get } = view(t, {
    loadDiscussions: async () => {
      throw Error("unavailable");
    },
  });
  await mount("0?category=Research");
  assert.match(get("#github").innerHTML, /Try again/);
  assert.match(get("#forum-proposals").innerHTML, /How to decide/);
  assert.match(get("#forum-topics").innerHTML, /Clear filters/);
  assert.doesNotMatch(get("#forum-topics").innerHTML, /No topics yet/);
});

test("a signed-out visitor can sign in before composing", async (t) => {
  const { root, mount } = view(t);
  await mount("new");
  assert.match(root.innerHTML, /href="\/auth\/login"/);
  assert.doesNotMatch(root.innerHTML, /<textarea/);
});

test("a reader can publish exactly the trimmed topic once with explicit consent, then open it", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const write = t.mock.fn(() => promise);
  const { mount, submit, ctx, elements } = view(t, { user: { login: "Reader", member: false }, write });
  await mount("new");
  for (const [field, key, invalid] of [
    ["title", "value", "  1234  "],
    ["title", "value", "x".repeat(141)],
    ["title", "value", "🎲🎲🎲"],
    ["title", "value", "line\u2028break"],
    ["text", "value", "   "],
    ["text", "value", "x".repeat(4001)],
    ["text", "value", "bad\u0000input"],
    ["category", "value", "Unknown"],
    ["consent", "checked", false],
  ]) {
    const value = elements[field][key];
    const calls = elements[field].focus.mock.callCount();
    elements[field][key] = invalid;
    await submit();
    assert.equal(elements[field].focus.mock.callCount(), calls + 1);
    elements[field][key] = value;
  }
  assert.equal(write.mock.callCount(), 0);
  const post = submit();
  await submit();
  assert.equal(write.mock.callCount(), 1);
  assert.deepEqual(write.mock.calls[0].arguments, [
    "topic",
    { title: "Share an example", category: "Research", text: "A\nB", consent: true },
  ]);
  const id = "64420c0b-c70b-47e7-bc60-7e073db49ea1";
  resolve({ id });
  await post;
  assert.equal(location.hash, "#topic/" + id);
  assert.equal(ctx.notify.mock.callCount(), 1);
});

test("an interrupted write retains the draft and a late response cannot redirect another view", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  let active = true;
  const write = t.mock.fn(() => promise);
  write.mock.mockImplementationOnce(async () => {
    throw Error("private diagnostic");
  });
  const { mount, submit, get, elements, ctx } = view(t, {
    user: { login: "Reader" },
    write,
    isCurrent: () => active,
  });
  await mount("new");
  await submit();
  assert.match(get("#topic-error").textContent, /try again/i);
  assert.doesNotMatch(get("#topic-error").textContent, /private diagnostic/);
  assert.equal(elements.text.value, " A\nB ");
  const retry = submit();
  active = false;
  resolve({ id: "64420c0b-c70b-47e7-bc60-7e073db49ea1" });
  await retry;
  assert.equal(write.mock.callCount(), 2);
  assert.deepEqual(write.mock.calls[0].arguments, write.mock.calls[1].arguments);
  assert.equal(location.hash, "#discussions");
  assert.equal(ctx.notify.mock.callCount(), 0);
});
