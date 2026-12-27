-- CIT-S5.3. Apply as the database owner before enabling forum routes.
BEGIN;
CREATE TABLE IF NOT EXISTS forum_topics (
  id uuid PRIMARY KEY, actor text NOT NULL, author text NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 5 AND 140),
  category text NOT NULL CHECK (category IN ('General','Research','Development','Governance','Support')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created timestamptz NOT NULL DEFAULT statement_timestamp(), hidden boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS forum_replies (
  id uuid PRIMARY KEY, topic uuid NOT NULL REFERENCES forum_topics(id),
  actor text NOT NULL, author text NOT NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  parent uuid, created timestamptz NOT NULL DEFAULT statement_timestamp(),
  hidden boolean NOT NULL DEFAULT false,
  UNIQUE(id,topic),
  FOREIGN KEY(parent,topic) REFERENCES forum_replies(id,topic)
);
CREATE INDEX IF NOT EXISTS forum_replies_by_topic ON forum_replies(topic,created,id) WHERE NOT hidden;
CREATE INDEX IF NOT EXISTS forum_topics_by_actor ON forum_topics(actor,created DESC) WHERE NOT hidden;
CREATE INDEX IF NOT EXISTS forum_replies_by_actor ON forum_replies(actor,created DESC) WHERE NOT hidden;
CREATE INDEX IF NOT EXISTS forum_replies_by_parent ON forum_replies(parent,created DESC)
  WHERE parent IS NOT NULL AND NOT hidden;
COMMIT;
