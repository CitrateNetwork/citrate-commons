// SPDX-License-Identifier: Apache-2.0
// CIT-S5.3. Called only after store.test.mjs verifies its disposable cluster.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { forum, topic } from "../lib/forum.mjs";
import { change } from "../lib/store.mjs";

const account = (name) => ({ id: "forum-" + name, login: "Author-" + name, member: false });
const post = { title: "  Node operators  ", text: "  Running a node  ", category: "Support", consent: true };
const reply = (id, parent = null) => ({ id, text: "  It worked.  ", parent, consent: true });
const rejected = (promise, status) => assert.rejects(promise, { status });
const ids = (rows) => rows.map((row) => row.id);

export async function forumCases(t, sql) {
  const start = (user, data = post, key = randomUUID()) => change(sql, "topic", user, data, key);
  const respond = (user, data, key = randomUUID()) => change(sql, "reply", user, data, key);

  await t.test("forum access and validation reject impersonation, bad text and malformed links", async () => {
    const user = account("validation");
    const id = randomUUID();
    await rejected(start(null), 401);
    await rejected(respond(null, reply(id)), 401);
    for (const patch of [
      { title: "  four " }, { title: "a".repeat(141) }, { title: "first\nsecond" },
      { title: 12345 }, { category: "support" }, { category: "" }, { category: ["Support"] },
    ]) await rejected(start(user, { ...post, ...patch }), 400);
    for (const patch of [
      { author: "other" }, { actor: "other" }, { hidden: true }, { member: true },
      { consent: "true" }, { consent: false }, { text: " " }, { text: "x".repeat(4001) },
      { text: "bad\u0000text" }, { text: "\ud800" }, { text: [] },
    ]) {
      await rejected(start(user, { ...post, ...patch }), 400);
      await rejected(respond(user, { ...reply(id), ...patch }), 400);
    }
    for (const invalid of ["bad", [id], 1, null]) {
      await rejected(topic(sql, invalid), 400);
      await rejected(topic(sql, id, 0, invalid), 400);
      await rejected(respond(user, reply(invalid)), 400);
      if (invalid !== null) await rejected(respond(user, reply(id, invalid)), 400);
    }
    for (const offset of [-1, 100001, 1.5, "1"]) {
      await rejected(forum(sql, { offset }), 400);
      await rejected(topic(sql, id, offset), 400);
    }
    for (const q of [false, "a".repeat(121), "a\0b"]) await rejected(forum(sql, { q }), 400);
    await rejected(forum(sql, { category: "All" }), 400);
    await rejected(topic(sql, id), 404);
    await rejected(respond(user, reply(id)), 409);
    assert.equal((await sql`SELECT 1 FROM operations WHERE actor=${user.id}`).length, 0);
  });

  await t.test("nonmembers can post and retry without gaining proposal privileges", async () => {
    const user = account("reader");
    const key = randomUUID();
    const [a, b] = await Promise.all([start(user, post, key), start(user, post, key)]);
    assert.deepEqual(a, b);
    await rejected(start(user, { ...post, title: "Different" }, key), 409);
    await rejected(change(sql, "submit", user, post, randomUUID()), 403);
    const secondKey = randomUUID();
    const [c, d] = await Promise.all([1, 2].map(() => respond(user, reply(a.id), secondKey)));
    assert.deepEqual(c, d);
    const view = await topic(sql, a.id);
    assert.equal(view.title, post.title.trim());
    assert.equal(view.body, post.text.trim());
    assert.equal(view.author, user.login);
    assert.equal(view.profile, null);
    assert.equal(view.total, 1);
    assert.equal(view.comments[0].id, c.comment);
    assert.equal(view.comments[0].body, "It worked.");
    assert.equal(view.comments[0].profile, null);
    assert.equal(view.comments[0].author, user.login);
    assert.ok(!JSON.stringify(view).includes(user.id));
    const profile = { id: randomUUID(), name: "Node operator" };
    await sql`INSERT INTO profiles (actor,id,name,bio,published,version)
      VALUES (${user.id},${profile.id},${profile.name},'Public bio',true,1)`;
    const linked = await topic(sql, a.id);
    assert.deepEqual(linked.profile, profile);
    assert.deepEqual(linked.comments[0].profile, profile);
    assert.deepEqual((await forum(sql)).items.find((item) => item.id === a.id).profile, profile);
    await sql`UPDATE profiles SET published=false WHERE actor=${user.id}`;
    assert.ok(!JSON.stringify(await topic(sql, a.id)).includes(profile.id));
    assert.ok(!JSON.stringify(await forum(sql)).includes(profile.id));
  });

  await t.test("topic quota covers all categories and still permits a lost-response retry", async () => {
    const user = account("quota");
    const categories = ["General", "Research", "Development", "Governance", "Support"];
    const key = randomUUID();
    const input = { ...post, title: "a".repeat(140), text: "b".repeat(4000) };
    const receipt = await start(user, input, key);
    for (let i = 0; i < 7; i++) {
      const category = categories[i % categories.length];
      const { id } = await start(user, { ...post, title: "Post" + i, category });
      assert.equal((await topic(sql, id)).category, category);
    }
    await rejected(start(user), 429);
    assert.deepEqual(await start(user, input, key), receipt);
    const message = await respond(user, reply(receipt.id));
    assert.equal((await topic(sql, receipt.id)).comments[0].id, message.comment);
  });

  await t.test("forum search, activity and parent links respect moderation and topic scope", async () => {
    const author = account("researcher");
    const other = account("respondent");
    const title = "Sample size for a forum survey";
    const first = await start(author, { ...post, title, category: "Research", text: "What is 5%_?" });
    const second = await start(other, { ...post, title, category: "General" });
    const search = async (filter = {}) => (await forum(sql, { q: "  FORUM SURVEY  ", ...filter })).items;
    assert.deepEqual(ids(await search()), [second.id, first.id]);
    assert.deepEqual(ids(await search({ q: "%_" })), [first.id]);
    assert.deepEqual(ids(await search({ category: "General" })), [second.id]);
    const parent = await respond(other, reply(first.id));
    await rejected(respond(author, reply(second.id, parent.comment)), 409);
    await rejected(topic(sql, second.id, 0, parent.comment), 404);
    const child = await respond(author, reply(first.id, parent.comment));
    const linked = await topic(sql, first.id, 0, child.comment);
    assert.equal(linked.comments[1].parent, parent.comment);
    assert.equal(linked.comments[1].parentAuthor, other.login);
    assert.deepEqual(ids(await search()), [first.id, second.id]);
    assert.equal((await search())[0].replies, 2);
    await sql`UPDATE forum_replies SET hidden=true WHERE id=${parent.comment}`;
    await rejected(respond(author, reply(first.id, parent.comment)), 409);
    await rejected(topic(sql, first.id, 0, parent.comment), 404);
    const view = await topic(sql, first.id);
    assert.deepEqual(ids(view.comments), [child.comment]);
    assert.equal(view.comments[0].parent, null);
    assert.equal(view.comments[0].parentAuthor, null);
    assert.equal((await search())[0].replies, 1);
    await sql`UPDATE forum_replies SET hidden=true WHERE id=${child.comment}`;
    assert.deepEqual(ids(await search()), [second.id, first.id]);
    await sql`UPDATE forum_topics SET hidden=true WHERE id=${first.id}`;
    assert.deepEqual(ids(await search()), [second.id]);
    await rejected(topic(sql, first.id), 404);
    await rejected(respond(other, reply(first.id)), 409);
  });

  await t.test("stable topic and reply pages resolve deep links across moderation changes", async () => {
    await sql`INSERT INTO forum_topics(id,actor,author,title,category,body)
      SELECT gen_random_uuid(),'pager','Pager','Paging series ' || n,'Development','Notes'
      FROM generate_series(1,51) n`;
    const q = "Paging series";
    const first = await forum(sql, { q });
    const last = await forum(sql, { q, offset: 50 });
    assert.equal(first.items.length, 50);
    assert.equal(first.more, true);
    assert.equal(last.more, false);
    assert.equal(new Set(ids([...first.items, ...last.items])).size, 51);
    const { id } = last.items[0];
    await sql`INSERT INTO forum_replies(id,topic,actor,author,body)
      SELECT gen_random_uuid(),${id},'pager','Pager','Message ' || n FROM generate_series(1,51) n`;
    const bumped = await forum(sql, { q });
    assert.equal(bumped.items[0].id, id);
    assert.equal(bumped.items[0].replies, 51);
    assert.deepEqual(ids(bumped.items.slice(1)), ids(first.items.slice(0, 49)));
    const a = await topic(sql, id);
    const b = await topic(sql, id, 50);
    assert.equal(a.total, 51);
    assert.equal(a.more, true);
    assert.equal(a.comments.length, 50);
    assert.equal(b.more, false);
    assert.equal(new Set(ids([...a.comments, ...b.comments])).size, 51);
    const focus = b.comments[0].id;
    assert.deepEqual(await topic(sql, id, 0, focus), b);
    assert.deepEqual(await topic(sql, id, 50, a.comments[49].id), a);
    await sql`UPDATE forum_replies SET hidden=true WHERE id=${a.comments[0].id}`;
    const shifted = await topic(sql, id, 50, focus);
    assert.equal(shifted.offset, 0);
    assert.equal(shifted.total, 50);
    assert.equal(shifted.more, false);
    assert.equal(shifted.comments[49].id, focus);
    assert.equal((await forum(sql, { q })).items[0].replies, 50);
    await sql`UPDATE forum_replies SET hidden=true WHERE topic=${id}`;
    assert.deepEqual(ids((await forum(sql, { q })).items), ids(first.items));
    assert.deepEqual(await forum(sql, { q, offset: 50 }), last);
  });
}
