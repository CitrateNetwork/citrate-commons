-- PostgreSQL 17. Apply as the project owner, never from a request or a build.
BEGIN;
CREATE TABLE IF NOT EXISTS submissions (
  id text PRIMARY KEY, revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{64}$'),
  title text NOT NULL, summary text NOT NULL, body text NOT NULL,
  author text NOT NULL, track text NOT NULL, origin text NOT NULL,
  status text NOT NULL CHECK(status IN ('Draft','Submitted')),
  created timestamptz NOT NULL DEFAULT now(), withdrawn boolean NOT NULL DEFAULT false,
  UNIQUE(id, revision)
);
CREATE TABLE IF NOT EXISTS comments (
  id uuid PRIMARY KEY, proposal text NOT NULL, revision text NOT NULL,
  actor text NOT NULL, author text NOT NULL, body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
  created timestamptz NOT NULL DEFAULT now(), hidden boolean NOT NULL DEFAULT false,
  parent uuid, UNIQUE(id,proposal,revision),
  FOREIGN KEY(proposal,revision) REFERENCES submissions(id,revision),
  FOREIGN KEY(parent,proposal,revision) REFERENCES comments(id,proposal,revision)
);
CREATE INDEX IF NOT EXISTS comments_by_thread ON comments(proposal,revision,created);
CREATE TABLE IF NOT EXISTS ballots (
  proposal text NOT NULL, revision text NOT NULL, actor text NOT NULL,
  chain integer NOT NULL CHECK(chain=40204),
  contract text NOT NULL CHECK(contract='0xb35848ea81b1070849641d382b6052b486c7ad3c'),
  address text NOT NULL CHECK(address ~ '^0x[0-9a-f]{40}$'),
  token text NOT NULL CHECK(token ~ '^[1-9][0-9]{0,77}$'),
  choice smallint NOT NULL CHECK(choice IN (-1,0,1)), version integer NOT NULL DEFAULT 1,
  changed timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(proposal,revision,actor),
  UNIQUE(proposal,revision,chain,contract,token),
  UNIQUE(proposal,revision,chain,address),
  FOREIGN KEY(proposal,revision) REFERENCES submissions(id,revision)
);
CREATE TABLE IF NOT EXISTS operations (
  actor text NOT NULL, request uuid NOT NULL, kind text NOT NULL,
  digest text NOT NULL, receipt jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor, request)
);
CREATE INDEX IF NOT EXISTS operations_budget ON operations(actor,kind,created);
COMMIT;
