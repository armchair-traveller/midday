# Base image with Bun
FROM oven/bun:1.3.11 AS base

# Install turbo CLI globally
FROM base AS turbo-cli
RUN bun add -g turbo@2.9.3

# Builder stage - prune worker workspace
FROM turbo-cli AS builder
WORKDIR /app
COPY . .
RUN turbo prune @midday/worker --docker --out-dir=out/worker

# Bun validates the complete workspace graph when a lockfile is frozen. Keep
# every workspace manifest, then install only the root and worker dependency
# graph; Turbo's pruned lockfile is not stable for this repository's URL deps.
RUN mkdir -p /tmp/install-manifests && \
    cp package.json bun.lock /tmp/install-manifests/ && \
    find apps packages -mindepth 2 -maxdepth 2 -name package.json \
      -exec cp --parents '{}' /tmp/install-manifests/ ';'

# Optional, non-secret release metadata. The build no longer depends on a
# pre-created .git-commit-sha file in the source context.
ARG GIT_COMMIT_SHA=""
RUN printf '%s\n' "$GIT_COMMIT_SHA" > /tmp/git-sha.txt

# Installer stage - install deps and build
FROM base AS installer
WORKDIR /app

# Install build dependencies for native modules
RUN apt-get update && apt-get install -y \
    python3 \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Copy the complete workspace manifest graph for frozen-lockfile validation.
COPY --from=builder /tmp/install-manifests/ .
COPY bunfig.toml .

# Install dependencies (before copying full source to maximize cache hits)
RUN bun install --frozen-lockfile \
    --filter 'midday' \
    --filter '@midday/worker'

# Copy full source from worker pruned workspace
COPY --from=builder /app/out/worker/full/ .

# Build workbench
RUN cd packages/workbench && bun run build

# Runner stage - clean image
FROM oven/bun:1.3.11 AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Copy workspace from installer
COPY --from=installer /app/node_modules ./node_modules
COPY --from=installer /app/apps/worker ./apps/worker
COPY --from=installer /app/packages ./packages
COPY --from=installer /app/package.json ./package.json

# Carry optional release metadata into the runtime container.
COPY --from=builder /tmp/git-sha.txt /tmp/git-sha.txt
COPY --from=builder /app/scripts/docker-entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

WORKDIR /app/apps/worker

EXPOSE 8080

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["bun", "src/index.ts"]
