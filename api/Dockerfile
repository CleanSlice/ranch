# Build context = monorepo root (bun workspace).
# In CI: docker build -f api/Dockerfile .

FROM oven/bun:1.4.4 AS builder
WORKDIR /build

# Workspace install — drives api/ deps via the root bun.lock.
COPY package.json bun.lock ./
COPY api/package.json ./api/
COPY app/package.json ./app/
COPY admin/package.json ./admin/
RUN bun install --frozen-lockfile --ignore-scripts

# Build api/
COPY api/ ./api/
WORKDIR /build/api
RUN bunx prisma-import --force \
 && bunx prisma generate --schema=./prisma/schema.prisma \
 && bun run build

# Runtime source + its own deps. Paddock CLI dynamic-imports
# <repo>/runtime/src/runtime.ts at eval time, so we ship the source
# (TypeScript — bun runs it natively) plus its node_modules.
# --ignore-scripts skips heavy postinstalls (playwright browser download).
WORKDIR /build
COPY runtime ./runtime
RUN cd runtime && bun install --frozen-lockfile --ignore-scripts

# Pinned, not oven/bun:1-slim: Bun 1.4.3 and earlier carry the vulnerable Brotli
# decoder (CVE-2026-111497), and a floating tag lets a rebuild land back on one.
FROM oven/bun:1.4.4-slim
WORKDIR /usr/src/app
COPY --from=builder /build/api/dist ./dist
# Workspace deps are hoisted to /build/node_modules; api/node_modules
# only carries symlinks. Copy the hoisted store so node resolution
# from /usr/src/app/dist works.
COPY --from=builder /build/node_modules ./node_modules
# Passwords are hashed by a native module, and sign-in imports it when the API
# starts: a build of it that does not load on this image would stop every pod.
# One hash and one check here, so that fails the build and nothing is deployed.
RUN bun -e "const a=require('@node-rs/argon2');const h=a.hashSync('probe');if(h.slice(1,9)!=='argon2id'||!a.verifySync(h,'probe')||a.verifySync(h,'other'))throw new Error('argon2 does not work on this image')"
COPY --from=builder /build/api/prisma ./prisma
COPY --from=builder /build/api/package.json ./
# Runtime sits at /usr/src/app/runtime — picked up by BunCliPaddockRunner
# via PADDOCK_RUNTIME_ROOT (set in k8s) or auto-detection (`process.cwd() + '/runtime'`).
COPY --from=builder /build/runtime ./runtime
# Rancher template source (.agent/ + .paddock/) seeds the Rancher template
# files (SOUL.md, MEMORY.md, …) and paddock scenarios into the DB on first
# /rancher/template POST. RANCHER_TEMPLATE_DIR / RANCHER_PADDOCK_DIR in
# k8s point at this location.
COPY rancher ./rancher
# An image is a released build whatever it was built with: an empty build
# argument must not leave the variable empty, or the API would take itself
# for a run from source and start on the development signing secret.
ARG RANCH_VERSION=dev
ENV RANCH_VERSION=${RANCH_VERSION:-dev}
ENV PORT=3333
EXPOSE 3333
CMD ["bun", "run", "start:prod"]
