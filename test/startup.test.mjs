// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";

const proposal = (title) => ({
  title,
  id: "CIT-0001",
  track: "Process",
  status: "Draft",
  summary: "",
  comments: 0,
  up: 0,
  down: 0,
});

// Run the real entry module. The load event never fires, so motion stays deferred.
async function start(t, hash = "") {
  const window = new EventTarget();
  window.scrollTo = () => {};
  const location = new URL("https://commons.citrate.ai/" + hash);
  const nodes = Object.create(null);
  const get = (id) => (nodes[id] ??= { isConnected: true, innerHTML: "", close() {} });
  const document = Object.assign(new EventTarget(), {
    readyState: "loading",
    getElementById: get,
    querySelectorAll: () => [],
  });
  const globals = { window, location, document, addEventListener: window.addEventListener.bind(window) };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  t.mock.method(globalThis, "setInterval", () => {});
  const requests = new Map();
  t.mock.method(globalThis, "fetch", (url) => {
    const query = new URL(url, location).searchParams;
    const key = query.get("op") + (query.has("offset") ? "/" + query.get("offset") : "");
    const { resolve, promise } = Promise.withResolvers();
    requests.set(key, (body) => resolve(Response.json(body)));
    return promise;
  });
  await import("../ui/main.js?startup=" + encodeURIComponent(hash));
  await settle();
  return {
    get,
    requests,
    async visit(next) {
      location.hash = next;
      window.dispatchEvent(new Event("hashchange"));
      await settle();
    },
  };
}

test("public home renders during session verification and account waits for its owner", async (t) => {
  const { get, requests, visit } = await start(t);
  assert.deepEqual([...requests.keys()].sort(), ["list", "radar", "session"]);
  assert.match(get("main").innerHTML, /class="hero/);
  assert.match(get("main").innerHTML, /id="cards"/);
  requests.get("list")([proposal("Founding charter")]);
  await settle();
  assert.match(get("cards").innerHTML, /Founding charter/);
  requests.get("radar")({ items: [], state: "live" });
  await visit("#account");
  assert.match(get("main").innerHTML, /Loading/);
  assert.doesNotMatch(get("main").innerHTML, /\/auth\/login|Verified reader/);
  requests.get("session")({ user: { login: "Verified reader", member: false } });
  await settle();
  assert.match(get("main").innerHTML, /Verified reader/);
  assert.equal(get("account").href, "#account");
});

test("session resolution leaves the newer public route intact", async (t) => {
  const { get, requests, visit } = await start(t, "#account");
  await visit("#guide");
  const guide = get("main").innerHTML;
  assert.match(guide, /Contributor guide/);
  requests.get("session")({ user: { login: "Verified reader" } });
  await settle();
  assert.equal(get("main").innerHTML, guide);
  assert.equal(get("account").href, "#account");
});

test("late results from the previous page cannot replace the current filter data", async (t) => {
  const { get, requests, visit } = await start(t, "#proposals");
  requests.get("session")({ user: null });
  await visit("#proposals/50");
  requests.get("list/50")([proposal("Current page")]);
  await settle();
  assert.match(get("main").innerHTML, /Current page/);
  requests.get("list/0")([proposal("Previous page")]);
  await settle();
  get("find").oninput({ target: { value: "page" } });
  assert.match(get("rows").innerHTML, /Current page/);
  assert.doesNotMatch(get("rows").innerHTML, /Previous page/);
});
