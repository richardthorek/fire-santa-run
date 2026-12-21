# Architecture (as-built)

Canonical description of how Fire Santa Run is built and deployed today. For
where the product is heading, see [`../MASTER_PLAN.md`](../MASTER_PLAN.md); for
visual/design rules see [`UI_GUIDELINES.md`](UI_GUIDELINES.md).

## What it is

A React 19 + TypeScript PWA that lets fire brigades (and community
groups worldwide) plan and broadcast Christmas "Santa runs" with real-time GPS,
while the public follows Santa live with no login. Route planning and
broadcasting require an organisation with Fire Santa Run enabled (via Station
Manager, the StationKit suite identity/licensing provider — see "Billing &
entitlement" below); public live tracking is always free.

## High-level shape

```
Browser (React SPA, PWA)
        │ HTTPS + wss://
        ▼
Azure Container Apps (Consumption, scale-to-zero, single container)
   ├── /api/*   →  Hono server (server/)  ── Azure Table Storage
   │                                        ── in-process realtime WS hub (server/src/realtime/)
   │                                        ── Station Manager (entitlement + identity, no local billing)
   │                                        ── Web Push (VAPID, optional)
   ├── /api/ws  →  native WebSocket upgrade — realtime fan-out (no managed pub/sub service)
   └── /*       →  static React build (dist/) with SPA fallback

Application Insights + Log Analytics
   request tracing, errors, metrics
```

One container image, one process, one Container App — realtime tracking is no
longer a separate managed service; it is fanned out in-process (see "Realtime
tracking" below). This is the whole runtime: no Web PubSub, no App Service.

## One backend for production and local dev

`server/` (Hono on Node.js) is the only API implementation — it runs in
production on Azure Container Apps, and `npm run dev` runs the same code
locally (`dev:server`, with `DEV_MODE=true`) against Azurite as a local Table
Storage emulator (`dev:storage`). There is no second backend to keep in sync
by hand any more: the previous local-only Azure Functions app (`api/`) was
retired in 2026-09, pre-launch, once Container Apps replaced Azure Static Web
Apps as the production target and `api/` had no remaining reason to exist —
see `docs/DEV_MODE.md` for the local setup and `docs/INDEX.md`'s 2026-09
cleanup note for why.

Production hosting is Azure Container Apps + Hono. The historical Azure Static
Web Apps deployment and the later Azure App Service deployment are both
retired. There is no `staticwebapp.config.json` in the repo: the single
container serves the built SPA and its routing (SPA fallback, `/api/*`) from
`server/` (see `server/src/main.ts` and `server/src/app.ts`).

## Frontend

- **Pages** (`src/pages/`) are lazy-loaded route screens. Public: Landing,
  BrigadeDiscovery, TrackingView (`/track/:id`), demo (`/demo`), route poster
  (`/routes/:id/poster`). Authed: Dashboard, RouteEditor, NavigationView,
  BrigadeSettings (shows Fire Santa Run access status, links to Station
  Manager to change it), Analytics, Templates, Profile (account info +
  brigade switcher for multi-org users).
- **Storage adapter pattern** (`src/storage/`) — UI code never touches
  `localStorage` or Azure SDKs directly. `LocalStorageAdapter` backs dev mode;
  the HTTP adapter backs production. Add fields to both.
- **Context** (`src/context/`) — `AuthContext` wraps `src/auth/suiteAuth.ts`,
  the StationKit suite auth client (see "Auth & authorisation" below); dev mode
  bypasses it with a mock admin session. `BrigadeContext` (current brigade +
  `isEntitled` + `refreshBrigade`) auto-provisions the brigade row for the
  user's organization on first load if one doesn't exist yet — see "Brigade =
  organization" below.
- **Realtime** (`src/hooks/useWebPubSub.ts`) — a native `WebSocket` to the
  server's own `/api/ws` endpoint (name kept for history; no Azure Web PubSub
  involved). Viewers connect read-only and anonymously; broadcasters/editors
  present a short-lived signed token minted by the (authenticated) negotiate
  call. `enabled:false` powers the simulated demo run without a backend.
- **PWA** (`src/sw.ts`, injectManifest) — offline caching, background-sync for
  queued broadcasts, and Web Push handlers for "notify me when Santa starts".
- **Audit logging** (`src/utils/auditLog.ts`) — tracks security-relevant events
  (auth, membership changes, admin actions) with server-side batch endpoint
  (`/api/audit/batch`) for compliance. Logs are queued client-side and flushed
  on page teardown via `sendBeacon`.

## Data model & isolation

Azure Table Storage, partitioned by `brigadeId` for multi-brigade isolation —
data must never leak across brigades. Core entities: brigades, routes,
waypoints (two-table split), users (local profile only — see below), push
subscriptions, viewer sessions, moderation flags. Dev tables are prefixed
`dev`. There is no membership, invitation, or verification-request table:
brigade membership and role are governed entirely by Station Manager (see
below).

`Brigade.publicListing` (`auto` default | `shown` | `hidden`) controls
whether a brigade appears in the public `/brigades` directory — `auto` shows
it only while it has a current or upcoming run. See
[`ADMIN_PORTAL.md`](ADMIN_PORTAL.md).

## Auth & authorisation

Fire Santa Run has **no identity system of its own**. It is a member of the
StationKit suite, and Station Manager is the suite's identity/licensing
provider for all three suite apps.

- **Bearer-token federation** — every request carries a Station Manager JWT.
  `validateToken()` (`server/src/utils/auth.ts`)
  validates it by calling `GET {SUITE_AUTH_URL}/api/auth/me` on Station
  Manager (60s in-memory cache); the response's `organizationId` and `role`
  (`owner | admin | viewer`) become the request's `AuthResult`. `DEV_MODE`
  bypasses this with a mock `owner`/`admin` session.
- **Silent cross-subdomain SSO** — the client first tries
  `GET {SUITE_AUTH_URL}/api/auth/session` with `credentials: 'include'`
  (`src/auth/suiteAuth.ts` → `restoreSession()`), which reads Station
  Manager's shared `sk_session` httpOnly cookie (scoped to
  `.stationkit.com.au`) and returns a fresh bearer token — no separate Santa
  Run login needed if the visitor is already signed in elsewhere in the
  suite. Falls back to a locally stored token, then to the login page.
