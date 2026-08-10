# Base image with Bun
FROM oven/bun:1.3.11 AS base

# Install turbo CLI globally
FROM base AS turbo-cli
RUN bun add -g turbo@2.9.3

# Builder stage - prune API workspace
FROM turbo-cli AS builder
WORKDIR /app
COPY . .
RUN turbo prune @midday/api --docker

# Bun validates the complete workspace graph when a lockfile is frozen. Keep
# every workspace manifest, then install only the root and API dependency graph;
# Turbo's pruned lockfile is not stable for this repository's URL dependencies.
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

# Install dependencies
COPY --from=builder /tmp/install-manifests/ .
COPY bunfig.toml .
RUN bun install --frozen-lockfile \
    --filter 'midday' \
    --filter '@midday/api'

# Copy full source
COPY --from=builder /app/out/full/ .

# Build the mcp-apps package (produces self-contained HTML files)
RUN cd packages/mcp-apps && bun run build

# Runner stage - clean image
FROM oven/bun:1.3.11 AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Copy only what's needed at runtime
COPY --from=installer /app/node_modules ./node_modules
COPY --from=installer /app/apps/api ./apps/api
COPY --from=installer /app/packages ./packages
COPY --from=installer /app/package.json ./package.json

# Carry optional release metadata into the runtime container.
COPY --from=builder /tmp/git-sha.txt /tmp/git-sha.txt
COPY --from=builder /app/scripts/docker-entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

WORKDIR /app/apps/api

EXPOSE 8080

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["bun", "src/index.ts"]
