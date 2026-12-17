# Cryptography, keys and certificates inventory

This inventory records every cryptographic key, signing algorithm, integrity hash, random generator,
password verifier and TLS/certificate boundary in Valo (OWASP ASVS v5.0.0-11.1.2, v5.0.0-11.2.1,
v5.0.0-11.2.2, v5.0.0-11.2.3, v5.0.0-11.4.1, v5.0.0-11.4.3 and v5.0.0-12.3.2). Key storage,
rotation and emergency revocation procedures live in [secret-rotation.md](secret-rotation.md).

Valo implements no cryptographic primitive itself. All runtime cryptography uses Node's `node:crypto`,
Web Crypto (`crypto.getRandomValues`), PostgreSQL's built-in functions (`pgcrypto` / SCRAM-SHA-256)
or `restic` for off-host backup archives.

## Keys, secrets and signing algorithms

| Key or secret | Algorithm and minimum length | Permitted usage paths | What it protects | Rotation and lifecycle |
| --- | --- | --- | --- | --- |
| `SESSION_SECRET` | HMAC-SHA-256; minimum 32 characters (enforced in code) | `artifacts/api-server/src/lib/valo-quota-policy.ts`, `artifacts/api-server/src/lib/valo-security-signals.ts`, `artifacts/api-server/src/lib/valo-privacy-keys.ts`, `artifacts/api-server/src/modules/messages/unsubscribe-token.ts`, `artifacts/api-server/src/modules/messages/valo-email-suppression.ts` | Rate-limit subject pseudonyms, security-signal pseudonyms, one-click unsubscribe tokens (subkey derived via HMAC-SHA-256), keyed email suppression hashes and fallback privacy signing key when `VALO_PRIVACY_KEYRING` is unset | Rotated via `secret-rotation.md` after pinning the existing key in `VALO_PRIVACY_KEYRING` |
| `VALO_PRIVACY_KEYRING` | HMAC-SHA-256 (with `timingSafeEqual` verification) and SHA-256 key fingerprints; minimum 32 characters per key | `artifacts/api-server/src/lib/valo-privacy-keys.ts`, `artifacts/api-server/src/lib/valo-privacy-state.ts`, `artifacts/api-server/src/modules/privacy/valo-erasure-seal.ts`, `artifacts/api-server/src/modules/privacy/valo-privacy-redactions.ts` | Tamper-evident privacy audit hashes, erasure completion seals, tombstoned identity hashes and privacy redaction MACs | Versioned JSON keyring (`current` + historical versions); old versions retained to verify kept records |
| Process workspace credential key (`valo_scope_keys`) | 256-bit ephemeral random key (`randomBytes(32)`), HMAC-SHA-256 per database transaction | `lib/db/src/workspace-scope.ts`, `lib/db/scripts/workspace-row-security.mjs` | Binds each customer PostgreSQL transaction on `valo_workspace_login` to its verified workspace ID, backend PID and backend start time for row-level security | Generated in memory per process; rotated automatically before 7-day expiry and pruned 1 day after expiry |
| `PAYSTACK_WEBHOOK_SECRET` (and legacy `PAYSTACK_SECRET_KEY`) | HMAC-SHA-512 with `timingSafeEqual` and 300-second timestamp replay window (`timestamped` mode) | `artifacts/api-server/src/modules/commerce/valo-paystack-contract.ts`, `artifacts/api-server/src/routes/valo-paystack-webhook.ts` | Authenticity and integrity of raw Paystack payment, refund and dispute webhook bodies | Comma-separated secret list supports zero-downtime overlap rotation |
| `VALO_EMAIL_WEBHOOK_SECRET` | HMAC-SHA-256 (Svix/Resend signed headers) with `timingSafeEqual` | `artifacts/api-server/src/modules/messages/email-events.ts`, `artifacts/api-server/src/routes/valo-email-webhook.ts` | Authenticity and integrity of email delivery, bounce and spam-complaint webhooks | Comma-separated `whsec_` secret list supports zero-downtime overlap rotation |
| `VALO_RECOVERY_CONTROL_KEY_FILE` | HMAC-SHA-256 with `timingSafeEqual` | `artifacts/api-server/src/modules/recovery/valo-recovery-controls.ts` | Integrity of isolated recovery rehearsal control records | Generated fresh per isolated recovery rehearsal and never retained |
| Database login passwords (`VALO_WORKSPACE_LOGIN_PASSWORD`, `VALO_PUBLISHER_LOGIN_PASSWORD`, `VALO_DRAFTER_LOGIN_PASSWORD`, `VALO_REVIEWER_LOGIN_PASSWORD`, `VALO_SERVICE_LOGIN_PASSWORD`) | SCRAM-SHA-256 verifier (RFC 5802: PBKDF2-HMAC-SHA-256, 4096 iterations, 16-byte random salt); minimum 24 printable ASCII characters with >= 8 distinct characters, refusing defaults and `DATABASE_URL` password reuse | `lib/db/scripts/workspace-login.mjs`, `lib/db/scripts/publisher-login.mjs`, `lib/db/scripts/drafter-login.mjs`, `lib/db/scripts/reviewer-login.mjs`, `lib/db/scripts/service-login.mjs` | Authentication of least-privilege PostgreSQL roles (`valo_workspace_login`, `valo_publisher_login`, `valo_drafter_login`, `valo_reviewer_login`, `valo_service_login`) without transmitting plaintext passwords in SQL | Rehearsed rotation and emergency revocation in CI (`artifacts/api-server/src/platform/login-rotation.test.ts`) |
| `VALO_RESTIC_PASSWORD` | `restic` repository encryption (AES-256-CTR + Poly1305-AES with scrypt KDF, provided by restic) | `scripts/ops/recovery_archive.py` | Off-host encrypted backup archives in Backblaze B2 | Rotated via `restic key add` and `restic key remove` |
| Identity provider session tokens (`CLERK_SECRET_KEY` / JWKS) | Managed by Clerk SDK (asymmetric JWT signatures verified against Clerk JWKS + live session re-checks) | `artifacts/api-server/src/middlewares/identity.ts`, `artifacts/api-server/src/platform/session-verification.ts`, `artifacts/api-server/src/platform/valo-managed-session.ts` | Customer and staff session authentication and fresh MFA factor verification | Managed and rotated via Clerk dashboard |

