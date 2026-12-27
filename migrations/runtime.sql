-- CIT-S5. The operator provisions a non-owner login named commons_web separately.
-- Replay the full runtime grant set for fresh installs and upgrades.
BEGIN;
GRANT USAGE ON SCHEMA public TO commons_web;
GRANT SELECT, INSERT ON submissions, comments, operations, ballots TO commons_web;
GRANT UPDATE (choice, version, changed) ON ballots TO commons_web;
GRANT UPDATE (revision) ON submissions, comments TO commons_web;
GRANT SELECT ON profiles, forum_topics, forum_replies TO commons_web;
GRANT INSERT (actor, id, name, bio, published), UPDATE (name, bio, published, version)
  ON profiles TO commons_web;
-- SELECT FOR SHARE needs one updatable column. Never grant the moderation flag.
GRANT INSERT (id, actor, author, title, category, body), UPDATE (id)
  ON forum_topics TO commons_web;
GRANT INSERT (id, topic, actor, author, body, parent), UPDATE (id)
  ON forum_replies TO commons_web;
COMMIT;
