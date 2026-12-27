// SPDX-License-Identifier: Apache-2.0
// Run with a new, empty commons_test_<16 hex digits> database on a disposable
// PostgreSQL cluster started with pg_ctl -o "-c commons.test_cluster=isolated".
// Supply only TEST_DATABASE_URL. These tests never read DATABASE_URL or drop data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { provision } from "./postgres.mjs";
import test from "node:test";
import { founding } from "../lib/founding.mjs";
import { forumCases } from "./forum-cases.mjs";
import { profileCases } from "./profile-cases.mjs";
import { forum, topic } from "../lib/forum.mjs";
import { dashboard, profile } from "../lib/profile.mjs";
import { connect, seed, list, detail, change, personal, revisionOf } from "../lib/store.mjs";

const target = process.env.TEST_DATABASE_URL;
const contract = "0xb35848ea81b1070849641d382b6052b486c7ad3c";
function identity(role, n, member = true) {
  return {
    id: "actor-" + role,
    login: "Author-" + role,
    member,
    voter: n
      ? {
          chainId: 40204,
          contract,
          tokenId: String(n),
          address: "0x" + n.toString(16).padStart(40, "0"),
        }
      : null,
  };
}
function proposal(title = "Test a review process") {
  return {
    title,
    summary: "Let reviewers compare inputs.",
    track: "Process",
    origin: "human",
    body: "Preserve every correction separately.",
    trace: { test: "Check the previous version after a correction." },
    consent: true,
  };
}
const ref = (p) => ({ id: p.id, revision: p.revision });
const comment = (p, text = "Please reproduce this result.") => ({ ...ref(p), text, consent: true });
const ballot = (p, choice = 1, version = 0) => ({ ...ref(p), choice, version, confirm: true });
const rejected = (promise, status) => assert.rejects(promise, { status });
const counts = async (sql, id) => {
  const d = await detail(sql, id);
  const row = (await list(sql)).find((p) => p.id === id);
  assert.equal(row.up, d.up);
  assert.equal(row.down, d.down);
  return [d.up, d.down];
};

