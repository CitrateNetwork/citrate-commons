---
created: 2026-12-27T03:41:00Z
branch: main
author: Codex (OpenAI), directed agent
status: active
sprint: CIT-S4
---

# Sign in to Citrate Commons

Anyone with a Citrate Identity account may sign in and discuss a proposal. Membership and the voting credential are separate decisions made for the current action. A verified identity alone gives neither. No GitHub account or wallet is required to sign in. No GitHub access, KYC record, display email or personal access token is requested.

## Registration and operation

The issuer is [auth.citrate.ai](https://auth.citrate.ai/.well-known/openid-configuration). Its discovery document on 27 December 2026 advertised S256, authorization, token, user information and revocation routes. It advertised no dynamic registration endpoint. The issuer operator must register and deploy this exact client before the first sign-in can succeed. A registration patch alone cannot prove a live sign-in.

| Client setting | Required value |
|---|---|
| Client ID and type | `citrate-commons`, public web client, token endpoint authentication method `none` |
| Callback | `https://commons.citrate.ai/auth/callback` only |
| Grant and response | `authorization_code`, `code`, PKCE S256 |
| Scope | `openid` only |
| Server | Node.js 24.7 or later with native ML-DSA-65 support |

Supply two **different** uniformly random 32-byte secrets as unpadded base64url strings (43 characters each) through the hosting provider's production secret store. Never log or commit them. `COMMONS_SESSION_KEY` protects short-lived cookies. Its replacement invalidates existing sessions. `COMMONS_ACCOUNT_KEY` derives the site-specific pseudonymous account identifier from the verified issuer, client and subject. Keep this key stable and backed up. Its loss changes account associations. Plan a reviewed migration before changing it.

## Trust boundaries

1. The [server adapter](lib/auth.mjs) accepts only the canonical HTTPS origin. It binds state, nonce and the PKCE verifier to one encrypted, authenticated ten-minute browser transaction. It refuses duplicate callback fields, substituted cookies, redirects and alternate issuers.
2. The callback exchanges the code at the fixed token endpoint. It checks the ID token under both the issuer's RSA key from its JWKS and the pinned ML-DSA-65 public key. It verifies audience, issuer, nonce, subject, times, authorized party and access-token hash when present. No refresh token is requested or retained.
3. The server checks the authenticated subject at `/me` on sign-in and every protected request. Unavailable or revoked identity fails closed. The encrypted host-only session contains the subject, access token, CSRF value and expiry. Cookies require HTTPS and HttpOnly, with a maximum session lifetime of 15 minutes, further bounded by the identity and access token expirations. Only the rendered pseudonym is for attribution. Never serialize the complete internal principal to a public endpoint.
4. The [membership adapter](lib/membership.mjs) resolves current eligibility server-side. Errors remove privileged actions without excluding ordinary commenters. The route must require current membership for submissions and current membership plus verified voting authority for votes. A route using `checkMembership: false` receives no privileged rights. Neither browser input nor a generic entitlement tier can grant them.
5. Writes, including logout, need same-origin and CSRF validation at the route. On logout revoke the session access token at `/token/revocation` and clear both cookies even on upstream failure. A failed remote revocation leaves a copied session usable until the earlier expiry or successful revocation. Do not allow the CDN to cache personal responses, callbacks, cookies or redirects. Redact callback queries, credentials and session headers from operational telemetry.

## Verification and license

The vendored [verifier](lib/vendor/jws.ts) is byte-identical to [citrate-pqc 37b956ce](https://github.com/CitrateNetwork/citrate-pqc/blob/37b956ce7364836b508334784d7fcdda5264621a/ts/src/jws.ts), copyright 2026 Citrate Inc., under the accompanying [Apache License 2.0](lib/vendor/LICENSE). Its SHA-256 is `ff91452eec7c8711d69ca7cf381f1525b79d2f91a9c28a11f2becc596655c05c`. [The runtime copy](lib/vendor/jws.mjs) was generated with Node 26.13.0's `stripTypeScriptTypes`, removing trailing spaces and tabs and adding an attribution and change header. No verifier logic was edited. Both digests are checked in tests.

The [build pin](lib/vendor/identity-pin.mjs) uses the public 10 December 2026 soak ceremony key. Its 1,952 bytes hash to `a1058a139f423782aaa0ec14de950aba445a3dc7096c0023f3e00cb494fd8068`. The build refuses a replacement advertised only in the live key set. A rotation requires reviewed source and test changes and a new build.

Run `node --test test/auth.test.mjs` from the Commons root. [The tests](test/auth.test.mjs) use generated signing keys and HTTP fixtures in isolation, including a negative check against the production pin. They exercise both signatures, wrong subjects and audiences, revocation, malformed inputs, time bounds, key rotation, the open discussion path and denial of privileged rights during a membership outage. They do not establish availability of a live registered client or successful use by a member.
