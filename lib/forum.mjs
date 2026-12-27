// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { requireStatus as need } from "./access.mjs";

export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const isId = (value) => typeof value === "string" && uuid.test(value);
const categories = ["General", "Research", "Development", "Governance", "Support"];
const isOffset = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 100000;
const singleLine = (value) =>
  typeof value === "string" && !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value);

export function commentText(value) {
  need(
    typeof value === "string" && value.length <= 4000 && value.trim() &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cs}]/u.test(value),
    400,
  );
  return value.trim();
}

export async function forum(sql, { category = "", q = "", offset = 0 } = {}) {
  need(isOffset(offset) && (category === "" || categories.includes(category)), 400);
  need(singleLine(q) && q.length <= 120, 400);
  const search = q.trim();
  // Rank by the newest indexed visible reply. Count only the selected topics.
  const rows = await sql`
    WITH ranked AS (
      SELECT t.id,greatest(t.created,(
        SELECT r.created FROM forum_replies r WHERE r.topic=t.id AND NOT r.hidden
        ORDER BY r.created DESC LIMIT 1
      )) AS updated
      FROM forum_topics t
      WHERE NOT t.hidden AND (${category}::text='' OR t.category=${category})
        AND (${search}::text='' OR strpos(lower(t.title),lower(${search}))>0
          OR strpos(lower(t.body),lower(${search}))>0)
      ORDER BY updated DESC,t.id LIMIT 51 OFFSET ${offset}
    )
    SELECT t.id,t.title,t.category,t.author,t.created,ranked.updated,
      CASE WHEN p.published THEN json_build_object('id',p.id,'name',p.name) END AS profile,
      (SELECT count(*)::int FROM forum_replies r WHERE r.topic=t.id AND NOT r.hidden) AS replies
    FROM ranked JOIN forum_topics t ON t.id=ranked.id
    LEFT JOIN profiles p ON p.actor=t.actor AND p.published
    ORDER BY ranked.updated DESC,t.id`;
  return { items: rows.slice(0, 50), more: rows.length > 50 };
}

// A lateral subquery keeps both kinds of discussion in one moderation snapshot.
// A missing or hidden focus yields a NULL start and suppresses the outer row.
export function replyPage(sql, table, scope, offset, focus) {
  need(isOffset(offset) && (focus === "" || isId(focus)), 400);
  const start = focus
    ? sql`(max(pos) FILTER (WHERE id=${focus}))::int / 50 * 50`
    : sql`${offset}::int`;
  return sql`
    WITH visible AS (
      SELECT r.id,row_number() OVER (ORDER BY r.created,r.id)-1 AS pos
      FROM ${sql(table)} r WHERE ${scope} AND NOT r.hidden
    ), page AS (
      SELECT count(*)::int AS total,${start} AS first_pos FROM visible
    )
    SELECT page.first_pos AS "offset",page.total,page.first_pos+50<page.total AS more,
      (SELECT coalesce(json_agg(json_build_object(
          'id',r.id,'author',r.author,'created',r.created,'body',r.body,
          'parent',parent.id,'parentAuthor',parent.author,
          'profile',CASE WHEN a.published THEN json_build_object('id',a.id,'name',a.name) END
        ) ORDER BY v.pos),'[]')
        FROM visible v JOIN ${sql(table)} r ON r.id=v.id
        LEFT JOIN ${sql(table)} parent ON parent.id=r.parent AND NOT parent.hidden
        LEFT JOIN profiles a ON a.actor=r.actor AND a.published
        WHERE v.pos>=page.first_pos AND v.pos<page.first_pos+50
      ) AS comments
    FROM page WHERE page.first_pos IS NOT NULL`;
}

export async function topic(sql, id, offset = 0, focus = "") {
  need(isId(id), 400);
  const page = replyPage(sql, "forum_replies", sql`r.topic=t.id`, offset, focus);
  const [row] = await sql`
    SELECT t.id,t.title,t.category,t.author,t.created,t.body,thread.*,
      CASE WHEN p.published THEN json_build_object('id',p.id,'name',p.name) END AS profile
    FROM forum_topics t CROSS JOIN LATERAL (${page}) thread
    LEFT JOIN profiles p ON p.actor=t.actor AND p.published
    WHERE t.id=${id} AND NOT t.hidden`;
  need(row, 404);
  return row;
}

// Called inside change() after authentication, the actor lock, retry and quota checks.
export async function forumWrite(tx, kind, user, input) {
  need(user?.id && user.login, 401);
  const keys = kind === "topic"
    ? ["title", "category", "text", "consent"]
    : ["id", "text", "parent", "consent"];
  need(
    input && Object.getPrototypeOf(input) === Object.prototype &&
      input.consent === true && Object.keys(input).every((key) => keys.includes(key)),
    400,
  );
  const fields = { actor: user.id, author: user.login, body: commentText(input.text) };
  if (kind === "topic") {
    need(singleLine(input.title) && categories.includes(input.category), 400);
    const title = input.title.trim();
    need(title.length <= 140 && [...title].length >= 5, 400);
    const id = randomUUID();
    await tx`INSERT INTO forum_topics ${tx({ id, ...fields, title, category: input.category })}`;
    return { id };
  }
  const { id, parent = null } = input;
  need(kind === "reply" && isId(id) && (parent === null || isId(parent)), 400);
  const [thread] = await tx`SELECT id FROM forum_topics WHERE id=${id} AND NOT hidden FOR SHARE`;
  need(thread, 409);
  if (parent !== null) {
    const [target] = await tx`SELECT id FROM forum_replies
      WHERE id=${parent} AND topic=${id} AND NOT hidden FOR SHARE`;
    need(target, 409);
  }
  const comment = randomUUID();
  await tx`INSERT INTO forum_replies ${tx({ id: comment, topic: id, ...fields, parent })}`;
  return { id, comment };
}
