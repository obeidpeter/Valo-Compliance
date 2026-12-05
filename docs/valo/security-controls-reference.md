# Security controls reference: validation, entry points and field rules

This reference documents three areas called out by the OWASP ASVS 5.0.0 baseline map
([security-baseline.md](../architecture/security-baseline.md)):

1. Cross-field and interdependent validation rules (v5.0.0-2.1.2).
2. Complete API entry-point and authentication-strength inventory (v5.0.0-6.1.3, v5.0.0-6.3.4).
3. Field-level authorization and redaction rules (v5.0.0-8.1.2).

## 1. Cross-field and interdependent validation rules (v5.0.0-2.1.2)

| Domain | Interdependent fields checked together | Enforcement path |
| --- | --- | --- |
| Requirements checker questionnaire | Follow-up questions depend on parent answers (e.g. employee count band only when the business has employees; registration/industry follow-ups only when relevant); irrelevant answers are excluded from evaluation | `artifacts/valo/src/lib/checker.ts`, `artifacts/api-server/src/modules/rules/valo-assessments.ts`, `lib/valo-core/src/checker.ts` |
| Business profile and document edits | `expectedRevision` must match the persisted workspace `profileRevision` or document `currentRevision` (optimistic concurrency, HTTP 409 on stale write) | `artifacts/api-server/src/lib/valo-validation.ts`, `artifacts/api-server/src/modules/workspaces/valo-workspaces.ts`, `artifacts/api-server/src/modules/documents/valo-documents.ts` |
| Commerce checkout and payment settlement | Provider transaction `amount`, `currency` (`NGN`), `reference`, `domain` (`test` vs `live`), `valoOrderId` and `workspaceId` must all agree with the persisted order before settlement or entitlement grant | `artifacts/api-server/src/modules/commerce/valo-paystack-contract.ts`, `artifacts/api-server/src/modules/commerce/valo-commerce.ts` |
| Customer AI drafting financial inputs | `contingencyPercent` and `customerBudgetCeilingKobo` are accepted only on `business_proposal` tasks that supply a positive base amount (line items or `amountKobo`); unit price, quantity, discount and VAT rate are validated together | `artifacts/api-server/src/modules/ai-lanes/valo-customer-case-binding.ts`, `lib/valo-core/src/money.ts` |
| Privacy erasure and workspace holds | Active `valo_privacy_holds` block automated erasure execution; erasure requires a verified privacy case and matches requester identity against workspace ownership | `artifacts/api-server/src/modules/privacy/valo-privacy-processing.ts` |
| Document export requests | Export format (`docx` / `pdf`), document revision ownership, workspace authorization and `Idempotency-Key` are validated together; finished exports require zero completeness gaps | `artifacts/api-server/src/routes/valo-exports.ts`, `artifacts/api-server/src/modules/exports/valo-exports.ts` |

## 2. API entry points and authentication strength (v5.0.0-6.1.3, v5.0.0-6.3.4)

All HTTP traffic passes through `artifacts/api-server/src/app.ts` (security headers, production gate,
request complexity limits, JSON body limits and security signal accounting) and `artifacts/api-server/src/routes/index.ts`.

