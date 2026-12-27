---
created: 2026-12-27T22:52:00Z
branch: feat/commons-participation
author: Codex (OpenAI), directed agent
status: active
sprint: CIT-S5
---

# CIT-S5 · Participating in Commons

Base `c8c590a911210ac6edf1be6451184399c3c4cfaa`. Scope is the open Commons app. Keep Identity, membership contracts, private standards and production data unchanged. Use the existing verified subject and stable account derivation. Read public content without sign-in. No publication, migration or deployment from the test loop.

| Work | Data source and boundary | Acceptance |
| --- | --- | --- |
| S5.1 Discussion | Public proposal revisions and visible comments in PostgreSQL. Authenticated subject for writes. | Join without membership. Reply with context, navigate directly to a posted message across pages, retry without duplicating a post. |
| S5.2 Vote | Existing personal ballot and public counts. Fresh paid membership, linked Core address and live MemberSBTv2 on every write. | See totals and current choice, confirm, change and clear. Distinguish unauthenticated, ineligible and unavailable states. Never publish a voter or accept browser-supplied eligibility. |
| S5.3 Forum | Dedicated persistent topic and reply records. Existing submission records for proposal conversations. Public GitHub Discussions and Ethereum Magicians independently. | Search and browse, start a topic or reply with any Citrate login, deep-link, and retain moderation boundaries. No proposal privileges for topic authors. |
| S5.4 Home | Private activity derived from actor-owned contributions and visible replies. Optional public name and bio attached to the authenticated actor, with a random public identifier. | Resume on a second session, link visible authors, edit only your own profile, opt out, export public fields without email, subject, membership, token, ballot, or private activity. |

Check the original Node 24 test suite (93 baseline passes and one database suite skipped without a disposable cluster), build, temporary PostgreSQL 17 with the CI sentinel, route permissions, mobile and desktop browser paths, and review. Main risks are disclosure across accounts, duplicate writes after network failure, inaccessible controls, abuse, and deployment before migration. Record the implementation and verification outcome separately.