- **Brigade = organization** — a brigade's `id` **is** the Station Manager
  `organizationId`; there is no separate claiming step. `BrigadeContext`
  auto-provisions the brigade row (name/branding placeholders) the first time
  a user from that organization loads the app.
- **Passkey sign-in, additive to password** — `LoginPage`'s "Sign in with a
  passkey" button (`auth/suiteAuth.ts`'s `signInWithPasskey()`) runs the
  WebAuthn ceremony directly on this page (`@simplewebauthn/browser`), which
  works because the Relying Party ID is the same shared `.stationkit.com.au`
  parent domain the SSO cookie uses. The assertion is POSTed to Station
  Manager's `/api/auth/passkey/login/verify` cross-origin, which returns the
  same token/cookie shape as `/login`. **Registration is Station-Manager-only**
  (its own account settings) — no registration UI exists here.
- Public read paths stay anonymous (tracking, viewer negotiate, analytics
  counts, brigade discovery).
- **Platform admin** — a role above the per-brigade ones, for the operator of
  the whole deployment. `AuthResult.isPlatformAdmin` is set from Station
  Manager's own `isPlatformAdmin` flag (its `PLATFORM_ADMIN_EMAILS`, in the
  `/api/auth/me` response) or Fire Santa Run's local `PLATFORM_ADMIN_EMAILS`
  bridge. Gates the `/admin` portal and `/api/admin/*`
  (`requirePlatformAdmin`). See [`ADMIN_PORTAL.md`](ADMIN_PORTAL.md).
- **Content moderation** — run/brigade names and brigade logos are screened
  by Azure AI Content Safety when they go public; a definite flag blocks the
  write (422), an outage fails open with a review flag. See
  [`ADMIN_PORTAL.md`](ADMIN_PORTAL.md).
