# ---- Build stage ---------------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- Runtime stage -------------------------------------------------------------
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3847 \
    DB_PATH=/app/data/signal-radar.db \
    ENABLE_CRON=true \
    NODE_OPTIONS=--no-warnings=ExperimentalWarning

WORKDIR /app

# Writable data/exports dirs owned by the unprivileged built-in "node" user (must exist before VOLUME
# so freshly created named volumes inherit the ownership)
RUN mkdir -p /app/data /app/exports && chown -R node:node /app/data /app/exports

COPY --from=build --chown=node:node /app/package*.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist

USER node

VOLUME ["/app/data", "/app/exports"]
EXPOSE 3847

# /api/health stays reachable without credentials even when DASHBOARD_PASSWORD is set
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3847) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# exec-form CMD so node is PID 1 and receives SIGTERM directly (graceful shutdown closes SQLite)
CMD ["node", "dist/server/index.js"]
