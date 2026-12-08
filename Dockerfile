# syntax=docker/dockerfile:1
# Stages: deps (production packages) → dev-deps (+ sequelize-cli) → migrate (migrations/seed job) → runtime (the API, default).
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package*.json ./
# npm install (not ci): package-lock.json is not committed; when present it is still honoured.
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

FROM deps AS dev-deps
RUN npm install --no-audit --no-fund

# One-off job: docker compose run --rm migrate. sequelize-cli is a dev dependency, so it stays out of the API image.
FROM ${NODE_IMAGE} AS migrate
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dev-deps /app/node_modules ./node_modules
COPY package.json .sequelizerc ./
COPY src ./src
COPY migrations ./migrations
COPY seeders ./seeders
USER node
CMD ["node_modules/.bin/sequelize-cli", "db:migrate"]

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
# Uploads live on a volume mounted here; the non-root user must own it.
RUN mkdir -p uploads && chown node:node uploads
USER node
EXPOSE 3000
# Liveness only; send traffic on /api/v1/ready.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# node is PID 1 and handles SIGTERM itself (graceful shutdown, section 10).
CMD ["node", "src/server.js"]
