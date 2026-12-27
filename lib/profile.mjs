// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { requireStatus as need } from "./access.mjs";
import { uuid } from "./forum.mjs";

const fields = ["name", "bio", "published", "version"];

function profileText(text, limit, multiline) {
  need(typeof text === "string" && text.length <= limit && text.isWellFormed(), 400);
  const line = multiline ? text.replaceAll("\n", "") : text;
  need(!/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(line), 400);
  // Catch common accidental disclosures in free text. Credentials and issuer
  // contact details are never used to populate either field.
  need(!/\S+@\S+/u.test(text.normalize("NFKC")), 400);
  return text.trim();
}

// Called only from change() inside the authenticated actor's locked transaction.
export async function profileWrite(tx, user, input) {
  need(user?.id && user.login, 401);
  need(
    input &&
      Object.getPrototypeOf(input) === Object.prototype &&
      Object.keys(input).length === fields.length &&
      fields.every((field) => Object.hasOwn(input, field)),
    400,
  );
  const { version, published } = input;
  need(Number.isSafeInteger(version) && version >= 0 && version < 2147483647, 400);
  need(typeof published === "boolean", 400);
  const name = profileText(input.name, 60, false);
  const bio = profileText(input.bio, 320, true);
  need(!published || /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u.test(name), 400);
  const [receipt] =
    version === 0
      ? await tx`INSERT INTO profiles (actor,id,name,bio,published)
        VALUES (${user.id},${randomUUID()},${name},${bio},${published})
        ON CONFLICT (actor) DO NOTHING RETURNING id,version`
      : await tx`UPDATE profiles SET name=${name},bio=${bio},published=${published},version=version+1
        WHERE actor=${user.id} AND version=${version} RETURNING id,version`;
  need(receipt, 409);
  return receipt;
}

// The original submit receipt binds an idea to its author. Never identify an
// author by comparing display names or aliases, including for founding drafts.
const proposals = (sql) => sql`submitted AS (
  SELECT s.id,s.title,s.created,s.revision
  FROM operations op JOIN submissions s ON s.id=op.receipt->>'id'
  WHERE op.actor=(SELECT actor FROM owner) AND op.kind='submit' AND NOT s.withdrawn
)`;

const recent = (sql, rows) => sql`COALESCE((
  SELECT jsonb_agg(item ORDER BY created DESC,href)
  FROM (${rows} ORDER BY created DESC,href LIMIT 12) item
), '[]'::jsonb)`;

const activity = (sql) =>
  recent(
    sql,
    sql`
  SELECT 'proposal' AS kind,title,created,'#'||id AS href FROM submitted
  UNION ALL
  SELECT 'comment',s.title,c.created,'#'||s.id||'/discussion/0/'||c.id
  FROM comments c JOIN submissions s ON (s.id,s.revision)=(c.proposal,c.revision)
  WHERE c.actor=(SELECT actor FROM owner) AND NOT c.hidden AND NOT s.withdrawn
  UNION ALL
  SELECT 'topic',title,created,'#topic/'||id
  FROM forum_topics WHERE actor=(SELECT actor FROM owner) AND NOT hidden
  UNION ALL
  SELECT 'reply',t.title,r.created,'#topic/'||t.id||'/0/'||r.id
  FROM forum_replies r JOIN forum_topics t ON t.id=r.topic
  WHERE r.actor=(SELECT actor FROM owner) AND NOT r.hidden AND NOT t.hidden`,
  );

// Only direct responses: top-level posts on your topics or submissions, plus
// replies to your visible messages. Exclude self-replies and moderated parents.
const replies = (sql) =>
  recent(
    sql,
    sql`
  SELECT 'comment' AS kind,s.title,c.created,'#'||s.id||'/discussion/0/'||c.id AS href,c.author
  FROM submitted s JOIN comments c ON (c.proposal,c.revision)=(s.id,s.revision)
  WHERE c.parent IS NULL AND NOT c.hidden AND c.actor<>(SELECT actor FROM owner)
  UNION ALL
  SELECT 'comment',s.title,c.created,'#'||s.id||'/discussion/0/'||c.id,c.author
  FROM comments p JOIN comments c ON c.parent=p.id
  JOIN submissions s ON (s.id,s.revision)=(c.proposal,c.revision)
  WHERE p.actor=(SELECT actor FROM owner) AND c.actor<>p.actor
    AND NOT p.hidden AND NOT c.hidden AND NOT s.withdrawn
  UNION ALL
  SELECT 'reply',t.title,r.created,'#topic/'||t.id||'/0/'||r.id,r.author
  FROM forum_topics t JOIN forum_replies r ON t.id=r.topic
  WHERE t.actor=(SELECT actor FROM owner) AND r.actor<>t.actor AND r.parent IS NULL
    AND NOT t.hidden AND NOT r.hidden
  UNION ALL
  SELECT 'reply',t.title,r.created,'#topic/'||t.id||'/0/'||r.id,r.author
  FROM forum_replies p JOIN forum_replies r ON r.parent=p.id AND r.topic=p.topic
  JOIN forum_topics t ON t.id=r.topic
  WHERE p.actor=(SELECT actor FROM owner) AND r.actor<>p.actor
    AND NOT p.hidden AND NOT r.hidden AND NOT t.hidden`,
  );

export async function profile(sql, id) {
  need(typeof id === "string" && uuid.test(id), 404);
  // Use one snapshot for the opt-in and everything it authorizes.
  const [result] = await sql`WITH owner AS (
    SELECT actor,id,name,bio FROM profiles WHERE id=${id} AND published
  ), ${proposals(sql)}
  SELECT id,name,bio,${activity(sql)} AS activity FROM owner`;
  need(result, 404);
  return result;
}

export async function dashboard(sql, user) {
  need(user?.id && user.login, 401);
  const [row] = await sql`WITH owner AS (SELECT ${user.id}::text AS actor), ${proposals(sql)}
    SELECT id,name,bio,published,version,${activity(sql)} AS activity,${replies(sql)} AS replies
    FROM owner LEFT JOIN profiles USING(actor)`;
  const { activity: contributions, replies: received, ...saved } = row;
  const profile = saved.id ? saved : { id: null, name: "", bio: "", published: false, version: 0 };
  return { profile, activity: contributions, replies: received };
}
