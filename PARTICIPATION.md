---
created: 2026-12-27T23:11:00Z
branch: feat/commons-participation
author: Codex (OpenAI), directed agent
status: active
sprint: CIT-S5
---

# Participation security and release checks

## Account boundaries

The [Identity adapter](lib/auth.mjs) requires both the issuer's RSA and pinned ML-DSA-65 signatures for an ID token. The active subject is rechecked with Identity. The account key derives a stable Commons-specific pseudonym. Do not rotate that key without migrating account associations. Publishing a profile exposes a separate random identifier. The display name and export cannot establish identity. A new session for the same subject restores the saved profile. Other Citrate applications do not automatically import it.

Personal activity and ballot reads require the current session's CSRF header. All writes check the canonical origin, content type and session. Profile, topic, reply and comment writes require authentication. Proposal and vote writes also check [current eligibility](MEMBERSHIP.md). Participation is session-authorized. A comment, ballot or JSON export is not an individually signed statement. A ballot confirmation binds the displayed credential to the session. That MAC, an idempotency digest and a DCO trailer are not digital signatures.

Keep the runtime login separate from the schema owner. Only the owner can moderate the new forum records. A hidden topic suppresses its replies, and a hidden parent cannot be resolved by permalink. Public activity excludes withdrawn and hidden records. The dashboard shows direct replies without revealing a private inbox to profile visitors.

An actor lock covers receipts, content binding, version checks and hourly budgets. Limits are 4 proposals, 90 ballot writes, 45 comments, 8 topics, 45 forum replies and 20 profile edits per hour. A matching unpublish is allowed even at the edit limit. Retry the same request with the same key after an ambiguous result. A changed operation requires a new key. Reload after a stale revision or credential conflict.

## Storage and transport

- Session and sign-in cookies use AES-256-GCM with separate context, short lifetimes, Secure and HttpOnly. Private API responses use no-store. The client retains retry digests in memory.
- [Neon storage](https://neon.com/docs/security/security-overview) and [Vercel storage](https://vercel.com/docs/security/compliance) use provider-managed AES-256 at rest. This protects stored media. The runtime and authorized database administrators can read linked ballots, receipts and private profile fields. The application does not provide end-to-end encryption of records. Never log raw credentials, linked choices, private profile content or callback parameters.
- [Controlled service calls](lib/transport.mjs) use verified TLS 1.3, X25519MLKEM768 and AES-256-GCM or ChaCha20-Poly1305. This covers Identity, RPC, PostgreSQL, the RSS source and the preview's upstream data. Incompatible peers fail closed. The offline cluster and the read-only loopback preview use local test transport. [Neon documents hybrid negotiation](https://neon.com/docs/connect/connect-securely).
- Public posts, public profiles and exported files are meant for sharing. Users control downloaded files, including local proposal drafts. Store drafts on an encrypted device.

## External compatibility decisions

The deployment owner accepted these limited external dependencies on 27 December 2026. Recheck by 10 January 2027 and at provider or client changes. Do not widen these exceptions to other connections.

| Boundary | Scope and next check |
| --- | --- |
| Public browsers | [Vercel's edge](https://vercel.com/docs/cdn-security/encryption) offers hybrid TLS to compatible clients. Browsers and proxies may negotiate other secure options. Verify the served HSTS policy and group negotiation again. |
| Certificates | Public TLS authentication still uses classical certificates. Hybrid key establishment does not make the certificate signature post-quantum. Recheck trusted PQ certificate support. Keep both application signature checks mandatory. |
| GitHub | The fixed public [Atom feed](lib/discussions.mjs) permits X25519 alongside the hybrid group on verified TLS 1.3 with 256-bit ciphers. It sends no credentials, queries, ballots or private discussion data. Retire the compatibility group when GitHub accepts hybrid-only negotiation. GitHub's platform and Git signatures do not provide a PQ application attestation. |

## Rollout and recovery

1. Run the build and [isolated database checks](test/postgres.mjs). Verify the restricted role can participate and cannot moderate, delete private profiles or create tables. Run the optional [offline browser exercise](test/participation.browser.mjs).
2. Record the previous deployment. Verify the existing schema and draft IDs. Apply the additive [migrations](README.md#architecture-and-operations) with bounded locks and an owner connection. Never run migrations during a request or a build.
3. Confirm the prior build still serves both drafts. Stage the new build without moving the domain. Verify the asset hashes, public reads, both feeds, denial of anonymous writes and private reads, and canonical-host restrictions. Promote and repeat on the live origin. Avoid live comments, sign-ins or votes without explicit participant consent.
4. On failure restore the prior deployment and preserve the new tables. Keep keys unchanged. If an incident affects data integrity, use the read-only switch and investigate before restoring writes. Never restore over active records without an authorized recovery plan.
