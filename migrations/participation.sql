-- Public bylines resolve only through successful authenticated intake receipts.
CREATE INDEX IF NOT EXISTS submitted_by_id ON operations ((receipt->>'id')) WHERE kind='submit';
CREATE INDEX IF NOT EXISTS visible_comment_order ON comments(proposal,revision,created,id) WHERE NOT hidden;
