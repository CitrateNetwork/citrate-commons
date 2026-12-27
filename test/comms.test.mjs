// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposalCitation, channelURL, mountComms } from "../ui/comms.js";

const proposal = { id: "CIT-0002", title: "Evidence\naggregation", revision: "a1".repeat(32) };
const uuid = "12345678-4321-4123-a678-123456789abc";
const origin = "https://communications.citrate.ai/w";
const url = origin + "/test-workspace/comms/" + uuid;

test("references include exactly the public text, revision and canonical Commons link", () => {
  assert.equal(proposalCitation({ ...proposal, private: "discard" }),
    "CIT-0002 · Evidence aggregation\nRevision " + proposal.revision + "\nhttps://commons.citrate.ai/#CIT-0002");
  assert.ok(proposalCitation({ ...proposal, id: "IDEA-" + uuid }).endsWith("#IDEA-" + uuid));
  assert.throws(() => proposalCitation({ ...proposal, id: "CIT-0001/other" }));
  assert.throws(() => proposalCitation({ ...proposal, revision: "a1" }));
});

test("allow only canonical workspace channels without invitations or credentials", () => {
  assert.equal(channelURL(url), url);
  for (const other of [
    undefined, null, "", url + "/", url + "?invite=x", url + "#anything", url + "\n",
    url.replace("https:", "http:"), url.replace("https://", "https://someone@"),
    url.replace(".ai/w", ".ai.invalid/w"), url.replace(".ai/w", ".ai:443/w"),
    url.replace("test-workspace", "%74est"), url.replace("test-workspace", ".."),
    url.replace("test-workspace", "-bad"), url.replace("/comms/", "/invite/"),
    url.replace(uuid, uuid.toUpperCase()), url.replace("-4123-", "-1123-")
  ]) assert.equal(channelURL(other), null);
});

// Deliberately provide no network, persistent storage or markup parser.
class Node {
  children = [];
  handlers = {};
  constructor(tag) { this.tag = tag; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  addEventListener(key, callback) { this.handlers[key] = callback; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  find(tag) { return [this, ...this.children.flatMap(child => child.find("*"))].filter(n => tag === "*" || n.tag === tag); }
}

test("one explicit copy, manual fallback and removable shortcut scoped to the active view", async t => {
  const restore = ["document", "navigator"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of restore) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const copied = [];
  const clipboard = { writeText: x => copied.push(x) };
  Object.defineProperty(globalThis, "document", { value: { createElement: tag => new Node(tag) }, configurable: true });
  Object.defineProperty(globalThis, "navigator", { value: { clipboard }, configurable: true });
  const page = new Node("div");
  mountComms(page, { user: null, proposal });
  assert.equal(page.find("input").length, 0);
  assert.equal(page.find("a")[0].href, origin);
  assert.deepEqual(copied, []);
  await page.find("button")[0].handlers.click();
  assert.deepEqual(copied, [proposalCitation(proposal)]);
  clipboard.writeText = () => { throw new Error("denied"); };
  await page.find("button")[0].handlers.click();
  assert.equal(page.find("textarea")[0].value, proposalCitation(proposal));
  assert.ok(page.find("textarea")[0].selected);
  mountComms(page, { user: { login: "public" }, proposal });
  const input = page.find("input")[0];
  input.value = url + "?invite=secret";
  page.find("button")[1].handlers.click();
  assert.equal(input.value, "");
  assert.equal(page.find("a").length, 1);
  input.value = url;
  page.find("button")[1].handlers.click();
  assert.equal(page.find("a")[1].href, url);
  for (const link of page.find("a")) {
    assert.equal(link.rel, "noopener noreferrer");
    assert.equal(link.referrerPolicy, "no-referrer");
  }
  page.find("button")[1].handlers.click();
  assert.equal(page.find("a").length, 1);
  input.value = url;
  page.find("button")[1].handlers.click();
  mountComms(page, { user: { login: "another" }, proposal });
  assert.equal(page.find("a").length, 1);
});
