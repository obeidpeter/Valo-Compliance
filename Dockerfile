# syntax=docker/dockerfile:1
# One image per process type, built from the same frozen install. Configuration comes
# only from environment variables (see .env.example); no secret is baked into an image.
#
#   docker build --target api --build-arg VALO_RELEASE_SHA=<commit> -t valo-api:<commit> .
#   docker build --target web --build-arg VALO_RELEASE_SHA=<commit> \
#     --build-arg CLERK_PUBLISHABLE_KEY=pk_test_... -t valo-web:<commit> .
#
# The API image runs the API by default and also holds the worker and operator
# commands. Run the supervised worker with
#   docker run ... valo-api:<commit> node --enable-source-maps dist/export-supervisor.mjs
# and apply the release's migrations, or check them, with
#   docker run -e VALO_MIGRATION_DATABASE_URL=... valo-api:<commit> node dist/database-migrate.mjs [--check]
# See docs/valo/release-and-rollback.md before using an image anywhere but CI.
#
# Dependencies are only ever installed from the frozen lockfile, so the supply-chain
# rules in pnpm-workspace.yaml apply unchanged. `pnpm deploy` is not used because it
# resolves versions again instead of using the lockfile.
#
# The base image is pinned by its digest, so every build starts from the same bytes; the
# tag beside it says which line it follows. Dependabot proposes a newer digest weekly
# (.github/dependabot.yml), and scripts/src/valo/container-base-images.test.ts refuses a
# base that is not pinned, or stages that start from different bases.

FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS build
WORKDIR /repo
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.26.1 --activate
# Copy dependency manifests first so frozen installs stay cached across application code edits.
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY artifacts/api-server/package.json ./artifacts/api-server/
COPY artifacts/valo/package.json ./artifacts/valo/
COPY lib/api-client-react/package.json ./lib/api-client-react/
COPY lib/api-spec/package.json ./lib/api-spec/
COPY lib/api-zod/package.json ./lib/api-zod/
COPY lib/db/package.json ./lib/db/
COPY lib/integrations-openai-ai-server/package.json ./lib/integrations-openai-ai-server/
COPY lib/valo-core/package.json ./lib/valo-core/
COPY lib/valo-records/package.json ./lib/valo-records/
COPY scripts/package.json ./scripts/
RUN pnpm install --frozen-lockfile
COPY . .

# The API bundle, then only the API's production dependencies, reinstalled offline
# from the store the full install filled.
FROM build AS api-build
RUN pnpm --filter @workspace/api-server run build \
 && find . -name node_modules -type d -prune -exec rm -rf {} + \
 && pnpm install --frozen-lockfile --offline --prod --filter @workspace/api-server

FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS api
ARG VALO_RELEASE_SHA=unknown
LABEL org.opencontainers.image.revision="$VALO_RELEASE_SHA"
ENV NODE_ENV=production \
    PORT=8080 \
    PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
    CHROMIUM_EXECUTABLE_PATH=/usr/local/bin/valo-chromium \
    VALO_OPERATIONS_DIR=/var/lib/valo-operations
WORKDIR /repo/artifacts/api-server
COPY --from=api-build /repo/node_modules /repo/node_modules
COPY --from=api-build /repo/artifacts/api-server/package.json ./
COPY --from=api-build /repo/artifacts/api-server/node_modules ./node_modules
# Chromium and its system libraries, matching the locked Playwright, for reading an official source's page,
# and Poppler for reading PDFs; the API draws its own PDFs in Node and needs neither. Installed before
# copying compiled app bundles/migrations/docs so application code edits reuse this cached image layer.
RUN node node_modules/playwright/cli.js install --with-deps chromium \
 && apt-get update && apt-get install -y --no-install-recommends poppler-utils \
 && ln -s "$(node -e "process.stdout.write(require('playwright').chromium.executablePath())")" "$CHROMIUM_EXECUTABLE_PATH" \
 && mkdir -p /var/lib/valo-operations && chown node:node /var/lib/valo-operations \
 && rm -rf /var/lib/apt/lists/*
COPY --from=api-build /repo/artifacts/api-server/dist ./dist
# The release's migrations, which dist/database-migrate.mjs applies and checks: the SQL and the journal,
# not the schema snapshots, which only drizzle-kit reads.
COPY --from=api-build /repo/lib/db/drizzle/*.sql /repo/lib/db/drizzle/
COPY --from=api-build /repo/lib/db/drizzle/meta/_journal.json /repo/lib/db/drizzle/meta/_journal.json
# The repository's documents, which the API reads at run time from the folder above its own: the
# publication policies and the files beside them, against which the catalogue and the library check each
# released version (docs/architecture/launch-profiles.md, slice 2c). Development reads the same files.
COPY --from=api-build /repo/docs /repo/docs
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/index.mjs"]

FROM build AS web-build
# Public build-time values only; never pass any secret key here.
ARG CLERK_PUBLISHABLE_KEY=""
ARG CLERK_PROXY_URL=""
ARG BASE_PATH="/"
ARG VALO_ENVIRONMENT=""
ARG VALO_WORKER_TOPOLOGY=""
RUN CLERK_PUBLISHABLE_KEY="$CLERK_PUBLISHABLE_KEY" \
    CLERK_PROXY_URL="$CLERK_PROXY_URL" \
    BASE_PATH="$BASE_PATH" \
    VALO_ENVIRONMENT="$VALO_ENVIRONMENT" \
    VALO_WORKER_TOPOLOGY="$VALO_WORKER_TOPOLOGY" \
    pnpm --filter @workspace/valo run build \
 && rm -rf artifacts/valo/.next/cache \
 && find . -name node_modules -type d -prune -exec rm -rf {} + \
 && pnpm install --frozen-lockfile --offline --prod --filter @workspace/valo

# Only the compiled web app, workspace libs, and production dependencies enter the runtime image.
FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS web
ARG VALO_RELEASE_SHA=unknown
LABEL org.opencontainers.image.revision="$VALO_RELEASE_SHA"
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
WORKDIR /repo/artifacts/valo
COPY --from=web-build /repo/node_modules /repo/node_modules
COPY --from=web-build /repo/lib /repo/lib
COPY --from=web-build /repo/artifacts/valo/package.json ./
COPY --from=web-build /repo/artifacts/valo/next.config.mjs ./
COPY --from=web-build /repo/artifacts/valo/node_modules ./node_modules
COPY --from=web-build /repo/artifacts/valo/public ./public
COPY --from=web-build /repo/artifacts/valo/.next ./.next
RUN chown -R node:node /repo/artifacts/valo/.next
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["sh", "-c", "exec node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port \"${PORT}\""]
