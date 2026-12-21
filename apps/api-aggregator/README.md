# Universal API Aggregation & Management Platform

A standalone FastAPI service (`apps/api-aggregator/`, port **8006**) that:

1. **Aggregates** — concurrently queries multiple providers, normalizes and
   merges responses, preserves per-field source attribution, tolerates
   partial failures (`degraded: true`).
2. **Manages** — central provider registry, encrypted secrets, health
   monitoring, circuit breakers, rate limiting, intelligent routing/failover,
   and read-only visibility into the anime backend's sync scheduler.

It integrates with existing services **read-only** through their current APIs.
It never modifies the anime backend, frontends, sidecars, or the backend's
sync scheduler, and it adds tables only in its own PostgreSQL schema
(`api_aggregator`).

## Running

```bash
# from repo root (uses system python3 with deps installed)
npm run dev:aggregator

# or in the service dir
cd apps/api-aggregator
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8006
```

Start-up does **not** probe/bind the port before uvicorn; the OS binds it
directly. In Docker Compose the service is **expose-only** (internal
network, no host port): see `docker-compose.yml` and
`docker-compose.prod.yml`.

### Configuration (`.env.example`)

| Variable | Default | Purpose |
|----------|---------|---------|
| `AGGREGATOR_PORT` | `8006` | Listen port |
| `DATABASE_URL` | *(required, no default)* | Existing PostgreSQL instance (bootstrap user) |
| `REDIS_URL` | `redis://localhost:6379` | Cache / rate-limit state |
| `AGGREGATOR_SECRET_KEY` | *(required in prod)* | Fernet key derivation for secrets |
| `JWT_SECRET` | *(required in prod)* | Management API JWT signing |
| `AGGREGATOR_DB_PASSWORD` | *(required)* | Password for the restricted runtime role |
| `AGGREGATOR_ADMIN_PASSWORD` (+ OPERATOR/VIEWER) | *(required in prod)* | Management API account passwords |
| `CORS_ALLOW_ORIGINS` | dev: `http://localhost:5173` | Explicit CORS allowlist (required in prod) |
| `AGGREGATOR_SCHEMA` | `api_aggregator` | Dedicated schema |
| `HEALTH_CHECK_INTERVAL_SECONDS` | `30` | Provider health sweep interval |
| `CIRCUIT_FAILURE_THRESHOLD` / `CIRCUIT_COOLDOWN_SECONDS` | `5` / `30` | Circuit breaker tuning |
| `RATE_LIMIT_DEFAULT_RPM` | `60` | Per-provider request budget |
| `CACHE_DEFAULT_TTL_SECONDS` | `60` | Response cache TTL |

With `NODE_ENV=production` the platform **refuses to start** on missing or
weak secrets: `DATABASE_URL`, `AGGREGATOR_SECRET_KEY` (≥32 chars),
`JWT_SECRET` (≥32, distinct), `AGGREGATOR_DB_PASSWORD` (≥16),
`AGGREGATOR_ADMIN_PASSWORD` (≥12), and an explicit `CORS_ALLOW_ORIGINS`
are all required, and dev placeholder values are rejected. There are no
hardcoded credential defaults anywhere in the code.

### Database migrations & restricted role

Tables live in the `api_aggregator` schema. At startup the platform
provisions the schema/tables over the bootstrap connection, ensures the
dedicated **restricted runtime role** (`api_aggregator_role`, LOGIN, least
privileges on the schema's tables/sequences only — no `public` schema
access), then **switches all runtime queries to that role**. If the role
cannot be created or used it fails loudly — it never silently falls back
to the privileged connection. If the bootstrap user lacks `CREATEROLE`,
run `scripts/init-db-role.sql` once as a Postgres superuser. For managed
deployments use Alembic:

```bash
cd apps/api-aggregator
python -m alembic upgrade head
```

Migration `0001_initial` mirrors `app/models.py` exactly.

## Management API (JWT)

Accounts are seeded **only** from environment passwords
(`AGGREGATOR_ADMIN_PASSWORD`, `AGGREGATOR_OPERATOR_PASSWORD`,
`AGGREGATOR_VIEWER_PASSWORD`). In production an account without its env
password simply does not exist — there are no default credentials.
(Non-production falls back to username-as-password dev accounts with a
loud startup warning.) Obtain a token:

```bash
curl -X POST localhost:8006/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"<from AGGREGATOR_ADMIN_PASSWORD>"}'
```

