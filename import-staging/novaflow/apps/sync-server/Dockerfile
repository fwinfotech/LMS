# Multi-stage build for the NovaFlow sync-server (FR-021).
#
# Build context MUST be the repo root so `workspace:*` deps resolve:
#   docker build -f apps/sync-server/Dockerfile -t novaflow-sync-server .
#
# Stage 1 (builder): install the full workspace + build all packages with turbo.
# Stage 2 (runtime): a slim node:20 image carrying only the built server + production deps.

# ---- builder ----
FROM node:20-slim AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

WORKDIR /repo

# Copy the workspace manifests first for better layer caching.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages

# Install all workspace deps (dev included — needed to build) and build every package.
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build

# Prune to production deps for the runtime stage.
RUN pnpm --filter @novaflow/sync-server --prod deploy /app

# ---- runtime ----
FROM node:20-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

# `pnpm deploy` produced a self-contained app dir (node_modules + dist).
COPY --from=builder /app ./

EXPOSE 3000
CMD ["node", "dist/server.js"]
