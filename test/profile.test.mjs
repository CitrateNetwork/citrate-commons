// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { profileWrite, profile, dashboard } from "../lib/profile.mjs";
import { profileDocument, mountProfile } from "../ui/profile.js";

const identity = { id: "private account", login: "Alias", member: true };
const id = "66420c0b-c70b-47e7-bc60-7e073db49ea1";
const saved = { name: "Contributor", bio: "Research", published: false, version: 1 };

test("profile validation rejects identity changes, ambiguous permission and malformed fields before storage", async () => {
  for (const input of [
    undefined,
    null,
    false,
    {},
    [],
    Object.create(saved),
    { name: "New", bio: "", version: 0 },
    ...[
      { id },
      { actor: "other" },
      { member: true },
      { choice: 1 },
      { email: "private" },
      { published: "false" },
      { published: 1 },
      { published: null },
      { version: "0" },
      { version: -1 },
      { version: 0.3 },
      { version: 2 ** 31 },
      { name: null },
      { name: ["A"] },
      { name: "a".repeat(61) },
      { name: "bad\nname" },
      { name: "\u200b  ", published: true },
      { name: " ", published: true },
      { bio: 3 },
      { bio: "a".repeat(321) },
      { bio: "bad\0text" },
      { bio: "\ud801" },
      { bio: "\u202e" },
      { bio: "name@example.com" },
      { name: "user＠example.com" },
    ].map((patch) => ({ ...saved, ...patch })),
  ])
    await assert.rejects(profileWrite(null, identity, input), { status: 400 });
  await assert.rejects(profileWrite(null, null, saved), { status: 401 });
  await assert.rejects(dashboard(null, {}), { status: 401 });
  for (const malformed of [null, [id], "", identity.id, "invalid", id + " "])
    await assert.rejects(profile(null, malformed), { status: 404 });
});

test("portable JSON-LD exports only the name, bio and canonical public profile link", () => {
  const data = profileDocument({
    ...saved,
    id,
    published: true,
    actor: identity.id,
    email: "private",
    sub: "private",
    member: true,
    voter: { address: "private" },
    choice: 1,
    replies: ["private"],
    activity: ["private"],
  });
  assert.deepEqual(data, {
    "@context": "https://schema.org",
    "@type": "Person",
    name: saved.name,
    description: saved.bio,
    url: "https://commons.citrate.ai/#profile/" + id,
  });
});

// Exercise actual page handlers without a browser or live account.
function view(t, overrides = {}) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = {};
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete globalThis.document;
  });
  const elements = {
    display: { value: "New name", focus: t.mock.fn() },
    bio: { value: "New bio" },
    published: { checked: false },
  };
  const nodes = new Map();
  function get(selector) {
    if (!nodes.has(selector)) nodes.set(selector, { elements, querySelector: get });
    return nodes.get(selector);
  }
  const root = get("main");
  const ctx = {
    user: identity,
    external: () => "",
    login: () => "Sign in",
    date: (date) => date,
    isCurrent: () => true,
    notify: t.mock.fn(),
    refresh: t.mock.fn(),
    write: t.mock.fn(),
    esc: (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;"),
    api: async () => ({ profile: { id, ...saved }, activity: [], replies: [] }),
    ...overrides,
  };
  return {
    root,
    ctx,
    elements,
    get,
    mount: (publicId = "") => mountProfile(root, ctx, publicId),
    submit: () => get("#profile-form").onsubmit({ preventDefault() {} }),
  };
}

