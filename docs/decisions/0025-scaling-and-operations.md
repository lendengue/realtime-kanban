# 0025. Scaling and operating the collaboration server

- **Status:** Accepted
- **Date:** 2026-11-26

## Context

Phase 5 asks for several collaboration server instances behind a load balancer (Redis pub/sub,
two replicas in Docker Compose), a shutdown that persists every document, limits on message size,
document size and connections per user, and metrics. Until now one collab process held each live
document in memory, and only that process could serve it.

## Decision

- **Redis is optional and shared through the Hocuspocus Redis extension.** With `REDIS_URL` set,
  every instance subscribes to a channel per loaded document and relays Yjs updates, awareness and
  stateless messages (`snapshots:changed`) to the others. A client can therefore land on any
  instance: two people on the same board, on different instances, see each other's edits, cursors
  and version events, and a version restored on one instance reaches clients of the other. Without
  `REDIS_URL` the server runs standalone, as in `pnpm dev`.
- **Persistence stays with every instance.** Each instance that has a board loaded stores it; the
  extension takes a short Redis lock per store, and an instance that cannot get it skips that store
  because the other one is writing the same (merged) state. The automatic version check was
  already a single statement (ADR 0023), so it cannot insert twice.
- **Load balancing:** the `scale` Compose profile runs `collab-1` and `collab-2` behind Caddy,
  which also serves the web build and proxies the API, so the whole stack has one origin
  (`http://localhost:8080`). Caddy health-checks `/health` every 2 s and picks the instance with
  the fewest connections; a WebSocket needs no sticky sessions because the instances share state.
  Two named services, instead of `deploy.replicas`, let Caddy list and health-check each instance
  and let a test stop one of them.
- **Graceful shutdown:** on SIGTERM or SIGINT the server stops listening, closes every client
  socket with code 1012 ("service restart"; clients reconnect through the load balancer to another
  instance), stores every loaded document even if its debounce has not expired, closes the
  database and exits 0. If storing takes longer than `SHUTDOWN_TIMEOUT_MS` (25 s) it exits 1.
  Compose waits 30 s before killing an instance; the container runs Node as PID 1 so the signal
  reaches it. Two details keep a stopping instance from picking up new clients, which would keep
  documents loaded until the timeout:
  - Hocuspocus's own shutdown only closes each _board_ on a socket, and the web app answers that
    by authenticating again on the same socket (ADR 0022). The server closes the sockets
    themselves first.
  - Closing the listener does not stop a proxy from sending a WebSocket upgrade over a keep-alive
    connection it already holds. While draining, the server answers upgrades with 503 and
    `/health` with 503 (`draining`), and Caddy treats a 503 as a failed upstream.
- **Limits** (all configurable):
  - `MAX_MESSAGE_BYTES` (5 MB) is the WebSocket `maxPayload`: a bigger frame closes the socket with
    code 1009 before it is parsed.
  - `MAX_DOCUMENT_BYTES` (5 MB): encoding the document on every keystroke would cost O(document),
    so the server tracks an upper bound instead, the exact size at load and after each store plus
    every update received since. An update that would cross the limit is refused and that board's
    connection is closed with reason `document-too-large`. Updates relayed from other instances
    are not counted, but the next store corrects the bound.
  - `MAX_CONNECTIONS_PER_USER` (20) counts open board connections per user _on one instance_; a
    new one over the limit fails authentication with `too-many-connections`. A cluster-wide count
    would need a Redis counter that survives crashed instances; with two instances, a per-instance
    cap still bounds what one account can hold.
  - The web app shows refusals for a limit as "Not saving" instead of "No access", keeps the edits
    in the local copy and does not retry until the page is reloaded.
- **Metrics:** `GET /metrics` serves Prometheus text from `prom-client`: open connections, loaded
  documents, documents stored, rejections by reason, plus the default Node.js process metrics. It
  requires `Authorization: Bearer $METRICS_TOKEN` when that variable is set.
- **Container images:** one multi-stage `Dockerfile` with an `api`, a `collab` and a `web` target.
  The build installs the whole workspace, builds it and uses `pnpm deploy --prod` to copy each Node
  app with only its production dependencies and the compiled internal packages. The API image also
  runs migrations (`node node_modules/@realtime-kanban/db/dist/migrate-cli.js`, the `migrate`
  service) and the seed (`node dist/scripts/seed.js`). The web image is Caddy with the static build
  and `docker/Caddyfile`. The web app accepts a path as `VITE_COLLAB_URL` (`/collab`), resolved
  against the page's origin.

## Consequences

- Each update crosses Redis once per instance that has the board loaded, and a board loaded on a
  second instance waits up to 1 s for the first one's state; with no other instance it does not
  wait.
- Redis is a hard dependency once there is more than one instance: if it is down, instances keep
  serving their own clients but stop seeing each other's edits until it is back.
- The `scale` profile runs production builds on the same Postgres and Redis as `pnpm dev`.
