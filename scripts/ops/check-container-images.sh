#!/usr/bin/env bash
# Builds the API and web images from the Dockerfile and proves that each one starts
# safely and holds no source control metadata. The containers get no configuration and
# no secrets. The API image runs with no network access; the web container is reachable
# only on the loopback port this check publishes.
#
#   scripts/ops/check-container-images.sh
#
# VALO_IMAGE_TAG picks the image tag (default: check). VALO_SKIP_IMAGE_BUILD=1 checks
# images that were already built with that tag.
set -euo pipefail
cd "$(dirname "$0")/../.."

tag="${VALO_IMAGE_TAG:-check}"
api="valo-api:$tag"
web="valo-web:$tag"
web_port="${VALO_IMAGE_CHECK_PORT:-3000}"

if [ "${VALO_SKIP_IMAGE_BUILD:-}" != "1" ]; then
  revision=$(git rev-parse HEAD)
  docker build --target api --build-arg VALO_RELEASE_SHA="$revision" -t "$api" .
  docker build --target web --build-arg VALO_RELEASE_SHA="$revision" -t "$web" .
  echo "Both images carry the commit they were built from."
  for image in "$api" "$web"; do
    label=$(docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")
    if [ "$label" != "$revision" ]; then
      echo "$image is labelled '$label', expected $revision" >&2
      exit 1
    fi
  done
fi

echo "Both images run as a non-root user."
for image in "$api" "$web"; do
  if [ "$(docker run --rm --network none "$image" id -u)" = "0" ]; then
    echo "$image runs as root" >&2
    exit 1
  fi
done

echo "Neither image holds source control metadata (.git, .svn or .hg) anywhere in its files."
listing=$(mktemp)
for image in "$api" "$web"; do
  scratch=$(docker create "$image")
  docker export "$scratch" | tar -t >"$listing"
  docker rm "$scratch" >/dev/null
  # The listing must be the image's: the check cannot pass by reading nothing.
  if ! grep -qx 'etc/passwd' "$listing"; then
    echo "Could not list the files of $image" >&2
    exit 1
  fi
  if grep -E -m 5 '(^|/)\.(git|svn|hg)(/|$)' "$listing" >&2; then
    echo "$image holds source control metadata" >&2
    exit 1
  fi
done
rm -f "$listing"

# The API draws its PDFs in Node with PDFKit and the DejaVu fonts (lib/pdf-ast-renderer.ts), which the
# bundle leaves outside it, so the image must hold both, as the API's own folder resolves them.
echo "The API image draws a PDF as the API does, with PDFKit and the DejaVu fonts."
docker run --rm --network none "$api" node --input-type=module -e '
  import { createRequire } from "node:module";
  import { readFileSync } from "node:fs";
  const { default: PDFDocument } = await import("pdfkit");
  const require = createRequire(`${process.cwd()}/`);
  const doc = new PDFDocument({ size: "A4" });
  const chunks = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const ended = new Promise((resolve) => doc.on("end", resolve));
  for (const name of ["DejaVuSans", "DejaVuSans-Bold", "DejaVuSerif", "DejaVuSerif-Bold"])
    doc.registerFont(name, readFileSync(require.resolve(`dejavu-fonts-ttf/ttf/${name}.ttf`)));
  doc.font("DejaVuSans").text("Synthetic container check. Naira ₦ and accents é.");
  doc.end();
  await ended;
  const pdf = Buffer.concat(chunks);
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("PDFKit did not produce a PDF");
  console.log(`Drew a ${pdf.length}-byte PDF.`);
'

echo "The API image's own Chromium, which reads official sources' pages, starts and prints a page with its libraries and fonts."
docker run --rm --network none "$api" node --input-type=module -e '
  import { chromium } from "playwright";
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.setContent("<h1>Synthetic container check</h1><p>Naira ₦ and accents é.</p>");
  const pdf = await page.pdf({ format: "A4" });
  await browser.close();
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("Chromium did not produce a PDF");
  console.log(`Rendered a ${pdf.length}-byte PDF.`);
'

echo "Without configuration the API and the worker refuse to start."
for entry in dist/index.mjs dist/export-worker.mjs; do
  if output=$(docker run --rm --network none "$api" node "$entry" 2>&1); then
    echo "$entry started without configuration" >&2
    exit 1
  fi
  if ! grep -q "DATABASE_URL must be set" <<<"$output"; then
    echo "$entry failed for an unexpected reason:" >&2
    echo "$output" | tail -20 >&2
    exit 1
  fi
done

echo "The API image holds the release's migrations, the repository's own, and its migration command refuses to start without configuration."
image_migrations=$(docker run --rm --network none "$api" sh -c 'cd /repo/lib/db/drizzle && sha256sum meta/_journal.json *.sql' | LC_ALL=C sort -k2)
repo_migrations=$(cd lib/db/drizzle && sha256sum meta/_journal.json *.sql | LC_ALL=C sort -k2)
if [ "$(wc -l <<<"$repo_migrations")" -lt 100 ] || [ "$image_migrations" != "$repo_migrations" ]; then
  echo "The API image's migrations are not the repository's:" >&2
  diff <(echo "$repo_migrations") <(echo "$image_migrations") | head -20 >&2
  exit 1
fi
echo "The API image holds the repository's documents, which its readers check each released version against."
image_documents=$(docker run --rm --network none "$api" sh -c 'cd /repo/docs && find . -type f -exec sha256sum {} +' | LC_ALL=C sort -k2)
repo_documents=$(cd docs && find . -type f -exec sha256sum {} + | LC_ALL=C sort -k2)
if [ "$(wc -l <<<"$repo_documents")" -lt 100 ] || [ "$image_documents" != "$repo_documents" ]; then
  echo "The API image's documents are not the repository's:" >&2
  diff <(echo "$repo_documents") <(echo "$image_documents") | head -20 >&2
  exit 1
fi
if output=$(docker run --rm --network none "$api" node dist/database-migrate.mjs 2>&1); then
  echo "dist/database-migrate.mjs started without configuration" >&2
  exit 1
fi
if ! grep -q "VALO_MIGRATION_DATABASE_URL must be set" <<<"$output"; then
  echo "dist/database-migrate.mjs failed for an unexpected reason:" >&2
  echo "$output" | tail -20 >&2
  exit 1
fi

echo "The web image serves the home page with its security headers."
container=$(docker run -d -p "127.0.0.1:$web_port:3000" "$web")
trap 'docker rm -f "$container" >/dev/null' EXIT
for _ in $(seq 1 60); do
  if curl -fsS --noproxy '*' -o /dev/null "http://127.0.0.1:$web_port/" 2>/dev/null; then break; fi
  sleep 1
done
headers=$(curl -fsS --noproxy '*' -D - -o /dev/null "http://127.0.0.1:$web_port/")
for header in "content-security-policy:" "strict-transport-security: max-age=" "x-robots-tag: noindex"; do
  if ! grep -qi "^$header" <<<"$headers"; then
    echo "Missing response header: $header" >&2
    exit 1
  fi
done

echo "Container images checked."