- Write/privileged paths require a valid token plus `checkBrigadeAccess()`:
  the token's `organizationId` must equal the target `brigadeId`, and its
  `role` must carry the required permission (`ROLE_PERMISSIONS`: `owner`/
  `admin` can manage routes, edit settings, and start navigation; `viewer`
  cannot). There is no per-user membership row to look up — the SM token's
  own claims are the source of truth.
- Realtime broadcaster/editor WS tokens additionally require route ownership
  and brigade entitlement at negotiate time (`negotiate.ts`). The HTTP
  broadcast endpoints (`POST /broadcast`, `/broadcast/status`,
  `/broadcast/editor-presence`) independently re-check the same route
  ownership + entitlement on every request (`requireRouteOwner()` in
  `broadcast.ts`) — fixed 2026-09 after a launch-hardening audit found these
  endpoints previously only checked that the caller held *some* valid
  Station Manager token, not that they belonged to the target route's
  brigade.
- While Station Manager is unreachable, the broadcast and negotiate endpoints
  (only those) accept a sign-in it approved in the last six hours, up to the
  token's own expiry. A sign-in with no recent approval gets a 503, not a 401.
  A rejection by Station Manager takes effect as soon as it is received.

## Billing & entitlement

Fire Santa Run has **no billing of its own** (its per-brigade Stripe
subscription was retired 2026-07-19). Entitlement is a single flag,
`santaRunEnabled`, owned entirely by Station Manager:

- Station Manager orgs on a paying plan (`basic`/`ai`) get
  `santaRunEnabled: true` for free; `community`-plan orgs can buy it as a
  standalone add-on ($10/year or $15/one-off month) from their SM
  organization settings. Either way, it's just a boolean on the SM
  `/api/auth/me` (and `/api/auth/session`) response — Fire Santa Run never
  talks to Stripe.
- Enforced server-side with a single check, `!authResult.santaRunEnabled`
  (402 on route create/edit and broadcaster/editor negotiate — see
  `server/src/routes/{routes,negotiate}.ts`), and
  mirrored client-side via `useBrigade().isEntitled` to drive UX —
  `EntitlementGate` stops unentitled organisations at the editor door instead
  of letting them hit a wall on save; `EntitlementBanner` prompts on the
  dashboard. Both link out to Station Manager's `/admin/organization` rather
  than starting a checkout here.

## Realtime tracking

Realtime fan-out is **in-process** — `server/src/realtime/`:

- `hub.ts` — per-route sets of viewer / broadcaster / editor WebSocket
  connections, held in memory. Fan-out is a loop over a `Set`; there is no
  per-message cost and no separate service to configure.
- `wsServer.ts` — the `/api/ws` upgrade handler, attached to the same Node
  HTTP server as the API. Anonymous for viewers; broadcaster/editor
  connections must present a signed token (see `wsToken.ts`) because browsers
  cannot set an `Authorization` header on a WebSocket handshake — the
  authenticated `negotiate` call mints that token and embeds it in the
  `wss://` URL it returns. Heartbeat ping/pong drops dead connections
  (dropped rural coverage, closed tabs) so viewer counts stay accurate.
- `wsToken.ts` — short-lived HMAC token, `{routeId, role, exp}`, verified with
  a timing-safe comparison. Secret resolves from `REALTIME_WS_SECRET` if set,
  else a hash of the Storage connection string (always present in prod) —
  no new required config.

Flow: the navigator device POSTs GPS to `/api/broadcast`; the server fans it
out via `hub.broadcastLocation()` to every open `/api/ws` viewer connection for
that route. The first broadcast of a run also triggers one "Santa has started"
Web Push to that route's subscribers.

Ending a run: the server stores the finish itself (`utils/finishRun.ts`) when
the navigator reports `completed` or `aborted`, so a lost save on the phone no
longer leaves a run live. An aborted run is stored as `completed` with
`endedEarly: true`. A finished run can't return to `active` without first being
reset to draft or published.