| Route module | Entry points | Authentication mechanism | Required factor strength | Database connection / boundary |
| --- | --- | --- | --- | --- |
| `artifacts/api-server/src/routes/health.ts` | `GET /api/healthz` | Public (unauthenticated) | None | None (read-only liveness) |
| `artifacts/api-server/src/routes/valo-page-timing.ts` | `POST /api/public/page-timings` | Public rate-limited telemetry (gated by `VALO_PAGE_TIMING=on`) | None | Application/service login (aggregate counts only) |
| `artifacts/api-server/src/routes/valo-unsubscribe.ts` | `POST /api/public/unsubscribe`, `GET/POST /api/public/unsubscribe/one-click` | Signed HMAC-SHA-256 unsubscribe token (scoped to workspace + reminder, rate-limited) | Cryptographic bearer token | Workspace-scoped write via `valo_workspace_login` |
| `artifacts/api-server/src/routes/valo-paystack-webhook.ts` | `POST /api/webhooks/paystack` | Raw-body HMAC-SHA-512 signature (`PAYSTACK_WEBHOOK_SECRET` with 300s replay window, or mode-matched legacy key) | Cryptographic webhook signature | Application/service login (persists event before async verification) |
| `artifacts/api-server/src/routes/valo-email-webhook.ts` | `POST /api/webhooks/email` | Raw-body Svix/Resend HMAC-SHA-256 signature (`VALO_EMAIL_WEBHOOK_SECRET`) | Cryptographic webhook signature | Application/service login (development mailer only) |
| `artifacts/api-server/src/routes/valo.ts` | Public catalogue/resources/discovery/status (`/api/public/*`), development-only registers (`/api/development/*`), customer workspace/profile/documents/templates/support (`/api/workspace/*`) | Public read-only for `/api/public/*`; development-gated for `/api/development/*`; Clerk verified session + verified email + same-origin CSRF for `/api/workspace/*` | Customer 1-factor Clerk session (live recheck on sensitive routes, <= 60s recheck on everyday routes) | `valo_workspace_login` with per-transaction RLS for `/api/workspace/*` |
| `artifacts/api-server/src/routes/valo-exports.ts` | `/api/v1/documents/:id/exports`, `/api/v1/exports`, `/api/v1/exports/:id/retry`, `/api/v1/exports/:id/file` | Clerk verified session + verified workspace + same-origin CSRF + export rate limit | Customer Clerk session | `valo_workspace_login` (RLS) + private storage |
| `artifacts/api-server/src/routes/valo-customer-ai.ts` | `/api/workspace/ai-usage`, `/api/workspace/ai-drafts/*` | Clerk verified session + verified workspace + same-origin CSRF + AI quota | Customer Clerk session | `valo_workspace_login` (RLS) |
| `artifacts/api-server/src/routes/valo-commerce.ts` | `/api/workspace/purchases`, `/api/workspace/owned-template-editions`, `/api/workspace/orders/*` | Clerk verified session + verified workspace + same-origin CSRF (live Clerk recheck on checkout/refund/receipt) | Customer Clerk session (live recheck) | `valo_workspace_login` (RLS) |
| `artifacts/api-server/src/routes/valo-messages.ts` | `/api/workspace/messages` | Clerk verified session + verified workspace | Customer Clerk session | `valo_workspace_login` (RLS) |
| `artifacts/api-server/src/routes/valo-requirements.ts` | Public checker preview + `/api/workspace/assessments/*`, `/api/workspace/tasks/*`, `/api/workspace/reminders/*` | Public for anonymous checker preview; Clerk verified session + verified workspace + same-origin CSRF for workspace routes | Customer Clerk session | `valo_workspace_login` (RLS) for workspace routes |
| `artifacts/api-server/src/routes/valo-payment-concerns.ts` | Customer `/api/workspace/payment-concerns/*` and finance `/api/admin/payment-concerns/*` | Clerk verified session for customer; independent `finance` staff role + fresh MFA + live session check for admin | Customer 1FA; Staff 2FA (fresh MFA) | `valo_workspace_login` for customer; audited staff access for finance |
| `artifacts/api-server/src/routes/valo-support-lifecycle.ts` | Customer `/api/workspace/support-cases/*` and staff `/api/admin/support-cases/*` | Clerk verified session for customer; independent `support`/`content` staff role + fresh MFA + live session check for admin | Customer 1FA; Staff 2FA (fresh MFA) | `valo_workspace_login` for customer; consent-gated + audited for staff |
| `artifacts/api-server/src/routes/valo-customer-access.ts` | `/api/public/access-support`, `/api/workspace/account`, `/api/workspace/privacy-cases/*`, `/api/workspace/orders/:id/dispute-information`, `/api/admin/refunds/*`, `/api/admin/disputes/*`, `/api/admin/privacy-cases/*`, `/api/admin/privacy-holds/*`, `/api/admin/operations` | Public rate-limited for access-support; Clerk live session for customer account/privacy/disputes; independent `finance`/`privacy`/`system` role + fresh MFA for `/api/admin/*` | Customer 1FA (live recheck); Staff 2FA (fresh MFA) | `valo_workspace_login` for customer; audited staff access for admin |
| `artifacts/api-server/src/routes/valo-session-verification.ts` | `GET /api/session/mfa` live staff MFA re-check and `POST /api/session/clear` same-origin `Clear-Site-Data` handler (mounted in `valo.ts`) | Clerk live session & user re-verification for MFA; same-origin CSRF for session clear | Enforces live staff 2FA check on `/session/mfa`; same-origin browser clear on sign-out | N/A (read-only / header-only) |
| `artifacts/api-server/src/routes/valo-staff-roles.ts` | `/api/admin/staff-roles/*`, `/api/admin/audit-history` | Permanent `system` role + fresh MFA + live session check + same-origin CSRF | Staff 2FA (fresh MFA) | Audited append-only staff tables |
| `artifacts/api-server/src/routes/valo-operational-alerts.ts` | `/api/admin/operational-alerts` | Authorised staff role + fresh MFA + live session check | Staff 2FA (fresh MFA) | Read-only operational alert journal |
| `artifacts/api-server/src/routes/valo-source-controls.ts` | `/api/admin/source-controls/*`, `/api/admin/source-register/*`, `/api/admin/editorial/*` | `content` / `system` staff role + fresh MFA + live session check + same-origin CSRF | Staff 2FA (fresh MFA) | Audited staff + `valo_drafter_login` for candidate preparation |
| `artifacts/api-server/src/routes/valo-manual-library.ts` | `/api/workspace/manual-premium-templates/:id/download` and `/api/admin/manual-library/*`, `/api/admin/owner-guidance/*` | Customer entitlement check for workspace download; `content` / `owner` staff role + fresh MFA for admin | Customer 1FA; Staff 2FA (fresh MFA) | `valo_workspace_login` for customer; audited staff for admin |
| `artifacts/api-server/src/routes/valo-acceptance-review.ts` | `/api/admin/acceptance-cases/*` | Independent reviewer role (cannot be the content preparer) + fresh MFA + live session check | Staff 2FA (fresh MFA) | Append-only acceptance review tables |
| `artifacts/api-server/src/routes/valo-owner-prices.ts`, `artifacts/api-server/src/routes/valo-owner-bundles.ts`, `artifacts/api-server/src/routes/valo-owner-settings.ts`, `artifacts/api-server/src/routes/valo-owner-refund-policy.ts` | `/api/admin/owner/*` commercial governance endpoints | Owner role + fresh MFA + live session check + same-origin CSRF | Staff 2FA (fresh MFA) | Audited append-only commercial change tables |

