# ==============================================================================
# Meditory District Admin Portal — Multi-Stage Production Dockerfile
# Build from monorepo root: docker build -f apps/admin/Dockerfile -t meditory-admin .
# ==============================================================================

FROM node:20-alpine AS builder
WORKDIR /app

RUN npm install -g pnpm@9

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/admin/package.json ./apps/admin/package.json

RUN pnpm install --frozen-lockfile --filter admin...

COPY packages/shared ./packages/shared
COPY apps/admin ./apps/admin

RUN pnpm --filter admin build

# ------------------------------------------------------------------------------
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3005

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 meditory

COPY --from=builder --chown=meditory:nodejs /app/apps/admin/dist ./dist

USER meditory

EXPOSE 3005

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c "wget -qO- http://127.0.0.1:${PORT:-3005}/health || exit 1"

CMD ["node", "dist/server.js"]
