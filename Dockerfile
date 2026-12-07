FROM node:22-alpine

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV PORT=3847
ENV DB_PATH=/app/data/signal-radar.db
ENV ENABLE_CRON=true
ENV NODE_OPTIONS=--no-warnings=ExperimentalWarning

VOLUME ["/app/data", "/app/exports"]
EXPOSE 3847

CMD ["node", "dist/server/index.js"]