Internal server-side CLI commands (migrations, empty-database bootstrap, publication, editorial review,
and login rotation) execute directly on the host with isolated database logins (`VALO_MIGRATION_DATABASE_URL`,
`VALO_PUBLISHER_DATABASE_URL`, `VALO_DRAFTER_DATABASE_URL`, `VALO_REVIEWER_DATABASE_URL`) and expose no
HTTP endpoint.

## 3. Field-level authorization and redaction rules (v5.0.0-8.1.2)

| Resource / area | Restricted field(s) | Rule | Enforcement path |
| --- | --- | --- | --- |
| Audit history (`GET /api/admin/audit-history`) | Refund decision reasons (`reason`) | Visible only to finance workflows; omitted/redacted from system operator audit summaries so non-finance staff cannot read buyer refund reasons | `artifacts/api-server/src/modules/staff/valo-audit-history.ts` |
| Acceptance review records | Reviewer decisions, notes and `caseHash` | Append-only once recorded; content preparers cannot act as independent reviewers on their own cases | `artifacts/api-server/src/modules/acceptance-review/acceptance-cases.ts`, `artifacts/api-server/src/routes/valo-acceptance-review.ts` |
| Support cases and workspace sharing | Workspace content fields (documents, profile, assessments) | Hidden from support staff unless the customer explicitly records `service-sharing-v1` sharing consent; every staff read writes a pre-read `valo_staff_access_audit` row naming the exact object | `artifacts/api-server/src/modules/support/valo-support-lifecycle.ts`, `artifacts/api-server/src/modules/staff/valo-staff-roles.ts` |
| Public catalogue and discovery | Unreleased drafts, held items, withdrawn editions and premium template full bodies | Excluded from `/api/public/catalogue`, `/api/public/discovery`, `/api/public/resources` and `/api/public/templates/:slug`; paid template files require verified entitlement | `artifacts/api-server/src/modules/catalogue/valo-released-content.ts`, `artifacts/api-server/src/routes/valo.ts` |
| All HTTP JSON responses | Any internal database column not declared in the OpenAPI contract | Every 2xx JSON route response is parsed through its Zod response schema (`@workspace/api-zod` or webhook ack schema), stripping any undeclared fields | `artifacts/api-server/src/routes`, `artifacts/api-server/src/lib/valo-workspace-export-http.ts` |
| Process logs and error responses | Personal data, emails, tokens, cookies, raw SQL and stack traces | Redacted from pino logs and replaced with safe messages + `requestId` on HTTP errors | `artifacts/api-server/src/platform/logger.ts`, `artifacts/api-server/src/platform/http-errors.ts` |
