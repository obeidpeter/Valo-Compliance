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
- **The host supervisor** (`scripts/ops/runtime_host.py`, `valo-runtime.service`) starts the API and the
  worker on one host from a pinned release, and restarts each within its limits. The web app is not among
  its processes.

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

## Slice 2: the web app under the host supervisor (to build)

The supervisor starts the built web app beside the API and the worker, with the same release check,
restart limits and stop, and its own configuration only.

## Slice 3: the migrations and the operations commands in the API image (to build)

The migrations and the commands that apply and check them, and the operations commands a release needs,
in the API image, so that a release is migrated and operated from the image it runs. Applying migrations
with a login of their own belongs to the staging and launch profiles' row.

## Tests

- `scripts/src/valo/container-base-images.test.ts` (slice 1): each stage starts from an earlier stage or
  from the one base image, pinned by its digest; and Dependabot proposes the base image's newer digest
  weekly, after the same cooldown as the other updates.
- The container images job builds both images from the pinned base and runs the checks above.