test(
  "Commons PostgreSQL integration",
  {
    skip: !target && "Set TEST_DATABASE_URL to a disposable loopback test database.",
    timeout: 60000,
  },
  async (t) => {
    const { sql, url } = await provision(target);
    t.after(() => sql.end({ timeout: 3 }));
    const [first, second] = founding.map((p) => ({ ...p, revision: revisionOf(p) }));
    const member = identity("author"),
      reader = identity("reader", null, false);
    const apply = (kind, user, data, key = randomUUID()) => change(sql, kind, user, data, key);
    const submit = (user, subject = proposal(), key) => apply("submit", user, subject, key);
    const reply = (user, payload, key) => apply("comment", user, payload, key);
    const vote = (user, payload, key) => apply("vote", user, payload, key);

    await t.test("both drafts seed idempotently and changing a seeded subject is refused", async () => {
      await seed(sql, founding);
      await seed(sql, founding);
      assert.deepEqual((await list(sql)).map(ref), [ref(first), ref(second)]);
      await rejected(seed(sql, [{ ...first, summary: first.summary + " Changed." }]), 409);
      const data = await detail(sql, first.id);
      assert.equal(data.body, first.body);
      assert.equal(data.status, "Draft");
      assert.equal(revisionOf(data), first.revision);
      await rejected(detail(sql, "missing"), 404);
      for (const offset of [-1, 0.5, 100001, "1"]) {
        await rejected(list(sql, offset), 400);
        await rejected(detail(sql, first.id, offset), 400);
      }
    });

    await t.test(
      "anonymous writes, forged account claims, missing consent and malformed requests fail",
      async () => {
        for (const [kind, input] of [
          ["submit", proposal()],
          ["comment", comment(first)],
          ["vote", ballot(first)],
        ]) {
          await rejected(apply(kind, null, input), 401);
          await rejected(apply(kind, identity("fake", 1), null), 400);
          await rejected(apply(kind, identity("fake", 1), input, "invalid-request"), 400);
          await rejected(apply(kind, identity("fake", 1), { ...input, member: true }), 400);
        }
        await rejected(submit(reader), 403);
        await rejected(submit(member, { ...proposal(), consent: false }), 400);
        await rejected(reply(reader, { ...comment(first), consent: false }), 400);
        for (const bad of ["  ", "a".repeat(4001), "bad\u0000text"])
          await rejected(reply(reader, comment(first, bad)), 400);
        await rejected(vote(reader, ballot(first)), 403);
        await rejected(vote(member, ballot(first)), 403);
        for (const patch of [
          { chainId: 1 },
          { address: "0x" + "0".repeat(40) },
          { contract: "0x0" },
          { contract: 42 },
          { tokenId: "0" },
          { tokenId: "01" },
          { tokenId: 7 },
        ]) {
          const user = identity("ineligible", 10);
          await rejected(vote({ ...user, voter: { ...user.voter, ...patch } }, ballot(first)), 403);
        }
        for (const bad of [
          { choice: 2 },
          { choice: 0 },
          { confirm: false },
          { version: -1 },
          { version: "0" },
        ]) {
          await rejected(vote(identity("voter", 11), { ...ballot(first), ...bad }), 400);
        }
        assert.equal((await sql`SELECT 1 FROM operations`).length, 0);
      },
    );

    await t.test(
      "one concurrent request gives one intake receipt, actor-scoped and content-bound",
      async () => {
        const key = randomUUID();
        const [a, b, c] = await Promise.all(
          Array.from({ length: 3 }, () => submit(member, proposal(), key)),
        );
        assert.deepEqual(a, b);
        assert.deepEqual(a, c);
        assert.match(a.id, /^IDEA-/);
        const row = await detail(sql, a.id);
        assert.equal(row.status, "Submitted");
        assert.equal(row.author, member.login);
        assert.equal(a.revision, revisionOf(row));
        assert.ok(row.body.includes(proposal().trace.test));
        assert.equal((await list(sql)).length, 3);
        await rejected(submit(member, proposal("Different text"), key), 409);
        await rejected(reply(member, comment(first), key), 409);
        await rejected(submit({ ...member, member: false }, proposal(), key), 403);
        const other = await submit(identity("other"), proposal(), key);
        assert.notEqual(other.id, a.id);
        assert.equal((await list(sql, 2))[0].status, "Submitted");
      },
    );

    await t.test("feedback is attributable, revision-bound and scoped to visible parents", async () => {
      const key = randomUUID();
      const [a, b] = await Promise.all([1, 2].map(() => reply(reader, comment(first, "  Why?  "), key)));
      assert.deepEqual(a, b);
      const follow = await reply(member, { ...comment(first, "We reproduced it."), parent: a.comment });
      const { comments } = await detail(sql, first.id);
      assert.equal(comments.length, 2);
      assert.equal(comments[0].author, reader.login);
      assert.equal(comments[0].body, "Why?");
      assert.equal(comments[1].parent, a.comment);
      assert.equal(comments[1].parentAuthor, reader.login);
      assert.equal(comments[1].id, follow.comment);
      assert.ok(!("actor" in comments[0]));
      await rejected(reply(reader, { ...comment(second), parent: a.comment }), 409);
      await rejected(reply(reader, { ...comment(first), parent: randomUUID() }), 409);
      await rejected(reply(reader, { ...comment(first), parent: "bad" }), 400);
      await sql`UPDATE comments SET hidden=true WHERE id=${a.comment}`;
      assert.equal((await detail(sql, first.id)).comments[0].parentAuthor, null);
      await rejected(detail(sql, first.id, 0, a.comment), 404);
      await rejected(reply(reader, { ...comment(first), parent: a.comment }), 409);
      assert.deepEqual(
        (await detail(sql, first.id)).comments.map((c) => c.id),
        [follow.comment],
      );
      assert.equal((await list(sql))[0].comments, 1);
    });

    await t.test(
      "ballots insert, retry, switch and clear without publicly exposing identity",
      async () => {
        const who = identity("voter", 123);
        who.voter.address = "0x" + "AB".repeat(20);
        const key = randomUUID();
        assert.deepEqual(await personal(sql, first.id, who.id), { choice: 0, version: 0 });
        const [a, b] = await Promise.all([1, 2].map(() => vote(who, ballot(first), key)));
        assert.deepEqual(a, b);
        assert.deepEqual(a, { id: first.id, choice: 1, version: 1 });
        await rejected(vote(who, ballot(first, -1), key), 409);
        assert.deepEqual(await counts(sql, first.id), [1, 0]);
        const [record] = await sql`SELECT * FROM ballots WHERE proposal=${first.id} AND actor=${who.id}`;
        assert.equal(record.address, who.voter.address.toLowerCase());
        assert.equal(record.token, who.voter.tokenId);
        assert.equal(record.chain, 40204);
        assert.equal(record.contract, contract);
        for (const view of [await detail(sql, first.id), ...(await list(sql))]) {
          for (const key of ["actor", "address", "token", "contract", "voter"])
            assert.ok(!Object.hasOwn(view, key));
        }
        await rejected(vote(who, ballot(first, -1, 9)), 409);
        await vote(who, ballot(first, -1, 1));
        assert.deepEqual(await counts(sql, first.id), [0, 1]);
        assert.deepEqual(await personal(sql, first.id, who.id), { choice: -1, version: 2 });
        await vote(who, ballot(first, 0, 2));
        assert.deepEqual(await personal(sql, first.id, who.id), { choice: 0, version: 3 });
        assert.deepEqual(await counts(sql, first.id), [0, 0]);
        assert.deepEqual(await vote(who, ballot(first), key), a);
        assert.deepEqual(await counts(sql, first.id), [0, 0]);
        await rejected(vote(who, ballot(first, 1, 1)), 409);
        await rejected(vote({ ...who, member: false }, ballot(first), key), 403);
      },
    );

    await t.test("actor, token and address each bind one ballot per proposal and revision", async () => {
      const who = identity("holder", 200);
      const other = identity("second", 201);
      await vote(who, ballot(second));
      for (const conflict of [
        { ...other, voter: { ...other.voter, tokenId: who.voter.tokenId } },
        { ...other, voter: { ...other.voter, address: who.voter.address } },
        { ...who, voter: other.voter },
      ])
        await rejected(vote(conflict, ballot(second)), 409);
      await rejected(vote({ ...who, voter: other.voter }, ballot(second, -1, 1)), 409);
      await vote(who, ballot(first));
      await vote(other, ballot(second, -1));
      assert.deepEqual(await counts(sql, second.id), [1, 1]);
      const results = await Promise.allSettled([
        vote(who, ballot(second, -1, 1)),
        vote(who, ballot(second, 0, 1)),
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
      assert.equal((await personal(sql, second.id, who.id)).version, 2);
    });

    await t.test("a stale revision or withdrawn idea cannot receive feedback or votes", async () => {
      const row = await submit(identity("retirement"));
      const who = identity("retired", 300);
      const stale = { ...row, revision: "f".repeat(64) };
      await rejected(reply(reader, comment(stale)), 409);
      await rejected(vote(who, ballot(stale)), 409);
      await vote(who, ballot(row));
      await sql`UPDATE submissions SET withdrawn=true WHERE id=${row.id}`;
      await rejected(detail(sql, row.id), 404);
      assert.ok(!(await list(sql)).some((p) => p.id === row.id));
      await rejected(reply(reader, comment(row)), 409);
      await rejected(vote(who, ballot(row, -1, 1)), 409);
      assert.deepEqual(await personal(sql, row.id, who.id), { choice: 0, version: 0 });
    });

    await t.test(
      "comment pagination and rate budget handle simultaneous last-slot requests",
      async () => {
        const page = await submit(identity("pager"));
        const who = identity("respondent", null, false);
        for (let i = 0; i < 44; i++) await reply(who, comment(page, "Observation " + i));
        const results = await Promise.allSettled(
          [1, 2].map((n) => reply(who, comment(page, "Last " + n))),
        );
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(results.find((r) => r.status === "rejected").reason.status, 429);
        for (let i = 0; i < 6; i++) await reply(reader, comment(page, "Answer " + i));
        const a = await detail(sql, page.id);
        const b = await detail(sql, page.id, 50);
        assert.equal(a.more, true);
        assert.equal(a.comments.length, 50);
        assert.equal(b.more, false);
        assert.equal(b.comments.length, 1);
        const focus = await detail(sql, page.id, 0, b.comments[0].id);
        assert.equal(focus.offset, 50);
        assert.equal(focus.total, 51);
        assert.equal(focus.comments[0].id, b.comments[0].id);
        await rejected(detail(sql, first.id, 0, b.comments[0].id), 404);
        await rejected(detail(sql, page.id, 0, "malformed"), 400);
        assert.equal(new Set([...a.comments, ...b.comments].map((c) => c.id)).size, 51);
        assert.equal((await list(sql)).find((p) => p.id === page.id).comments, 51);
        await sql`UPDATE operations SET created=now()-interval '2 hours' WHERE actor=${who.id}`;
        await reply(who, comment(page, "The next interval."));
      },
    );

    await t.test(
      "replaying a lost submission receipt still works after the four-idea quota",
      async () => {
        const author = identity("quota");
        const key = randomUUID();
        const a = await submit(author, proposal(), key);
        for (let i = 1; i < 4; i++) await submit(author, proposal("Change #" + i));
        await rejected(submit(author), 429);
        assert.deepEqual(await submit(author, proposal(), key), a);
      },
    );
    await forumCases(t, sql);
    await profileCases(t, sql);
    await t.test("runtime permissions allow participation but exclude moderation and DDL", async (t) => {
      const db = connect(url.href);
      t.after(() => db.end({ timeout: 3 }));
      const user = identity("runtime", 4081);
      const save = (kind, data) => change(db, kind, user, data, randomUUID());
      const p = await save("submit", proposal("Confirm restricted runtime permissions"));
      const m = await save("comment", comment(p));
      await save("comment", { ...comment(p), parent: m.comment });
      await save("vote", ballot(p));
      await save("vote", ballot(p, -1, 1));
      assert.deepEqual(await personal(db, p.id, user.id), { choice: -1, version: 2 });
      const update = { name: "Reader", bio: "Check privacy", published: true, version: 0 };
      const { id } = await save("profile", update);
      const post = await save("topic", {
        title: "Restricted role test", category: "Research", text: "Discussion", consent: true,
      });
      const reply = await save("reply", { id: post.id, text: "First", consent: true });
      await save("reply", { id: post.id, text: "Second", parent: reply.comment, consent: true });
      assert.equal((await forum(db, { q: "Restricted role test" })).items[0].replies, 2);
      assert.equal((await topic(db, post.id)).comments[1].profile.id, id);
      assert.equal((await detail(db, p.id, 0, m.comment)).profile.id, id);
      assert.equal((await dashboard(db, user)).activity.length, 6);
      assert.equal((await profile(db, id)).activity.length, 6);
      await save("profile", { ...update, published: false, version: 1 });
      await rejected(profile(db, id), 404);
      await assert.rejects(db`UPDATE forum_topics SET hidden=true WHERE false`, { code: "42501" });
      await assert.rejects(db`DELETE FROM profiles WHERE false`, { code: "42501" });
      await assert.rejects(db`CREATE TABLE public.forbidden (id uuid)`, { code: "42501" });
    });
  },
);
