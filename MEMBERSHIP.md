---
created: 2026-12-27T03:46:10Z
branch: main
author: Codex (OpenAI), directed agent
status: active
sprint: CIT-S4
---

# Membership and ballot eligibility

Read [Sign in to Citrate Commons](AUTH.md) for identity registration, session validation and deployment keys. The [membership adapter](lib/membership.mjs) uses the signed-in person's own access token. It needs no wallet key, administrative credential or separate membership secret.

| Action | Required evidence |
|---|---|
| Read the public record | None |
| Comment or reply | Current Citrate Identity session |
| Submit a draft | Current session and paid membership |
| Cast, change or clear a ballot | All submission requirements plus the current Core binding, active registration and live membership token below |

## From sign-in to ballot

1. The server checks the signed-in subject with Citrate Identity. It sends the bearer token only to the issuer, including a parameterless GET to `https://auth.citrate.ai/membership/commons`. This route requires an unexpired access token issued to `citrate-commons`. The response must match the verified subject and contain a Boolean membership decision and a nullable address. A general product entitlement is insufficient.
2. Identity checks payment directly with the membership service. To return a Core address it also requires an active member registration and the subject's signed account binding for chain 40204. The reverse mapping must match the same subject and the wallet registry must have no conflicting owner. A missing address leaves paid members able to submit. Identity failures disable both privileged actions. Commons receives no identity documents or KYC case details.
3. Before accepting a vote, Commons makes fresh reads at `https://rpc.citrate.ai`. It checks the chain ID, genesis block hash and deployed bytecode digest against the pins in the adapter. It reads [MemberSBTv2](https://github.com/CitrateNetwork/citrate-chain/blob/14fa1f22ff98163eec776c4510c478d650d8c9c0/contracts/src/identity/MemberSBTv2.sol) on that chain. The account must map to a positive token ID with active status and an unexpired attestation. The token must resolve back to the same address and pass the contract's liveness check. All views use one block number. A tip older than two minutes, a clock skew over 30 seconds into the future, a changed block hash or an RPC failure prevents voting.
4. The [ballot store](lib/store.mjs) enforces a single ballot per principal, account and token on a proposal revision through [database constraints](schema.sql). A vote is an off-chain signal. The database retains the pseudonymous actor, address, token, network, contract and choice. Keep the ballot table private. Only aggregate counts belong in the public record.

The [route](api/commons.js) ties the confirmation to the account, address, chain, contract and token shown to the voter using a session-specific value. A missing or changed value rejects the request before it reaches storage. Reload and review the new credential before confirming again. This check protects against a change between page load and submission. The issuer and network still determine eligibility on every vote.

The RPC operator can see the requested wallet address and token ID. Chain requests exclude the subject, bearer token, ballot choice and proposal. No browser-supplied wallet determines eligibility. Never log raw issuer responses, session data or linked ballot records.

## Verification and recovery

Run `node --test test/membership.test.mjs test/auth.test.mjs` for isolated checks. These tests cannot prove that a production user can sign in or vote. For acceptance, use a consenting participant's own session and confirm eligibility in the UI before any deliberate ballot. Do not cast a vote on someone else's behalf.

If the chain or token deployment changes, pause writes with `COMMONS_READ_ONLY=1`, review the trusted network and deployment artifacts, and plan how existing ballots carry forward before updating any pin. Clear the variable only after review and testing. A failed chain check does not disable ordinary discussion or paid submissions by itself.

The server trusts the issuer and the configured chain RPC. It checks a recent block and rechecks that block's identity, without independent finality verification. Eligibility is evaluated at the time of a write. An existing vote is not automatically removed if its holder later loses eligibility.