## Integrity hashes and random generators

| Primitive | Algorithm | Permitted usage paths | Purpose |
| --- | --- | --- | --- |
| Integrity digests | SHA-256 (`createHash("sha256")`) | `lib/valo-core/src/publication.ts`, `lib/valo-core/src/privacy-notice.ts`, `artifacts/api-server/src/platform/valo-private-storage.ts`, `artifacts/api-server/src/modules/publication/original-content-adapter.ts`, `artifacts/api-server/src/modules/ai-lanes/valo-customer-ai-domain.ts`, `artifacts/api-server/src/modules/editorial/run-storage.ts`, `artifacts/api-server/src/modules/sources/source-capture.ts`, `lib/db/scripts/expand-only.mjs` | Content, template, guide, source-snapshot, file-asset, policy, privacy-notice, audit-input and migration-statement integrity verification |
| CSP per-response nonce | 144 bits (`crypto.getRandomValues(new Uint8Array(18))`, base64url) | `artifacts/valo/middleware.ts` | Per-response script nonce for strict Content-Security-Policy (`script-src 'nonce-...' 'strict-dynamic'`) |
| Non-security inventory drift fingerprint | PostgreSQL `md5(...)` (sole exception, explicitly non-security) | `artifacts/api-server/src/lib/valo-export-retention-inventory.ts` | Detects whether a legacy retention inventory snapshot changed between read-only inspection and proposal review; never used for authentication, passwords, tokens, signatures or tamper-evident integrity |

## TLS and certificates

- Outbound HTTPS calls from Node (`fetch` / `undici`) and `pg` rely on the runtime's standard TLS
  certificate verification. No product code disables certificate verification (`rejectUnauthorized: false`,
  `NODE_TLS_REJECT_UNAUTHORIZED`, `verify=False` or `--insecure`).
- Edge TLS termination, server certificates, certificate renewal and database transport TLS settings
  belong to the hosting platform once chosen and are checked in the launch review (ASVS Chapter 12 host entries).
- Outbound fetch destinations are restricted in code to HTTPS on fixed provider origins or reviewed
  official source hosts (`artifacts/api-server/src/platform/guidance-hosts.ts`,
  `artifacts/api-server/src/modules/commerce/valo-paystack-contract.ts`,
  `artifacts/api-server/src/lib/valo-render.ts`).

## Algorithm migration and re-protection plan

Every Valo-signed or keyed record carries an explicit domain prefix or version identifier so an
algorithm can be replaced without silent downgrade or data loss:

1. **Domain-separated MACs and tokens** (`valo:quota:v1:`, `valo:security:v1:`, `valo:unsubscribe:v1:`,
   `valo:email-suppression:v1:`, `valo/privacy/inventory/v2`, `keyVersion` on `valo_privacy_events`,
   `valo_privacy_tombstones` and `valo_privacy_erasure_objects`): introduce a new version tag (e.g. `v2`
   or `sha512-...`) alongside a new key version in `VALO_PRIVACY_KEYRING`.
2. **Dual verification during cutover**: deploy verification code that accepts both the retiring
   version (read-only verification) and the new algorithm/key version (all new writes).
3. **Re-protection of retained records**: re-seal long-lived retained records (privacy audit/erasure seals
   and suppression checksums where source inputs remain available, or append an anchor digest under the
   new algorithm for immutable append-only histories) and verify the hourly history digest check passes.
4. **Retirement**: once no active token or verification window requires the retiring algorithm, remove
   its write path and reject new records signed with it while keeping historical read verification only
   where legally required.
