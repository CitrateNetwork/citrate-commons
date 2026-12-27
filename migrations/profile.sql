-- CIT-S5.4. Apply as the project owner. The application supplies a random public ID.
BEGIN;
CREATE TABLE IF NOT EXISTS profiles (
  actor text PRIMARY KEY,
  id uuid UNIQUE NOT NULL,
  name text NOT NULL CHECK (length(name) <= 60),
  bio text NOT NULL CHECK (length(bio) <= 320),
  published boolean NOT NULL DEFAULT false CHECK (NOT published OR btrim(name) <> ''),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);
CREATE INDEX IF NOT EXISTS comments_by_actor ON comments(actor,created DESC) WHERE NOT hidden;
CREATE INDEX IF NOT EXISTS comments_by_parent ON comments(parent,created DESC)
  WHERE parent IS NOT NULL AND NOT hidden;
COMMIT;
