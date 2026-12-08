# Build context = monorepo root (bun workspace + need access to api/ for swagger).
# In CI: docker build -f app/Dockerfile .

# Stage 1: build API just to generate swagger-spec.json
FROM oven/bun:1.4.4 AS api-swagger
WORKDIR /build
COPY package.json bun.lock ./
COPY api/package.json ./api/
COPY app/package.json ./app/
COPY admin/package.json ./admin/
RUN bun install --frozen-lockfile --ignore-scripts
COPY api/ ./api/
WORKDIR /build/api
RUN bunx prisma-import --force \
 && bunx prisma generate --schema=./prisma/schema.prisma \
 && bun run build \
 && bun run generate:swagger

# Stage 2: build Nuxt app, consuming the generated swagger from stage 1
FROM oven/bun:1.4.4 AS app-builder
WORKDIR /build
COPY package.json bun.lock ./
COPY api/package.json ./api/
COPY app/package.json ./app/
COPY admin/package.json ./admin/
RUN bun install --frozen-lockfile
COPY --from=api-swagger /build/api/swagger-spec.json ./api/swagger-spec.json
COPY app/ ./app/
WORKDIR /build/app
ARG API_URL
ARG RANCH_VERSION=dev
# The address the landing is published under; empty keeps the install out of
# search (docs/operations/seo.md). NUXT_PUBLIC_SITE_URL overrides it at run time.
ARG SITE_URL
# That site's Search Console ownership code, if it has one.
ARG GOOGLE_SITE_VERIFICATION
RUN API_URL=${API_URL} SITE_URL=${SITE_URL} GOOGLE_SITE_VERIFICATION=${GOOGLE_SITE_VERIFICATION} RANCH_VERSION=${RANCH_VERSION} bun run build

# Stage 3: runtime
# Pinned, not node:22-alpine: Node below 22.23.4 carries the vulnerable Brotli
# decoder (CVE-2026-111497), and a floating tag lets a rebuild land back on one.
FROM node:22.23.4-alpine
WORKDIR /usr/src/app
COPY --from=app-builder /build/app/.output ./.output
ARG RANCH_VERSION=dev
ENV RANCH_VERSION=${RANCH_VERSION}
ENV NITRO_PORT=3000
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
