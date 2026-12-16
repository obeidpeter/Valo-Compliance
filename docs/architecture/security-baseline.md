# The security baseline

Design for the finishing plan's Phase 7 row "The security baseline. No mapping to OWASP ASVS exists,
only scans and tests. Write control, code and cited test for each, with a check that the citations
exist", for SEC-001 to SEC-008. It is a proposal under the owner's delegation of 24 November.

The map is Valo's own. It is not an assessment, a verification or a certification, and nothing in it
accepts a requirement. The register names "Security / independent assessor" as the owner of each of
SEC-001 to SEC-008, and gives each the same risk: "Passing builds and generic scans are not
independent security acceptance." The map is for that assessor to start from.

The baseline, verbatim from the specification (VALO-TRD-001 v1.1, section 20, "Security and abuse
prevention"): "Use OWASP ASVS Level 2 as the proposed application-security verification baseline.
Map applicable controls to evidence; do not claim certification merely because a scanner was run.
[S19]" Its source S19 is "OWASP: Application Security Verification Standard", and the source context
adds: "Level 2 is a proposed Valo target, not a certification claim."

The requirements it bears on, verbatim from the specification:
- SEC-001, "Object-level authorisation": "Validate tenant membership and specific resource permission
  in every API, background job, search query and download. Accept: automated negative tests enumerate
  cross-tenant ID substitutions across all private entity types."
- SEC-002, "Transport, storage and secrets": "Require HTTPS, secure cookies, managed encryption at rest
  and protected secrets. Accept: no secret-bearing client bundle; sensitive backups and storage objects
  are not publicly addressable; rotation tests pass."
- SEC-003, "Input and output controls": "Use parameterised database access, schema validation,
  sanitised rich text and a restrictive content-security policy. Apply CSRF protection to
  cookie-authenticated mutations. Accept: stored/reflected XSS, injection and cross-site mutation tests
  pass."
- SEC-004, "Renderer and network isolation": "Render only approved templates and sanitised content;
  disable remote network access in the PDF worker unless explicitly allowlisted. Accept: document text
  cannot fetch cloud metadata, local files, private URLs or execute embedded script/macros."
- SEC-005, "Abuse and quotas": "Start with configurable ceilings: anonymous reads 60/min/IP,
  authenticated reads 120/min/user, AI 5/min, checkout and export creation 10/min/user plus account
  limits. Accept: legitimate errors explain recovery; distributed abuse and financial-cost spikes
  trigger alerts."
- SEC-006, "Privileged operations": "Require staff MFA, least privilege and time-bounded break-glass
  access. Isolate drafting, review and publisher service credentials. Accept: no actor bypasses content
  gates or accesses private drafts without permission; automation cannot grant roles, change policy or
  suppress its own audit evidence."
- SEC-007, "Vulnerability management": "Scan code, dependencies and secrets on each merge;
  independently review before public launch. Accept: no open critical or high exploitable issues in
  launch paths, with lower-severity exceptions owned and time-bound."
- SEC-008, "Monitoring and response": "Alert on repeated denied access, bulk exports, role changes,
  signature failures and unusual payment/AI activity. Accept: a tabletop incident demonstrates
  containment, evidence preservation, privacy escalation and customer communications."

## What there was

- **Scans and tests.** Every merge runs the dependency and secret checks and the static checks with
  their canary. The tests for SEC-001 to SEC-008 run in CI and are cited in the CI evidence register:
  the tenant substitution tests, row-level security, the cross-site, stored markup and reflection
  tests, the renderer's isolation, the limits, staff roles and fresh factors, and the incident
  rehearsal.
- **No map.** Nothing said which of the standard's requirements Valo meets, which it leaves to the
  identity provider or the host, which do not apply, and which it does not meet.

## The standard

- **OWASP ASVS 5.0.0**, of May 2025. On 26 November 2026 the project's own README names 5.0.0 as the
  latest stable release, and 5.0.1, a patch, as the next.
- **Levels 1 and 2**: the 70 requirements of Level 1 and the 183 more of Level 2, 253 in all. Level 3
  is left out: the specification proposes Level 2.
- **Identifiers** in the form the standard asks other documents to use, `v5.0.0-<chapter>.<section>.<requirement>`,
  so a later version's renumbering cannot change what one means.
- **Its text stays at the source.** The standard is licensed CC BY-SA 4.0. The register holds only
  its identifiers and levels, and Valo's own words about Valo; read each requirement in the standard.
- **The file read**: the standard's own CSV at
  `https://github.com/OWASP/ASVS/raw/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv`,
  whose SHA-256 the register records. The check pins the list's own digest: the SHA-256 of one line
  `<identifier> <level>` for each Level 1 and 2 requirement, in the file's order. To recompute it from
  the file:

  ```sh
  python3 -I -c 'import csv,hashlib,sys; r=[x for x in csv.DictReader(open(sys.argv[1],encoding="utf-8")) if x["L"] in ("1","2")]; print(hashlib.sha256("".join(x["req_id"][1:]+" "+x["L"]+"\n" for x in r).encode()).hexdigest())' OWASP_Application_Security_Verification_Standard_5.0.0_en.csv
  ```

## The register

`docs/registers/security-baseline.json` holds one entry for each requirement, in the standard's
order. Each has its identifier, its level and a status, the Valo requirements it bears on, and:

| Status | What the entry holds |
| --- | --- |
| met | Valo's control, the code that holds it, and the tests or CI steps that show it |
| partly met | the control, its code, what shows the part that is done, and the gap: what is not done or not shown |
| untested | the control and its code, and the gap: no test or CI step shows it yet |
| not met | the gap: what is needed |
| not applicable | the reason: Valo has nothing the requirement is about |
| identity provider | the reason: what the sign-in provider does for Valo and what the launch review must check; and what Valo does itself |
| host | the reason: what the hosting platform must do once one is chosen, to check at launch |

- **Evidence is what CI runs.** A test counts only if the CI evidence register cites it, so its job
  fails when it does not pass (decision 0010). A CI step counts only if the workflow runs it in the
  named job, so a failure fails the job. This change cites 25 tests for the first time, the map's
  own check among them.
- **Code is named by path**, and where one function holds the control, by `path#symbol`, which must
  be found in the file. A path that moves breaks the check, so the map cannot go quietly stale.

## The check

`scripts/src/valo/security-baseline.test.ts`, in the foundation job's scripts suite, fails when:
- the register's entries are not the standard's 253 Level 1 and 2 requirements, at their levels, in
  its order;
- an entry's status is not one of the seven, or it lacks what its status needs;
- a path does not exist, or a named symbol is not in its file;
- a test is not cited in the CI evidence register, or a step is not in its job;
- an entry bears on a requirement the register does not hold, or none, unless it does not apply;
- an entry's words begin as the standard's do ("Verify that"), the sign of text pasted from it;
- the design's count for a status differs from the register's, or the design leaves out a requirement
  that is not met.

A fixture test shows each of these failing. What the check cannot judge is whether a control meets
its requirement: an entry can still claim more than its evidence shows. That is the assessor's to
judge, and the reason the map is not an assessment.

Two more tests in the same file hold what the map counts on:
- **The linter keeps refusing** `eval`, code built from strings, raw HTML in JSX, `javascript:`
  addresses in JSX and comparisons that are not strict, but against null, as the lint step applies
  its configuration (1.2.2, 1.3.2, 3.2.2, 15.3.5).
- **No address carries a secret.** No path or query parameter in the API contract is named as a
  token, key, secret or password (14.2.1).

And the reflection test (`routes/valo-reflection.integration.test.ts`) now also requires of every
answer HSTS for a year, a same-origin referrer policy and, for text, its character set; sends each
query value twice and keys that would reach every object's prototype, and finds the prototype
unchanged; and sends every read in the contract, as each kind of caller, and finds no table changed
but the counts reads keep (3.4.1, 3.4.5, 4.1.1, 15.3.6, 15.3.7, 3.5.3).

[Small hardening](small-hardening.md) (slice 3a) added:
- **On the API:** a policy of `default-src 'none'` and `frame-ancestors 'none'` on every answer of
  its own, which the reflection test now requires too, while the identity provider's answers, passed
  through its proxy, keep the provider's policy; and TRACE and three folders answered with a JSON 404
  that repeats nothing sent (3.4.3, 13.4.3, 13.4.4).
- **On the web server:** the compiled frontend's check reads `nosniff`, the referrer policy and the
  content type of every page, a script, an image and a text file; asks for three folders of the
  build's files and finds none listed; and sends TRACE to a page and a file, which are refused and
  repeat nothing (3.4.4, 3.4.5, 4.1.1, 13.4.3, 13.4.4). A page answers TRACE with the server's error
  page, a 500, since the runtime of Next's middleware does not take the method.
- **In the code:** strict equality in the linter (15.3.5), and a repository rule, `no-shell`, that
  refuses `exec` and `execSync` from `child_process` and a `shell` option (1.2.5).

Slice 3b added:
- **The staff upload's limits**, in a note of their own ([staff upload limits](../valo/staff-upload-limits.md)),
  and tests that give the upload a file over each limit, a file whose content is not its kind, a Word
  package over its limits, and a Word file that declares an entity (5.1.1, 5.2.1, 5.2.2, 5.2.3, 1.5.1).
- **Storage probes that refuse redirects:** every anonymous probe of private storage goes through
  one function, which takes a redirect as its answer, as the storage probe already did (15.3.2). The
  official sources' downloads keep following at most three redirects, each to https on the source's
  own host and checked first, as their tests show.
- **A token made for another site:** through the API's own identity middleware, with a synthetic key
  and no call to the provider, a session token made for another site, or for none, signs no one in
  (9.2.3).

Slice 4 added:
- **Time frames for advisories**, in a note of their own
  ([dependency advisories](../valo/dependency-advisories.md)), held on every merge.
  - A reviewed critical or high exception names its owner and is reviewed again within 30 days.
  - A moderate advisory must be recorded with its owner and fixed within 30 days, and a low one within
    90.
  - A record past its date blocks the merge (15.1.1 and 15.2.1, still partly met: no time frame is set
    for routine updates).
- **A software bill of materials** from the lockfile on each merge, kept with the run; a package from
  anywhere but the registry, or without a checksum, stops it (15.1.2).
- **The image check** lists every file in both images and finds no source control metadata (13.4.1).
- **A weekly run** of the scans, which starts once the workflow reaches `main`.

Slice 5 made each request limit a setting of its own, today's ceiling by default, with a note of every
limit ([request limits](../valo/request-limits.md)). A value outside 1 to 10,000 stops the API and the
worker at start (2.1.3).

Slice 6 closed the remaining code- and documentation-fixable ASVS gaps:
- **Cryptography inventory and checks** ([cryptography-inventory.md](../valo/cryptography-inventory.md) and
  `scripts/src/valo/cryptography-controls.test.ts`): documents every key, signing/HMAC algorithm, integrity
  hash, random generator, password verifier, TLS policy and versioned algorithm migration plan; checks
  that only Node `crypto` / PostgreSQL with SHA-256 or SHA-512 are used (with the documented non-security
  SQL `md5` fingerprint exception), enforces minimum key lengths and refuses default/reused database login
  passwords in `assertLoginPassword`, and confirms zero TLS verification bypasses (11.1.2, 11.2.1, 11.2.2,
  11.2.3, 11.4.1, 11.4.3, 12.3.2, 13.2.3).
- **Data protection levels** (`lib/valo-core/src/processing-inventory.ts#DATA_PROTECTION_LEVELS`): assigns
  `public`, `internal`, `confidential` or `restricted` to every processing activity and non-personal table
  with explicit encryption, integrity, retention, logging and access requirements (14.1.1, 14.1.2, 14.2.4).
- **Processor review and CSP alignment** ([processor-review.md](../valo/processor-review.md)): documents
  Clerk's browser SDK telemetry (`clerk-telemetry.com`, `*.clerk-telemetry.com`) and bot-protection
  (`*.protect.clerk.com`) hosts and verifies in CI that every external CSP host is listed (13.1.1, 14.2.3).
- **Input/output, link, download, redirect, schema and logging checks**: double-encoding test (1.1.1),
  `safeExternalHref` scheme guard on every external anchor drawn from saved/API data (1.2.2), reviewed
  runtime `RegExp` allowlist (1.2.9), API `frame-ancestors 'none'` recorded as met (3.4.6), Paystack
  off-host/scheme/userinfo redirect rejection test (3.7.2), `safeAttachmentDisposition` filename guard on
  every download route (5.4.2), signed-in `SiteShell` Sign out check (7.4.4), browser storage allowlist
  check (14.3.3), Zod response schema parsing across all 2xx JSON routes (15.3.1), UTC epoch timestamps and
  JSON line-break escaping in pino logs (16.2.2, 16.4.1), and
  [security-controls-reference.md](../valo/security-controls-reference.md) covering cross-field rules,
  entry-point authentication strength and field-level authorization (2.1.2, 6.1.3, 6.3.4, 8.1.2).

Slice 7 closed three more code-verifiable ASVS gaps:
- **Static-file HSTS** (`artifacts/valo/next.config.mjs` and `content-security-policy.test.ts`): sends
  `Strict-Transport-Security: max-age=31536000` on the global `/:path*` header rule covering static files
  as well as pages, leaving only `includeSubDomains` pending the production domain (3.4.1).
- **Production route inventory** (`artifacts/api-server/src/platform/production-routes.test.ts`):
  inventories mounted routes to confirm no OpenAPI/Swagger/GraphQL/debug/metrics endpoints exist, proves
  `/api/development/*` returns `404` outside development, and verifies unlaunched production answers only
  `/api/healthz` (13.4.5).
- **Session-end browser data clearing** (`POST /api/session/clear` in `valo-session-verification.ts` +
  `valo.ts`, called by `clearBrowserSessionData` in `session-clear.ts` before `signOut` in `SiteShell` and
  `IdentityBridge`): clears `sessionStorage` and emits `Clear-Site-Data: "cache", "storage"` behind
  same-origin CSRF protection (14.3.1).

## What the map finds

| Status | Requirements |
| --- | --- |
| met | 105 |
| partly met | 20 |
| untested | 0 |
| not met | 1 |
| not applicable | 63 |
| identity provider | 54 |
| host | 10 |

- **Not met**: logs sent to a system apart from the machine that wrote them (v5.0.0-16.4.3), which waits
  for an owner-chosen off-host log sink. How each key is kept, rotated and revoked is a runbook
  (v5.0.0-11.1.1, partly met: no schedule sets when each is rotated).
- **Not applicable** are mostly whole chapters Valo has nothing of: OAuth and OpenID (Valo is neither
  a server nor a client of its own; sign-in is the provider's), WebRTC, GraphQL and WebSockets; and
  LDAP, XPath, LaTeX, JNDI, memcache, SAML and encryption in Valo's own code.
- **The identity provider's**: passwords, second factors, recovery, session lifetimes and the
  sign-in cookies. Valo's own part around them is mapped where it has one: it confirms each session
  with the provider, live on sensitive routes and at least once a minute elsewhere, and staff routes
  require both factors, verified recently.
- **The host's**: TLS, certificates, redirects at the edge, request boundaries at the load balancer,
  a network allowlist and the database's transport.

What is left falls to the plan's later rows and to the launch:
- **Small hardening** (Phase 7): HSTS `includeSubDomains` once the production domain is known; and
  a time frame for routine updates outside advisories, which is the owner's.
- **Alerts that reach a person** (Phase 7): logs to a system of their own, which waits for the owner.
  Each request's log line now names its route (16.2.1), refused input is counted as a security event
  (16.3.3), and the log inventory lists what is logged, where it goes, for whom and for how long, with a
  test that keeps it to the code (16.1.1, 16.2.3).
- **The launch review**: the identity provider's settings and the host's, for the 64 entries that are
  theirs.

## What does not change

No application code changes, and no migration. The register and its check are records and a test.

## Settled while building it

- **Level 2, not Level 1.** The plan row did not name a level; the specification proposes Level 2,
  so the map takes Levels 1 and 2.
- **Untested is a status of its own.** A control in the code that no test shows is neither met nor
  missing; calling it met would claim what no check shows, and calling it not met would hide that it
  is built.
- **The identity provider's and the host's are their own statuses**, not "met": Valo has not verified
  either's settings, and the reason says what the launch review must read.
- **Evidence is only what CI runs on every merge**: cited tests and workflow steps. A probe run by
  hand, a document or a review is not evidence here.
- **A test that passes shows the control behaves as the test asks**, not that it meets the
  requirement. Where a test covers part, the entry is partly met and says which part.
- **The reflection test's own reads count for a visitor of their own**, named in `X-Forwarded-For` as
  the web server's page renders do, so the tests before it in the database job cannot use up its read
  limit, nor it theirs.

## The owner's points

1. **The independent assessor.** The map is for them; nothing here is their assessment, and the
   register names them as SEC-001 to SEC-008's owner.
2. **A second factor for customers** (v5.0.0-6.3.3). Staff must use both factors; customers sign in
   with one. Level 2 asks for more than one for everyone. Requiring it is the owner's decision.
3. **The minute after a session ends** (v5.0.0-7.4.1, v5.0.0-7.4.2). Sensitive routes refuse an ended
   session or a disabled account at once; everyday routes do within a minute, when Valo next asks the
   provider (decision 0003). Asking on every request would cost a provider call each time.
4. **The staff area's own hostname** (v5.0.0-3.5.4). The staff area is part of the one application, on
   its origin. If the assessor counts it as an application of its own, it needs a hostname of its own.
5. **The launch review** reads the identity provider's settings and the host's for the 64 entries
   that are theirs, and records what it finds.