test("public profiles are readable without a session and render plain text without private controls", async (t) => {
  const { mount, root } = view(t, {
    user: null,
    api: async (op, query) => {
      assert.equal(op, "profile");
      assert.deepEqual(query, { id });
      return {
        id,
        name: "<img>",
        bio: "</p><script>",
        activity: [{ kind: "topic", href: "#topic/" + id, title: "<script>", created: "2026-01-01" }],
      };
    },
  });
  await mount(id);
  assert.match(root.innerHTML, /&lt;img>/);
  assert.match(root.innerHTML, /#topic\//);
  assert.match(root.innerHTML, /Download JSON/);
  assert.doesNotMatch(root.innerHTML, /<img>|<script>|profile-form|profile-out|Replies to you/);
});

test("a signed-in visitor’s alias, credential and ballot binding stay out of the public page and download", async (t) => {
  const user = {
    login: "Citrate-Gx5_FaZ-7qW2",
    member: true,
    binding: "X".repeat(43),
    voter: {
      address: "0x" + "af".repeat(20),
      tokenId: "98765432101234567890",
      chainId: 40204,
      contract: "0xb35848ea81b1070849641d382b6052b486c7ad3c",
    },
  };
  const publicData = { id, name: "River", bio: "政策\nResearch", activity: [] };
  const { root, get, mount } = view(t, {
    user,
    api: async (op) =>
      op === "dashboard" ? { profile: { ...saved, id }, activity: [], replies: [] } : publicData,
  });
  await mount();
  assert.ok(root.innerHTML.includes(user.login));
  assert.ok(root.innerHTML.includes(user.voter.tokenId));
  assert.ok(root.innerHTML.includes(user.voter.address));
  await mount(id);
  let blob;
  const link = { click: t.mock.fn() };
  document.createElement = () => link;
  t.mock.method(URL, "createObjectURL", (file) => {
    blob = file;
    return "blob:local";
  });
  t.mock.method(globalThis, "setTimeout", () => {});
  get("#profile-download").onclick();
  assert.equal(link.click.mock.callCount(), 1);
  assert.equal(link.download, "commons-profile.json");
  assert.equal(blob.type, "application/ld+json");
  const contents = await blob.text();
  assert.deepEqual(JSON.parse(contents), profileDocument(publicData));
  for (const value of [
    user.login,
    user.binding,
    user.voter.address,
    user.voter.tokenId,
    user.voter.contract,
  ])
    assert.ok(!(root.innerHTML + contents).includes(value));
});

test("home stays private by default and a failed edit never silently elects to publish", async (t) => {
  const { mount, root, ctx, elements, get, submit } = view(t);
  await mount();
  assert.match(root.innerHTML, /Replies to you/);
  assert.doesNotMatch(root.innerHTML, /Download JSON|Copy profile link/);
  assert.equal(get('[type="submit"]').textContent, "Save privately");
  ctx.write.mock.mockImplementationOnce(async () => {
    throw Object.assign(Error(), { status: 409 });
  });
  await submit();
  assert.deepEqual(ctx.write.mock.calls[0].arguments, [
    "profile",
    { name: "New name", bio: "New bio", published: false, version: 1 },
  ]);
  assert.equal(elements.display.value, "New name");
  assert.equal(get("#profile-refresh").hidden, false);
  assert.equal(ctx.refresh.mock.callCount(), 0);
  elements.published.checked = true;
  elements.published.onchange();
  assert.equal(get('[type="submit"]').textContent, "Publish profile");
  await submit();
  assert.equal(ctx.write.mock.calls[1].arguments[1].published, true);
  assert.equal(ctx.refresh.mock.callCount(), 1);
});

test("unpublishing sends the displayed version once and a late response leaves a new route alone", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  let current = true;
  const { mount, ctx, elements, get, submit } = view(t, {
    api: async () => ({ profile: { ...saved, id, published: true }, activity: [], replies: [] }),
    isCurrent: () => current,
    write: t.mock.fn(() => promise),
  });
  await mount();
  elements.published.checked = false;
  elements.published.onchange();
  assert.equal(get('[type="submit"]').textContent, "Unpublish profile");
  const pending = submit();
  await submit();
  assert.equal(ctx.write.mock.callCount(), 1);
  assert.deepEqual(ctx.write.mock.calls[0].arguments[1], {
    name: "New name",
    bio: "New bio",
    published: false,
    version: 1,
  });
  current = false;
  resolve({ id, version: 2 });
  await pending;
  assert.equal(ctx.refresh.mock.callCount(), 0);
  assert.equal(ctx.notify.mock.callCount(), 0);
});

test("expired dashboard sessions disclose no private account details", async (t) => {
  const { mount, root } = view(t, {
    api: async () => {
      throw Object.assign(Error(), { status: 403 });
    },
  });
  await mount();
  assert.match(root.innerHTML, /Sign in/);
  assert.doesNotMatch(root.innerHTML, /Alias|profile-form|Your account/);
});
