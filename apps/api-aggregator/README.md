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

Startup fails loudly if the configured port (default 8006,
`AGGREGATOR_PORT`) is already in use. In Docker Compose the service is
**expose-only** (internal network, no host port): see `docker-compose.yml`
and `docker-compose.prod.yml`.

### Configuration (`.env.example`)

| Variable | Default | Purpose |
|----------|---------|---------|
| `AGGREGATOR_PORT` | `8006` | Listen port |
| `DATABASE_URL` | backend's Postgres URL | Existing PostgreSQL instance |
| `REDIS_URL` | `redis://localhost:6379` | Cache / rate-limit state |
| `AGGREGATOR_SECRET_KEY` | dev placeholder | Fernet key derivation for secrets |
| `JWT_SECRET` | dev placeholder | Management API JWT signing |
| `AGGREGATOR_SCHEMA` | `api_aggregator` | Dedicated schema |
| `HEALTH_CHECK_INTERVAL_SECONDS` | `30` | Provider health sweep interval |
| `CIRCUIT_FAILURE_THRESHOLD` / `CIRCUIT_COOLDOWN_SECONDS` | `5` / `30` | Circuit breaker tuning |
| `RATE_LIMIT_DEFAULT_RPM` | `60` | Per-provider request budget |
| `CACHE_DEFAULT_TTL_SECONDS` | `60` | Response cache TTL |

### Database migrations

Tables live in the `api_aggregator` schema. For local dev, `init_db()`
creates the schema (and best-effort a restricted `api_aggregator_role`)
and `create_all()`s the tables. For managed deployments use Alembic:

```bash
cd apps/api-aggregator
python -m alembic upgrade head
```

Migration `0001_initial` mirrors `app/models.py` exactly.

## Management API (JWT)

Seeded users (dev only): `admin/admin` (full), `operator/operator`
(read + toggle), `viewer/viewer` (read-only). Obtain a token:

```bash
curl -X POST localhost:8006/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}'
```

| Endpoint | Auth | Purpose |
|----------|------|---------|
| `GET /api/providers` | public | List providers + health |
| `POST /api/providers` | admin | Register a provider |
| `GET /api/providers/{id}` | public | Provider detail |
| `PUT /api/providers/{id}` | operator+ | Update config/priority/enabled |
| `DELETE /api/providers/{id}` | admin | Deregister |
| `POST /api/providers/{id}/secret` | admin | Store credential (encrypted at rest) |
| `GET /api/health` | public | Platform + provider health (runs a sweep) |
| `GET /api/metrics` | public | Prometheus metrics |
| `GET /api/routes` | public | Current routing table |
| `POST /api/aggregate` | public | Ad-hoc aggregation |
| `GET /api/sync/status`, `GET /api/sync/jobs` | public | Read-only backend sync visibility |

Aggregation requests do not require a platform JWT; mutations do.
Secrets are encrypted at rest (Fernet, key from `AGGREGATOR_SECRET_KEY`)
and are never returned by any endpoint.

## Aggregation

```bash
curl -X POST localhost:8006/api/aggregate \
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
`first-success` (highest-priority successful provider wins),
`priority-merge` (per-field highest-priority provider wins; losing values
preserved under `_sources.<field>.alternatives`). Every merged field carries
`_sources.<field>.provider` attribution. With `allowPartial: true` (default)
failed providers are reported in `errors`/`sources` and the response is
marked `degraded: true`; with `false`, any failure returns `data: null`.

Stream sources keep the backend's contract: only
`verificationLevel === 'direct_media'` sources are player-eligible; embed-only
sources stay classified (`isEmbed=true`, "embed-only") and are never
reported as verified direct-media availability. The platform does not proxy
third-party embed pages or bypass CSP/referer protections.

## Provider onboarding

On startup the platform auto-discovers known services (anime backend,
shivra, kuhi, miruro, moviebox, anivexa, AniList) into the registry.
To add your own provider at runtime (no restart):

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
- **Routing/failover**: `GET /api/routes` shows the effective order
  (enabled + circuit-closed first, then priority). Aggregation fans out
  concurrently, so a failing high-priority provider falls back to the next
  healthy one automatically.
- **Caching**: successful normalized responses are cached in Redis per
  provider+path+params (`CACHE_DEFAULT_TTL_SECONDS`).
- **Observability**: structured JSON logs, Prometheus metrics at
  `/api/metrics` (request/latency/error/circuit/cache counters).

## Sync ownership

The anime backend exclusively owns catalog sync (SyncScheduler/SyncWorker,
Redis locks, `SyncJob` persistence). This platform runs **no** sync
scheduler or worker and writes nothing to backend tables. It only offers
read-only visibility at `GET /api/sync/status` and `GET /api/sync/jobs`:
if the backend mounts `/api/sync/*`, the payload is proxied; otherwise the
endpoint reports `available: false` (the running backend does not mount its
sync router yet — graceful degradation by design).

## Tests

```bash
cd apps/api-aggregator
python -m pytest -q
```

Covers adapters, circuit breakers, aggregation merge/partial semantics,
auth, and port-conflict detection. CI runs lint/tests/build for the platform
alongside the backend/frontend suites.
