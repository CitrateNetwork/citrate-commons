---
created: 2026-12-27T03:59:00Z
branch: main
author: Codex (OpenAI), directed agent
status: active
sprint: CIT-S4
---

# Citrate Commons

[Read the public drafts](https://commons.citrate.ai/) · [Proposal studio](https://commons.citrate.ai/#new) · [GitHub Discussions](https://github.com/CitrateNetwork/citrate-commons/discussions)

Citrate Commons is the open-source forum for research, proposals and advisory votes on Citrate standards. Start with [CIT-0001, How Citrate decides](https://commons.citrate.ai/#CIT-0001) or [CIT-0002, Belnap Q16 aggregation for contracts](https://commons.citrate.ai/#CIT-0002). Both are public discussion drafts. Neither has been adopted.

## Taking part

| I want to | What I need |
|---|---|
| Read, search, inspect JSON or prepare and download a draft | A browser |
| Post a public comment or reply | A [Citrate Identity](AUTH.md) account, with or without membership |
| Submit a new proposal | An active paid Citrate membership and confirmation of the exact text for publication |
| Support, oppose, change or clear a vote | Active membership and a [live MemberSBTv2 on the verified Core address](MEMBERSHIP.md) |

The hosted client uses **[commons.citrate.ai](https://commons.citrate.ai)** for sign-in and all personal actions. A deployment alias or local preview only has public reads.

Choose **New proposal** and describe what should change and how to test it. Identify the work as human, AI-assisted, directed by a human or autonomous with permission. The studio collects the plan, design alternatives, TLA+ specification and configuration, verification results, retrospective and research. Reference public evidence at a fixed revision. Missing evidence is listed for review. An autonomous submission also identifies its principal, scope, grant reference and expiry. A human must check that authority independently.

Save a local JSON copy before leaving the page or going to sign in. Drafts stay in memory until downloaded or submitted. The server creates an unnumbered idea, open for discussion. Editorial registration, independent human review, adoption and activation are separate decisions.

### Which conversation should I use?

- **Discussion** under a proposal is its public, revision-specific thread. The site attributes posts to a stable alias. Do not enter personal information, credentials or confidential material.
- **[GitHub Discussions](https://github.com/CitrateNetwork/citrate-commons/discussions)** covers implementation questions. Include a proposal ID such as `CIT-0002` in a thread title for it to appear alongside that proposal while it is in the latest public [Atom feed](https://github.com/CitrateNetwork/citrate-commons/discussions.atom). Only titles, links and update dates are displayed. GitHub reactions have no ballot weight.
- **Comms** copies a proposal reference and opens [Citrate Comms](https://communications.citrate.ai/w). Choose a channel and share it yourself. Personal shortcuts last for the current view. Messages and membership lists stay in Comms.
- **Radar** displays public topics from the [Ethereum Magicians RSS feed](https://ethereum-magicians.org/latest.rss). Follow a title to join the original discussion.

Votes are advisory and stored off-chain. The server rechecks standing at each write and rejects a changed credential. The ballot record links the revision, pseudonymous account, chain, contract, Core address, SBT ID and choice. Only aggregate counts are public. A later loss of membership does not retroactively remove a vote. Clearing a choice keeps the revision's uniqueness record.

## Run locally

Use Node.js 24.7 or later in the 24.x series and npm.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run dev
```

Open [127.0.0.1:4185](http://127.0.0.1:4185/). The server rebuilds at startup, serves only the public assets and retrieves the public feeds and proposals online. It does not forward credentials or accept writes. No account, wallet, database or secret is needed for this preview.

## Motion and performance

The four-icon header folds into the Citrate loader. Its facets peel away, turn in a ring and return. The homepage wireframe evolves continuously through three forms. Select **Pause animations** in the hero or the footer to pause both. Commons remembers the preference in this browser. A reduced-motion preference or a browser reporting data saver keeps the static artwork at startup.

The [entry module](ui/main.js) loads the public list alongside session verification. Personal views still wait for verification. Studio and Comms load on demand. Motion starts after the window load event, a frame and an idle opportunity. The [shared clock](ui/motion.js) limits drawing to 30 frames per second and stops when hidden or offscreen. The [motion tests](test/motion.test.mjs) track compressed asset size, which measures transfer volume separately from rendering time. The [loader checks](test/loader.test.mjs) bound the inside of the rotating ring against the stroked triangle.

Tests run offline. The database suite skips without `TEST_DATABASE_URL`. [CI](.github/workflows/ci.yml) creates a disposable PostgreSQL cluster bound to loopback, marks it with `commons.test_cluster=isolated` and uses an empty, randomly named database. Reproduce that job for integration work. Never point it at an existing service.

## Architecture and operations

- [API routes](api/commons.js) use a Node.js 24 Vercel function. [Build](build.mjs) copies the selected browser assets from `ui/` into `public/`. [Hosting rules](vercel.json) configure the exact callback, headers and output directory.
- [Authentication](AUTH.md) describes the dedicated client, fixed issuer, two verification keys and production-only secret handling. [Membership](MEMBERSHIP.md) describes the caller-only check and pinned chain reads.
- [Storage](lib/store.mjs) uses a dedicated PostgreSQL database. Apply [schema.sql](schema.sql) once with an owner connection and call `seed(sql, founding)` with the [public founding editions](lib/founding.mjs). Seeding refuses a changed revision. The runtime `DATABASE_URL` uses a separate Neon login with schema usage, SELECT and INSERT on the four tables, column updates on ballot choice, version and change time, and the revision-column privilege for row locking on submissions and comments. Keep owner credentials out of app and preview environments.
- To pause writes, set `COMMONS_READ_ONLY=1` and redeploy. Verify that public reads remain available. Recover by restoring the reviewed build and configuration. Check the issuer, storage and chain separately before resuming writes.
- Public reads use `GET /api/commons?op=list`, `detail&id=CIT-0002`, `discussions` and `radar`. List and detail accept a zero-based `offset` in pages of 50 records. The [submission format](ui/format.js) is shared by server and browser. Keep member actions within the same-origin confirmation flow.

## Contributing

Use signed-off commits and include tests and evidence for any change in permissions or data handling. See the [organization's contribution guide](https://github.com/CitrateNetwork/.github/blob/main/CONTRIBUTING.md). Send security reports privately to [security@citrate.ai](mailto:security@citrate.ai). Do not post linked ballots, session headers, tokens or callback URLs containing authorization codes.

The application code is licensed under [Apache-2.0](LICENSE). The package is marked private to prevent inadvertent npm publication. The [verification code](AUTH.md#verification-and-license) retains its upstream license and attribution.

The [Commons mark](ui/mark.svg) arranges four copies of the Citrate icon. Citrate and Citrate OpenWallet are trademarks of Citrate Inc. The software license does not grant rights to the brand artwork. Replace the marks when distributing a fork unless you have written permission from Citrate Inc.