| Endpoint | Auth | Purpose |
|----------|------|---------|
| `GET /api/providers` | viewer+ | List providers + health |
| `POST /api/providers` | admin | Register a provider |
| `GET /api/providers/{id}` | viewer+ | Provider detail |
| `PUT /api/providers/{id}` | operator+ | Update config/priority/enabled |
| `DELETE /api/providers/{id}` | admin | Deregister |
| `POST /api/providers/{id}/secret` | admin | Store credential (encrypted at rest) |
| `GET /api/health` | viewer+ | Platform + provider health (runs a sweep) |
| `GET /api/metrics` | viewer+ | Prometheus metrics |
| `GET /api/routes` | viewer+ | Current routing table |
| `POST /api/aggregate` | viewer+ | Ad-hoc aggregation |
| `GET /api/sync/status`, `GET /api/sync/jobs` | viewer+ | Read-only backend sync visibility |

Every `/api/*` endpoint requires a valid access token (roles checked
server-side against the user store, not merely the token payload);
network isolation is never treated as a substitute for authentication.
Secrets are encrypted at rest (Fernet, key from `AGGREGATOR_SECRET_KEY`)
and are never returned by any endpoint; error responses are generic and
credential-redacted. Login is throttled (5 failures/5 min per
user+IP → 429); refresh tokens are exchanged via request body only,
rotated on every use (old JTI marked `replaced_by`), and server-side
sessions are tracked. Revoked or reused refresh tokens revoke their
entire token family; `POST /api/auth/logout` revokes the session and
its whole family.

## Aggregation

```bash
curl -X POST localhost:8006/api/aggregate \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{
    "providerIds": ["shivra", "anime-backend", "anilist"],
    "strategy": "priority-merge",
    "allowPartial": true,
    "path": "/health",
    "params": {}
  }'
```

Strategies: `union` (combine, dedupe, record alternatives),
`first-success` (first acceptable provider wins, cancels remaining work),
`priority`/`priority-merge` (per-field highest-priority provider wins; losing
values preserved under `_sources.<field>.alternatives`), `concurrent` (all
providers run concurrently, every result preserved including failures), and
`failover` (providers tried sequentially in priority order, stop at first
acceptable result).

Stream sources keep the backend's contract: only
`verificationLevel === 'direct_media'` sources are player-eligible; embed-only
sources stay classified (`isEmbed=true`, "embed-only") and are never
reported as verified direct-media availability. The platform does not proxy
third-party embed pages or bypass CSP/referer protections.

## Provider onboarding

On startup the platform auto-discovers known services into the registry:
local sidecars (anime backend, shivra, kuhi, miruro, moviebox, anivexa) and
external APIs (AniList GraphQL, Consumet, Anikoto). Providers can also be
declared purely by configuration via `AGGREGATOR_EXTRA_PROVIDERS_JSON`
(a JSON list of `{id, name, protocol, baseUrl, authType, capabilities,
priority, config}` objects) — no code change needed. To add a provider at
runtime (no restart):

```bash
TOKEN=...
curl -X POST localhost:8006/api/providers \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{
    "id": "my-api", "name": "My API", "protocol": "rest",
    "baseUrl": "http://localhost:9000", "authType": "bearer",
    "capabilities": ["metadata"], "priority": 3,
    "config": {"health_path": "/health"}
  }'
curl -X POST localhost:8006/api/providers/my-api/secret \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"keyName": "bearer_token", "value": "..."}'
```

Supported `protocol` values map to adapters (see below). `authType` selects
which stored secrets become headers: `bearer_token`/`authorization` →
`Authorization`, `api_key` → `X-API-Key` (override with
`config.auth_header_name`), `cookie` → `Cookie`, `token` → bearer fallback.
For cookie-session providers use `protocol: "cookie"` and optionally
`config.login_path` with `username`/`password` secrets.

## Adapter authoring

Adapters live in `app/adapters/base.py` behind a protocol-independent
interface:

```python
class BaseAdapter(ABC):
    async def fetch(self, path, params=None, method="GET", headers=None): ...
    def normalize(self, raw): ...
    async def health_check(self): ...   # default: GET base_url + health_path
    def get_auth_headers(self): ...     # from injected secrets
```

Built-ins: `RestAdapter` (`rest`, also `pipe`/`custom-pipe` for Miruro-style
pipes), `GraphQLAdapter` (`graphql`, AniList), `HtmlScrapeAdapter`
(`html`/`scrape`, WCOStream), `CookieSessionAdapter`
(`cookie`/`cookie-session`, MovieBox). `get_adapter(provider, timeout_ms)`
selects by `provider.protocol`. The aggregation engine injects decrypted
secrets into the provider record before constructing the adapter; adapters
must never log or return secret values. Each adapter is independently
testable with mocked `httpx` (see `tests/test_adapters.py`).

## Orchestration & tuning

