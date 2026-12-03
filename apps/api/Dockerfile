# ==============================================================================
# Meditory API — Multi-Stage Production Dockerfile (Cloud Run / Container Host)
# Build from monorepo root: docker build -f apps/api/Dockerfile -t meditory-api .
# ==============================================================================

FROM node:20-alpine AS builder
WORKDIR /app

RUN npm install -g pnpm@9

# Install workspace dependencies needed to bundle the API server
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/api/package.json ./apps/api/package.json

RUN pnpm install --frozen-lockfile --filter api...

# Copy shared contracts & API source, then bundle into a single standalone JS artifact
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN pnpm --filter api exec tsc --noEmit && \
    pnpm --filter api exec esbuild src/local-server.ts \
      --bundle \
      --platform=node \
      --target=node20 \
      --format=cjs \
      --outfile=dist/local-server.js

# ------------------------------------------------------------------------------
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 meditory

COPY --from=builder --chown=meditory:nodejs /app/apps/api/dist/local-server.js ./local-server.js

USER meditory

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c "wget -qO- http://127.0.0.1:${PORT:-3001}/health || exit 1"

CMD ["node", "local-server.js"]
