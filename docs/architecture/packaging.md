# Packaging (OPS-002, OPS-005)

The finishing plan's row: "The supervisor does not start the web app, and the API image lacks the
migrations and the operations scripts. Add them, a test that the images start, and a base image pinned by
digest." This note says what is built of it, slice by slice, and how each slice is tested. Nothing in it
deploys anything: building an image is not running it anywhere but CI.

## What there is

- **Two images from one Dockerfile.** `api` runs the API by default and holds the worker and the operator
  commands; `web` runs the Next.js app. Both are built from the same frozen install, run as a user that is
  not root, and take their configuration only from the environment.
- **A check in CI** (`scripts/ops/check-container-images.sh`, the container images job) builds both, and
  proves that each carries the commit it was built from, runs as a user that is not root and holds no
  source control metadata; that the API image renders a PDF with its own Chromium; that the API and the
  worker refuse to start without configuration; and that the web image serves the home page with its
  security headers.
- **The host supervisor** (`scripts/ops/runtime_host.py`, `valo-runtime.service`) starts the web app, the
  API and the worker on one host from a pinned release, and restarts each within its limits (slice 2).

## Slice 1: the base image pinned by its digest (built)

- Each of the Dockerfile's three stages that does not start from an earlier stage starts from
  `node:24-bookworm-slim` pinned by its digest, the same digest for all three. The digest is the tag's
  index on 28 November 2026, which covers every platform the tag publishes. The tag stays beside it to say
  which line the image follows.
- Dependabot proposes the tag's newer digest weekly (`.github/dependabot.yml`), after the same seven-day
  cooldown as the npm and GitHub Actions updates. A proposal is a pull request like any other: CI builds
  and checks both images from it before it can be merged.
- `scripts/src/valo/container-base-images.test.ts`, in the foundation job's scripts tests, refuses a base
  that is not pinned by its digest, and stages that start from different bases, and checks that
  Dependabot's Docker updates are configured with the cooldown.

## Slice 2: the web app under the host supervisor (built)

- **Its process.** The supervisor starts the built web app first, as `next start` of `artifacts/valo`, then
  the API and the worker supervisor, and stops them in the same order: the web app stops asking the API
  for pages before the API closes. It gets the same restart limits as the others, three in ten minutes,
  its own log in the state directory and a record in the supervisor's process journal, which now holds
  one for each of the three. It stops within 15 seconds, the API and the worker supervisor within 90
  each, and the reference unit allows 230 seconds for the three (`TimeoutStopSec`), which a test keeps
  above their sum.
- **Its address.** It listens on this machine's loopback address only, at `VALO_WEB_PORT`, so nothing
  reaches it but the ingress on the same host, which routes `/api` to the API and every other path to
  the web app and is not part of this slice. The supervisor refuses to start when `PORT` or
  `VALO_WEB_PORT` is missing or not a whole number from 1 to 65,535, or when they are the same.
- **Its configuration.** It starts with the few settings its server reads (`web_environment`): the path,
  home, language and time zone, the mode, the base path, the trusted origin and the identity service's
  public key and proxy, if set, with Next.js's telemetry off. Its page renders reach the API at the
  loopback address of `PORT`, which the supervisor sets as `VALO_API_INTERNAL_ORIGIN` whatever the
  host's environment says. No database connection, key, password or backup credential reaches it. The
  exec guard runs in Python, which adds a UTF-8 locale of its own (`LC_CTYPE`) when the environment
  sets none, as it does for the API and the worker.
- **Its release check.** The supervisor refuses a release without the web app's build, or whose build is
  a link. In production the release manifest (`scripts/ops/release_manifest.py`) pins the build as one
  digest of every file in it, apart from Next.js's build cache, so a changed, added, removed or linked
  file fails startup as a server file does. Serving pages writes nothing into the build, which the test
  below checks.

## Slice 3: the migrations and the operations commands in the API image (to build)

The migrations and the commands that apply and check them, and the operations commands a release needs,
in the API image, so that a release is migrated and operated from the image it runs. Applying migrations
with a login of their own belongs to the staging and launch profiles' row.

## Tests

- `scripts/src/valo/container-base-images.test.ts` (slice 1): each stage starts from an earlier stage or
  from the one base image, pinned by its digest; and Dependabot proposes the base image's newer digest
  weekly, after the same cooldown as the other updates.
- `scripts/ops/test_runtime_host.py` (slice 2, in the foundation job's recovery step): the web app's
  configuration, and the ports' checks; the three commands, the web app's first, from the built
  release, and the refusals without the web app's build, its runner or a server file; a release without
  the web app's build or its port starts nothing; the journal of three; real children started and
  stopped in order, the web app first; a web app that ignores the stop ended after its own grace; and
  the unit's stop timeout above the three graces.
- `scripts/ops/test_release_manifest.py` (slice 2): the web app's build is pinned apart from its cache,
  and a changed, added, removed, renamed or linked file of it fails the check.
- `scripts/ops/supervised_web.test.mjs` (slice 2, after the foundation job builds the web app): the
  supervisor's own functions start the real build, which serves the home page with its security headers
  on the loopback address alone, asks a stand-in API at the loopback address it was given, runs with
  none of the host's secrets in its environment, and stops within its grace, leaving the journal
  empty and every file of the build as it was.
- The container images job builds both images from the pinned base and runs the checks above.
