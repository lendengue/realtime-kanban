# syntax=docker/dockerfile:1
# One image per app, built from the whole workspace: `docker build --target api|collab|web .`

ARG NODE_IMAGE=node:22.23.5-bookworm-slim

FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# The web app talks to the API and the collab server on its own origin by default (see
# docker/Caddyfile); a separate deployment passes absolute URLs.
ARG VITE_API_URL=""
ARG VITE_COLLAB_URL=/collab
RUN pnpm build

# Self-contained production folders: compiled code plus production dependencies only.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @realtime-kanban/api deploy --prod /out/api && \
    pnpm --filter @realtime-kanban/collab deploy --prod /out/collab

FROM ${NODE_IMAGE} AS node-runtime
ENV NODE_ENV=production
WORKDIR /app
USER node

FROM node-runtime AS api
COPY --from=build --chown=node:node /out/api ./
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Migrations: `node node_modules/@realtime-kanban/db/dist/migrate-cli.js`.
# Demo data: `node dist/scripts/seed.js`.
CMD ["node", "dist/server.js"]

FROM node-runtime AS collab
COPY --from=build --chown=node:node /out/collab ./
EXPOSE 1234
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:1234/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Node runs as PID 1 and receives SIGTERM directly, which stores every document (ADR 0025).
STOPSIGNAL SIGTERM
CMD ["node", "dist/server.js"]

FROM caddy:2.11.9-alpine AS web
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
