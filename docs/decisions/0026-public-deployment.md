# 0026. Public deployment

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Phase 5 ends with a public demo. The spec suggests a static host for the web app (Cloudflare Pages
or Vercel), a host with WebSocket support for the API and the collab server (Fly.io or Railway),
managed Postgres (Neon or Supabase) and managed Redis (Upstash). Two constraints come from earlier
decisions: the refresh token is an `httpOnly`, `SameSite=Lax` cookie scoped to `/api/v1/auth`
(ADR 0004, 0010), and the collab server needs Redis as soon as more than one instance runs
(ADR 0025).

## Decision

- **Web on Vercel, API and collab on Fly.io, Postgres on Neon, Redis on Upstash** (created through
  Fly, so it is reached over Fly's private network). All four have free or near-free tiers that
  fit a demo.
- **The API is served from the web app's origin.** `vercel.json` rewrites `/api/*` and `/docs*`
  to the Fly app, so the browser sees one site and the refresh cookie stays first-party: on
  `*.vercel.app` and `*.fly.dev`, which are different sites (both are public suffixes), a
  `SameSite=Lax` cookie set by the API would not be sent with the web app's `fetch` calls, and
  third-party cookies are blocked by default in several browsers anyway. The web build uses an
  empty `VITE_API_URL`, as in the containerized stack.
- **The WebSocket goes straight to Fly** (`wss://realtime-kanban-collab.fly.dev`): Vercel rewrites
  do not proxy WebSockets, and the collab server authenticates with the access token in the first
  message, not with cookies, so a cross-site connection needs nothing else.
- **Two collab machines** (`fly scale count 2`, which is also what Fly creates by default for an
  app with a service). Fly's proxy balances connections between them, health-checks `/health` (503 while draining) and
  sends `SIGTERM` on deploys and scale-downs, with `kill_timeout` 30 s above the server's 25 s
  `SHUTDOWN_TIMEOUT_MS`. Machines without connections stop and start on demand, keeping one
  running.
- **Migrations run as the API's Fly `release_command`**, in a temporary machine with the new image,
  before any API machine is replaced. The deploy workflow therefore deploys the API before the
  collab server. The demo data is seeded once by hand (`fly ssh console`), since the seed is
  idempotent.
- **Deploys are manual** (`workflow_dispatch`): the workflow builds the `api` and `collab` targets
  of the existing Dockerfile in GitHub Actions, pushes them to Fly's registry and runs
  `fly deploy --image`. Building in Actions reuses the BuildKit cache and needs no access to the
  (private) GHCR images. The web app deploys through Vercel's Git integration on every push to
  `master`.
- **App names** (`realtime-kanban-api`, `realtime-kanban-collab`) are global on Fly. Another
  deployment changes them in `deploy/fly/*.toml`, in `vercel.json` and in the `FLY_API_APP` /
  `FLY_COLLAB_APP` repository variables.

## Consequences

- Every API request crosses Vercel's edge before Fly. The extra hop is small next to the
  WebSocket, which carries the real-time traffic directly.
- The web app's deploy is not tied to the API's: a change that needs both must keep the API
  backwards compatible until both are live.
- Behind two proxies, `request.ip` is the left-most `X-Forwarded-For` entry, which Vercel sets to
  the client's address; requests sent straight to the `fly.dev` host can choose it, which weakens
  the login rate limit for anyone who bypasses the web origin.
- Invitations need a real SMTP server in production (`SMTP_URL`, for example Resend's SMTP relay).
