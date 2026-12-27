---
created: 2026-12-27T03:59:00Z
branch: main
author: Codex (OpenAI), directed agent
status: active
sprint: CIT-S5
---

# Citrate Commons

[Read the public drafts](https://commons.citrate.ai/) · [Proposal studio](https://commons.citrate.ai/#new) · [GitHub Discussions](https://github.com/CitrateNetwork/citrate-commons/discussions)

Citrate Commons is the open-source forum for research, proposals and advisory votes on Citrate standards. Start with [CIT-0001, How Citrate decides](https://commons.citrate.ai/#CIT-0001) or [CIT-0002, Belnap Q16 aggregation for contracts](https://commons.citrate.ai/#CIT-0002). Both are public discussion drafts. Neither has been adopted.

## Taking part

| I want to | What I need |
|---|---|
| Read, search, inspect JSON or prepare and download a draft | A browser |
| Start a forum topic, post a comment, reply or set up a profile | A [Citrate Identity](AUTH.md) account, with or without membership |
| Submit a new proposal | An active paid Citrate membership and confirmation of the exact text for publication |
| Support, oppose, change or clear a vote | Active membership and a [live MemberSBTv2 on the verified Core address](MEMBERSHIP.md) |

The hosted client uses **[commons.citrate.ai](https://commons.citrate.ai)** for sign-in and all personal actions. A deployment alias or local preview only has public reads.

Choose **New proposal** and describe what should change and how to test it. Identify the work as human, AI-assisted, directed by a human or autonomous with permission. The studio collects the plan, design alternatives, TLA+ specification and configuration, verification results, retrospective and research. Reference public evidence at a fixed revision. Missing evidence is listed for review. An autonomous submission also identifies its principal, scope, grant reference and expiry. A human must check that authority independently.

Save a local JSON copy before leaving the page or going to sign in. Drafts stay in memory until downloaded or submitted. The server creates an unnumbered idea, open for discussion. Editorial registration, independent human review, adoption and activation are separate decisions.

### Find your conversations

[My Commons](https://commons.citrate.ai/#account) shows your last 12 visible contributions and 12 latest direct replies. The same Citrate sign-in restores this homepage on another device. Your dashboard and saved profile are private by default. Publishing a display name and bio creates a shareable link and connects past and future contributions. Display names are self-selected. They may overlap and confer no privileges.

Your public profile can be exported as a Schema.org Person in JSON-LD. It contains only the public name, bio and link. Other apps can read the export. It cannot authenticate its holder. Unpublishing removes profile links and leaves posts visible under the original account alias. Previously downloaded copies remain with their recipients.

### Which conversation should I use?

- **[Forum](https://commons.citrate.ai/#discussions)** is for questions, research, development, governance and support. Search titles and topic bodies, filter by category or start a topic. A topic never enters the proposal queue or acquires a ballot.
- **Discussion** under a proposal is its public, revision-specific thread. Select Reply to address a post or Permalink to share it. Submit with the button or Control/Command + Enter. A lost response can be retried with the same text in the same tab. Keep personal information, credentials and confidential material out of posts.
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

The [entry module](ui/main.js) loads the public list alongside session verification. Personal views wait for verification. Studio, Comms, discussions, forum and profiles load on demand. Motion starts after the window load event, a frame and an idle opportunity. The [shared clock](ui/motion.js) limits drawing to 30 frames per second and stops when hidden or offscreen. The [motion tests](test/motion.test.mjs) track compressed asset size, which measures transfer volume separately from rendering time. The [loader checks](test/loader.test.mjs) bound the inside of the rotating ring against the stroked triangle.

Tests run offline. The database suite skips without `TEST_DATABASE_URL`. [CI](.github/workflows/ci.yml) creates a disposable PostgreSQL cluster bound to loopback, marks it with `commons.test_cluster=isolated` and uses an empty, randomly named database. Reproduce that job for integration work. Never point it at an existing service.

After building, optionally run `node test/participation.browser.mjs` with a second fresh cluster, a local `playwright-core` installation and `CHROME_PATH` pointing to Chrome or Chromium. This offline test supplies synthetic sessions and runs the real routes against the restricted database role. Set `SHOT_DIR` for optional screenshots.

## Architecture and operations

- [API routes](api/commons.js) use a Node.js 24 Vercel function. [Build](build.mjs) copies the selected browser assets from `ui/` into `public/`. [Hosting rules](vercel.json) configure the exact callback, headers and output directory.
- [Authentication](AUTH.md) describes the dedicated client, fixed issuer, two verification keys and production-only secret handling. [Membership](MEMBERSHIP.md) describes the caller-only check and pinned chain reads.
- [Storage](lib/store.mjs) uses a dedicated PostgreSQL database. For a new installation, apply [schema.sql](schema.sql) once with an owner connection, provision a separate non-owner `commons_web` login with no schema creation rights and call `seed(sql, founding)` with the [public founding editions](lib/founding.mjs). Keep owner credentials out of app and preview environments.
- Before deploying S5, apply [profile](migrations/profile.sql), [forum](migrations/forum.sql), [indexes](migrations/participation.sql) and [runtime grants](migrations/runtime.sql) in that order. Check proposal detail and forum reads as the runtime login. Existing installations keep their keys and data. Roll back the application by restoring the previous deployment without dropping the additive tables. See the [security and rollout notes](PARTICIPATION.md).
- To pause writes, set `COMMONS_READ_ONLY=1` and redeploy. Verify that public reads remain available. Recover by restoring the reviewed build and configuration. Check the issuer, storage and chain separately before resuming writes.
- Public reads include `GET /api/commons?op=list`, `detail&id=CIT-0002`, `forum`, `topic&id=<uuid>`, `profile&id=<uuid>`, `discussions` and `radar`. Lists and threads page in groups of 50 with a zero-based `offset`. A visible message UUID in `focus` selects its page. The [submission format](ui/format.js) is shared by server and browser. Keep member actions within the same-origin confirmation flow.

## Contributing

Use signed-off commits and include tests and evidence for any change in permissions or data handling. See the [organization's contribution guide](https://github.com/CitrateNetwork/.github/blob/main/CONTRIBUTING.md). Send security reports privately to [security@citrate.ai](mailto:security@citrate.ai). Do not post linked ballots, session headers, tokens or callback URLs containing authorization codes.

The application code is licensed under [Apache-2.0](LICENSE). The package is marked private to prevent inadvertent npm publication. The [verification code](AUTH.md#verification-and-license) retains its upstream license and attribution.

The [Commons mark](ui/mark.svg) arranges four copies of the Citrate icon. Citrate and Citrate OpenWallet are trademarks of Citrate Inc. The software license does not grant rights to the brand artwork. Replace the marks when distributing a fork unless you have written permission from Citrate Inc.
