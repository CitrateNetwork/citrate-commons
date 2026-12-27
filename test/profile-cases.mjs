// SPDX-License-Identifier: Apache-2.0
// Called only by the disposable PostgreSQL integration test after its cluster checks.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { dashboard, profile } from "../lib/profile.mjs";
import { change, detail } from "../lib/store.mjs";

export async function profileCases(t, sql) {
  const owner = { id: "profile-owner", login: "Reader One", member: false };
  const other = { id: "profile-other", login: "Reader Two", member: false };
  const save = (user, patch, key = randomUUID()) =>
    change(
      sql,
      "profile",
      user,
      { name: " River ", bio: "  Labs\n& policy ", published: false, version: 0, ...patch },
      key,
    );
  const missing = (id) => assert.rejects(profile(sql, id), { status: 404 });

  await t.test(
    "profiles are private by default and remain bound to one account across sessions",
    async () => {
      await assert.rejects(dashboard(sql, null), { status: 401 });
      await assert.rejects(save(null), { status: 401 });
      const empty = { id: null, name: "", bio: "", published: false, version: 0 };
      assert.deepEqual((await dashboard(sql, owner)).profile, empty);
      const key = randomUUID();
      const a = await save(owner, {}, key);
      assert.deepEqual(await save(owner, {}, key), a);
      assert.deepEqual(a, { id: a.id, version: 1 });
      assert.match(a.id, /^[\da-f-]{36}$/);
      await missing(a.id);
      await missing(randomUUID());
      await missing("invalid");
      assert.deepEqual((await dashboard(sql, { ...owner, member: true })).profile, {
        ...a,
        name: "River",
        bio: "Labs\n& policy",
        published: false,
      });
      assert.deepEqual((await dashboard(sql, other)).profile, empty);
      await assert.rejects(save(other, { version: 1 }), { status: 409 });
      await assert.rejects(save(owner, { published: true }, key), { status: 409 });
      await assert.rejects(save(owner, {}), { status: 409 });
      const attempts = await Promise.allSettled(
        ["One", "Two"].map((name) => save(owner, { published: true, name, version: 1 })),
      );
      assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(attempts.find((r) => r.status === "rejected").reason.status, 409);
      const current = (await dashboard(sql, owner)).profile;
      assert.equal(current.version, 2);
      assert.equal(current.id, a.id);
      assert.deepEqual(await profile(sql, a.id), {
        id: a.id,
        name: current.name,
        bio: current.bio,
        activity: [],
      });
      await save(owner, { version: 2, name: "", bio: "" });
      await missing(a.id);
      await save(owner, {}, key);
      await missing(a.id);
    },
  );

  await t.test("the edit quota still permits one versioned public-to-private transition", async () => {
    const user = { id: "profile-quota", login: "Contributor", member: false };
    let version = 0;
    for (; version < 20; version++) {
      await save(user, { published: true, version, name: "Author " + version });
    }
    const { profile: visible } = await dashboard(sql, user);
    assert.equal(visible.version, version);
    await assert.rejects(save(user, { published: true, version }), { status: 429 });
    await assert.rejects(save(user, { version: version - 1 }), { status: 409 });
    assert.equal((await profile(sql, visible.id)).name, visible.name);
    const key = randomUUID();
    const hidden = await save(user, { version }, key);
    assert.deepEqual(hidden, { id: visible.id, version: version + 1 });
    assert.deepEqual(await save(user, { version }, key), hidden);
    await missing(visible.id);
    await assert.rejects(save(user, { version: hidden.version }), { status: 429 });
    await assert.rejects(save(user, { published: true, version: hidden.version }), { status: 429 });
    await missing(visible.id);
  });

  await t.test(
    "public activity uses only visible authored posts and incoming replies stay private",
    async () => {
      const writer = { id: "profile-writer", login: "Writer", member: true };
      const sameAlias = { ...other, login: writer.login };
      const post = (op, user, data) =>
        change(sql, op, user, { ...data, consent: true }, randomUUID());
      const idea = await post("submit", writer, {
        title: "Follow this project",
        summary: "Review plans in the open.",
        track: "Process",
        origin: "human",
        body: "Publish the agenda.",
        trace: { test: "Review a sample agenda." },
      });
      const talk = (user, parent = null) =>
        post("comment", user, { ...idea, parent, text: "A question." });
      const comment = await talk(writer);
      const discussion = await talk(sameAlias);
      const child = await talk(sameAlias, comment.comment);
      const { id } = await post("topic", writer, {
        category: "General",
        title: "A forum conversation",
        text: "What do you think?",
      });
      const reply = (user, parent = null) => post("reply", user, { id, parent, text: "More here." });
      const message = await reply(writer);
      const top = await reply(other);
      const nested = await reply(other, message.comment);
      const link = (row) => "#" + idea.id + "/discussion/0/" + row.comment;
      const thread = "#topic/" + id;
      const messageLink = (row) => thread + "/0/" + row.comment;
      const links = (items) => items.map((item) => item.href).sort();
      const home = await dashboard(sql, writer);
      assert.deepEqual(
        links(home.activity),
        ["#" + idea.id, link(comment), thread, messageLink(message)].sort(),
      );
      assert.deepEqual(
        links(home.replies),
        [link(discussion), link(child), messageLink(top), messageLink(nested)].sort(),
      );
      assert.deepEqual((await dashboard(sql, sameAlias)).activity.map((x) => x.kind).sort(), [
        "comment",
        "comment",
        "reply",
        "reply",
      ]);
      assert.equal((await detail(sql, idea.id)).profile, null);
      const receipt = await save(writer, { published: true });
      const byline = { id: receipt.id, name: "River" };
      const linked = await detail(sql, idea.id);
      assert.deepEqual(linked.profile, byline);
      assert.deepEqual(linked.comments.find((x) => x.id === comment.comment).profile, byline);
      assert.equal(linked.comments.find((x) => x.id === child.comment).profile, null);
      assert.deepEqual(await profile(sql, receipt.id), {
        id: receipt.id,
        name: "River",
        bio: "Labs\n& policy",
        activity: home.activity,
      });
      for (const row of home.activity)
        assert.deepEqual(Object.keys(row).sort(), ["created", "href", "kind", "title"]);
      await save(writer, { version: 1 });
      assert.ok(!JSON.stringify(await detail(sql, idea.id)).includes(receipt.id));
      await save(writer, { published: true, version: 2 });
      await sql`UPDATE comments SET hidden=true WHERE id IN (${comment.comment},${discussion.comment})`;
      await sql`UPDATE forum_replies SET hidden=true WHERE id=${message.comment}`;
      const moderated = await detail(sql, idea.id, 0, child.comment);
      assert.equal(moderated.total, 1);
      assert.equal(moderated.comments[0].id, child.comment);
      assert.equal(moderated.comments[0].parent, null);
      assert.equal(moderated.comments[0].parentAuthor, null);
      assert.deepEqual(links((await dashboard(sql, writer)).replies), [messageLink(top)]);
      assert.deepEqual(
        links((await profile(sql, receipt.id)).activity),
        ["#" + idea.id, thread].sort(),
      );
      await sql`UPDATE submissions SET withdrawn=true WHERE id=${idea.id}`;
      await sql`UPDATE forum_topics SET hidden=true WHERE id=${id}`;
      assert.deepEqual((await profile(sql, receipt.id)).activity, []);
      assert.deepEqual((await dashboard(sql, writer)).replies, []);
      assert.deepEqual((await dashboard(sql, other)).activity, []);
    },
  );

  await t.test("profile activity remains bounded, ordered, and free of ballot details", async () => {
    const author = {
      id: "profile-active",
      login: "Contributor",
      member: true,
      voter: {
        chainId: 40204,
        contract: "0xb35848ea81b1070849641d382b6052b486c7ad3c",
        tokenId: "567899",
        address: "0x" + "f0".repeat(20),
      },
    };
    const { id, revision } = await detail(sql, "CIT-0001");
    const { id: publicId } = await save(author, { published: true });
    await change(
      sql,
      "vote",
      author,
      { id, revision, choice: 1, version: 0, confirm: true },
      randomUUID(),
    );
    assert.deepEqual((await profile(sql, publicId)).activity, []);
    assert.deepEqual((await dashboard(sql, author)).activity, []);
    for (let i = 0; i < 13; i++)
      await change(
        sql,
        "comment",
        author,
        { id, revision, text: "Discussion " + i, consent: true },
        randomUUID(),
      );
    const { activity } = await profile(sql, publicId);
    assert.equal(activity.length, 12);
    assert.ok(
      activity.every(
        (row, i) => !i || Date.parse(activity[i - 1].created) >= Date.parse(row.created),
      ),
    );
  });
}
