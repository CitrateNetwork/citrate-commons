// SPDX-License-Identifier: Apache-2.0
import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { validateSubmission, formatSubmission } from "./studio.mjs";

const hash = (obj) => createHash("sha256").update(JSON.stringify(obj)).digest("hex");
export const revisionOf = (p) => hash([p.title, p.summary, p.track, p.origin, p.author, p.body]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function check(value, status = 400) {
  if (!value) throw Object.assign(new Error("Rejected operation"), { status });
}
export function connect(url) {
  const u = new URL(url);
  check(
    u.protocol === "postgresql:" && (u.hostname.endsWith(".neon.tech") || u.hostname === "127.0.0.1"),
    503,
  );
  const local = u.hostname === "127.0.0.1";
  check(!local || !process.env.VERCEL, 503);
  u.search = "";
  return postgres(u.href, {
    ssl: local ? false : { rejectUnauthorized: true },
    prepare: false,
    max: 3,
    idle_timeout: 10,
    connect_timeout: 8,
  });
}
let db;
export function database() {
  return (db ??= connect(process.env.DATABASE_URL));
}
export async function seed(sql, founding) {
  for (const p of founding) {
    const data = {
      id: p.id,
      title: p.title,
      body: p.body,
      summary: p.summary,
      track: p.track,
      origin: p.origin,
      author: p.author,
      status: "Draft",
      revision: revisionOf(p),
    };
    await sql`INSERT INTO submissions ${sql(data)} ON CONFLICT DO NOTHING`;
    const [existing] = await sql`SELECT * FROM submissions WHERE id=${p.id}`;
    check(existing?.revision === data.revision && revisionOf(existing) === data.revision, 409);
  }
}
export async function list(sql, offset = 0) {
  check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 100000);
  return sql`SELECT s.id,title,summary,author,track,origin,status,s.revision,created,
 (SELECT count(*)::int FROM comments c WHERE c.proposal=s.id AND c.revision=s.revision AND NOT hidden) AS comments,
 (SELECT count(*)::int FROM ballots b WHERE b.proposal=s.id AND b.revision=s.revision AND choice=1) AS up,
 (SELECT count(*)::int FROM ballots b WHERE b.proposal=s.id AND b.revision=s.revision AND choice=-1) AS down
 FROM submissions s WHERE NOT withdrawn ORDER BY (status='Draft') DESC,
 CASE WHEN status='Draft' THEN id END ASC,created DESC,id ASC LIMIT 50 OFFSET ${offset}`;
}
export async function detail(sql, id, offset = 0) {
  check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 100000);
  const [p] =
    await sql`SELECT id,title,summary,author,track,origin,status,revision,created,body FROM submissions WHERE id=${id} AND NOT withdrawn`;
  check(p, 404);
  const [votes] =
    await sql`SELECT count(*) FILTER (WHERE choice=1)::int AS up,count(*) FILTER (WHERE choice=-1)::int AS down FROM ballots WHERE proposal=${id} AND revision=${p.revision}`;
  const comments =
    await sql`SELECT id,author,body,parent,created FROM comments WHERE proposal=${id} AND revision=${p.revision} AND NOT hidden ORDER BY created,id LIMIT 51 OFFSET ${offset}`;
  return { ...p, ...votes, more: comments.length > 50, comments: comments.slice(0, 50) };
}
export async function personal(sql, id, actor) {
  const [vote] =
    await sql`SELECT choice,version FROM ballots b JOIN submissions s ON b.proposal=s.id AND b.revision=s.revision WHERE s.id=${id} AND actor=${actor} AND NOT withdrawn`;
  return vote || { choice: 0, version: 0 };
}
function only(input, keys) {
  check(
    input &&
      Object.getPrototypeOf(input) === Object.prototype &&
      Object.keys(input).every((k) => keys.includes(k)),
  );
}
function verifyAccess(kind, user) {
  check(user?.id && user?.login, 401);
  if (kind === "comment") return;
  check(user.member === true, 403);
  if (kind === "submit") return;
  check(kind === "vote");
  const v = user.voter;
  check(
    v &&
      v.chainId === 40204 &&
      typeof v.contract === "string" &&
      v.contract.toLowerCase() === "0xb35848ea81b1070849641d382b6052b486c7ad3c" &&
      /^0x[0-9a-fA-F]{40}$/.test(v.address) &&
      !/^0x0{40}$/.test(v.address) &&
      typeof v.tokenId === "string" &&
      /^[1-9][0-9]{0,77}$/.test(v.tokenId),
    403,
  );
}
export async function change(sql, kind, user, input, request) {
  verifyAccess(kind, user);
  check(input && Object.getPrototypeOf(input) === Object.prototype);
  check(typeof request === "string" && uuid.test(request));
  const digest = hash([kind, input]);
  const actor = user.id;
  try {
    return await sql.begin(async (tx) => {
      // Serialize requests for one principal, including rate checks and lost-response retries.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${actor},0))`;
      const [prior] =
        await tx`SELECT digest,receipt FROM operations WHERE actor=${actor} AND request=${request}`;
      if (prior) {
        check(prior.digest === digest, 409);
        return prior.receipt;
      }
      const [usage] =
        await tx`SELECT count(*)::int AS n FROM operations WHERE actor=${actor} AND kind=${kind} AND created>now()-interval '1 hour'`;
      check(usage.n < { submit: 4, comment: 45, vote: 90 }[kind], 429);
      let receipt;
      if (kind === "submit") {
        let draft;
        try {
          draft = validateSubmission(input);
        } catch {
          check(false);
        }
        const row = {
          id: "IDEA-" + randomUUID(),
          title: draft.title,
          summary: draft.summary,
          track: draft.track,
          author: user.login,
          origin: draft.origin,
          status: "Submitted",
          body: formatSubmission(draft),
        };
        row.revision = revisionOf(row);
        await tx`INSERT INTO submissions ${tx(row)}`;
        receipt = { id: row.id, revision: row.revision };
      } else {
        const { id, revision } = input;
        check(typeof id === "string" && id.length <= 50 && typeof revision === "string");
        const [p] =
          await tx`SELECT id FROM submissions WHERE id=${id} AND revision=${revision} AND NOT withdrawn FOR SHARE`;
        check(p, 409);
        if (kind === "comment") {
          only(input, ["id", "revision", "text", "parent", "consent"]);
          check(
            input.consent === true &&
              typeof input.text === "string" &&
              input.text.trim() &&
              input.text.length <= 4000 &&
              !/[\x00-\x08\x0b-\x1f\x7f]/.test(input.text.replaceAll("\r", "")),
          );
          const parent = input.parent ?? null;
          if (parent !== null) {
            check(typeof parent === "string" && uuid.test(parent));
            const [found] =
              await tx`SELECT id FROM comments WHERE id=${parent} AND proposal=${id} AND revision=${revision} AND NOT hidden FOR SHARE`;
            check(found, 409);
          }
          const row = {
            id: randomUUID(),
            proposal: id,
            revision,
            actor,
            author: user.login,
            body: input.text.trim(),
            parent,
          };
          await tx`INSERT INTO comments ${tx(row)}`;
          receipt = { id, comment: row.id };
        } else {
          only(input, ["id", "revision", "choice", "version", "confirm"]);
          const { choice, version } = input;
          check(
            [-1, 0, 1].includes(choice) &&
              Number.isSafeInteger(version) &&
              version >= 0 &&
              input.confirm === true,
          );
          const v = user.voter;
          const row = {
            actor,
            proposal: id,
            revision,
            chain: v.chainId,
            contract: v.contract.toLowerCase(),
            token: v.tokenId,
            address: v.address.toLowerCase(),
            choice,
          };
          if (version === 0) {
            check(choice !== 0);
            await tx`INSERT INTO ballots ${tx(row)}`;
          } else {
            const changed = await tx`UPDATE ballots SET choice=${choice},version=version+1,changed=now()
     WHERE proposal=${id} AND revision=${revision} AND actor=${actor} AND version=${version}
     AND chain=${row.chain} AND contract=${row.contract} AND address=${row.address} AND token=${row.token} RETURNING version`;
            check(changed.length === 1, 409);
          }
          receipt = { id, choice, version: version + 1 };
        }
      }
      await tx`INSERT INTO operations(actor,request,kind,digest,receipt) VALUES(${actor},${request},${kind},${digest},${tx.json(receipt)})`;
      return receipt;
    });
  } catch (e) {
    if (e.code === "23505") check(false, 409);
    throw e;
  }
}