**Scaling constraint — read before raising `maxReplicas`:** the hub's state is
per-process. The Container App is pinned to `maxReplicas: 1` (see
`infra/modules/containerapps.bicep`) so every connection for a route lands on
the same instance; a second replica would not see the first one's connections
and would silently split fan-out. Raise it only after adding a shared
backplane (e.g. Redis pub/sub) for the hub — tracked as a roadmap item in
[`../MASTER_PLAN.md`](../MASTER_PLAN.md).

## Infrastructure

Bicep IaC in `infra/` provisions Azure Container Apps (Consumption,
scale-to-zero), Table Storage, Application Insights, and an Azure AI Content
Safety account (`modules/contentsafety.bicep`, S0 — moderates public
run/brigade names and logos) — see [`../infra/README.md`](../infra/README.md)
and [`infra/modules/containerapps.bicep`](../infra/modules/containerapps.bicep).

- `Dockerfile` (repo root) — multi-stage build: React SPA (Vite), Hono server
  (tsc), then a minimal runtime image. Built by CI and pushed to GitHub
  Container Registry with commit SHA as tag. Bakes `COMMIT_SHA` into the image
  for deployment verification.
- `.github/workflows/deploy-container-apps.yml` — unified CI/CD pipeline:
  - Change detection: detects IaC and code changes to skip unnecessary work.
  - Quality checks (lint, type-check, unit tests) and E2E tests (Playwright).
  - Deployment (infrastructure + image + secrets) only on push to main.
  - GitHub OIDC federated credentials for Azure login (no stored secrets).
  - Health check verification: polls `/api/health` and verifies commit SHA
    matches before marking deployment successful (prevents silent failures).
  - Conditional execution: skips Bicep deploy if only code changed, skips
    image build if only IaC changed.
- `deploy.sh` — provisions the Bicep stack per environment (dev/prod are fully
  separate deployments, each with its own Table Storage account) and seeds
  base config.
- `seed-secrets.sh` — seeds Container App env vars (`SUITE_AUTH_URL`, VAPID,
  the realtime WS secret) with a merge strategy that never blanks an existing
  secret. Called automatically by the workflow after deployment.
- `scale-season.sh` — flips the Container App's `minReplicas` between 1
  (December — always warm, no cold starts mid-run) and 0 (off-season —
  scale-to-zero).

## CI/CD & Deployment

GitHub Actions unified pipeline (`.github/workflows/deploy-container-apps.yml`):

1. **Change detection** — Git diff determines if IaC (Bicep, Dockerfile) or code changed. Allows conditional execution and cost savings by skipping unnecessary work.
2. **Quality gates** (every push + PR):
   - Lint (ESLint)
   - Type check (TypeScript)
   - Unit tests (Vitest)
   - E2E tests (Playwright)
3. **Deployment** (main branch push only):
   - Validate Azure OIDC config (fail-fast).
   - Deploy infrastructure (Bicep) if IaC changed.
   - Build and push Docker image if code changed; image tagged with commit SHA.
   - Deploy image revision to Container Apps.
   - Seed secrets to Container App (`SUITE_AUTH_URL`, VAPID, realtime WS secret).
   - **Health check verification:** polls `/api/health` every 10 seconds for up to 2 minutes, verifies returned `commitSha` matches deployed commit. Workflow fails if verification doesn't pass, preventing deployments with silent failures.

**Security & secrets:**
- GitHub OIDC federated credentials (workload identity federation) — no long-lived secrets stored in GitHub.
- Secrets (`SUITE_AUTH_URL`, VAPID keys) sourced from:
  - Local `infra/.env.<env>` files (gitignored) during manual runs.
  - GitHub Actions secrets for CI/CD runs.
- Storage connection string read live from deployed resource (no hardcoding or versioning).

**Environments:** dev and prod are fully separate Azure subscriptions / deployments, each with its own Table Storage account so test data never touches production brigade data.

## Testing

Vitest unit/integration tests (`src/**/__tests__`), a11y tests
(`npm run test:a11y`), and Playwright E2E (`e2e/`). Both backends typecheck;
`npm run build` produces the client bundle the container serves.