- **Health monitoring**: background sweep every
  `HEALTH_CHECK_INTERVAL_SECONDS` probes each enabled provider's health path
  and updates status/latency/circuit state. `/api/health` forces a sweep.
- **Circuit breakers**: per provider; open after
  `CIRCUIT_FAILURE_THRESHOLD` consecutive failures, half-open after
  `CIRCUIT_COOLDOWN_SECONDS`, closed on success. Open circuits
  short-circuit aggregation calls (recorded in `sources`/`errors`).
- **Rate limiting**: per-provider token budget in Redis
  (`RATE_LIMIT_DEFAULT_RPM`); excess requests fail fast and degrade the
  aggregation instead of stampeding the provider.
- **SSRF protection**: outbound provider URLs are validated before
  connection — only `http`/`https` schemes, no credentials in URLs, no
  fragments, and loopback/private/link-local/cloud-metadata destinations
  are blocked unless explicitly listed in `TRUSTED_INTERNAL_HOSTS`.
  Redirect destinations are re-validated (public→private redirects blocked).

- **Routing/failover**: (enabled + circuit-closed first, then priority).
  Aggregation fans out concurrently, so a failing high-priority provider
  falls back to the next healthy one automatically.
- **Caching**: successful normalized responses are cached in Redis per
  provider+path+params (`CACHE_DEFAULT_TTL_SECONDS`).
- **Observability**: structured JSON logs, Prometheus metrics at
  `/api/metrics` (request/latency/error/circuit/cache counters).

## Sync ownership

The anime backend exclusively owns catalog sync (SyncScheduler/SyncWorker,
Redis locks, `SyncJob` persistence) and catalog discovery scanning. This
platform runs **no** sync scheduler or worker and writes nothing to backend
tables. It only offers read-only visibility, proxying the backend's mounted
read surfaces (`GET /api/sync/status`, `GET /api/sync/jobs`,
`GET /api/discovery/status`); trigger/retry mutations stay behind backend
auth and are never proxied. If a backend build lacks these surfaces, the
proxies report `available: false` instead of failing.

## Ecosystem Coverage

Discovery-based matrix (repository evidence, Stage 5). The aggregator is a
**standalone, internal** service (expose-only port 8006, JWT-authenticated):
no application currently consumes it, and none is forced to — existing
request paths (frontend → Vite proxy → backend; backend → sidecar providers)
are preserved untouched, so an aggregator outage cannot break the apps.

| API / service | Class | Notes |
|---|---|---|
| Anime backend (`:3000`, REST) | Integrated & verified | Health `/api/health`; 200 live |
| Shivra (`:8005`, REST) | Integrated, flaky upstream | Registered; sidecar intermittently unreachable — aggregates degrade gracefully |
| Kuhi (`:8000`, REST) | Integrated & verified | Root probe; 200 live |
| Miruro (`:8001`, REST pipe) | Integrated & verified | 200 live |
| MovieBox (`:8002`, cookie session) | Integrated & verified | CookieSessionAdapter; 200 live |
| Anivexa (`:4000`, REST) | Integrated & verified | 200 live |
| AniList (GraphQL, external) | Integrated & verified | Live query verified |
| Consumet (`api.consumet.org`, REST) | Integrated | Backend's discovery scans remain backend-owned |
| Anikoto (`anikotoapi.site`, REST) | Integrated | Backend discovery adapters remain backend-owned |
| WCOStream / AnimeOnsen scrapes | Delegated to Shivra | Upstream sources inside Shivra, not standalone APIs |
| Backend SyncScheduler/SyncWorker | Delegated, read-only visibility (mounted) | Backend exposes GET status/jobs; trigger/retry mutations behind backend auth, never proxied |
| Backend discovery scheduler | Delegated | Owns consumet/anivexa/anikoto scans (deliberately disabled); read-only status surfaces Redis health records |
| Frontend SPA (`:5173`) | Excluded — consumer UI | Not an API provider; aggregator is backend-internal |
| PostgreSQL / Redis | Excluded — infrastructure | Datastores the platform depends on directly, not providers |

Stream classification is preserved end-to-end: only sources the upstream
marks `verificationLevel === 'direct_media'` are player-eligible; embed-only
sources pass through opaquely and are never promoted by the aggregator.

## Tests

```bash
cd apps/api-aggregator
python -m pytest -q
```

Covers adapters, circuit breakers, aggregation merge/partial semantics,
auth/RBAC, security (production config, secrets, CORS), database migrations
and operational reliability (fresh install, recovery, Redis failure,
concurrent operations, task lifecycle), and ecosystem coverage
(discovery, onboarding, sync read-only boundary, media classification).
CI runs lint/tests/build for the platform alongside the backend/frontend
suites.
