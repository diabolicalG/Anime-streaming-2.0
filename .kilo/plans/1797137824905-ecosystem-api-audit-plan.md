# Universal API Aggregation & Management Platform — Plan

**Generated:** 2026-12-15
**Working directory:** `/home/warren/Anime-streaming 2.0`
**Status:** Implementation-ready (all architectural decisions resolved)
**Files modified:** 0 (read-only discovery; plan file only)

---

## Goal

Build a new **universal API aggregation and management platform** that operates in two modes:

1. **Aggregation** — concurrently query multiple APIs/providers, normalize responses, merge compatible data, preserve source attribution, resolve conflicts, support partial results and intelligent failure handling.
2. **API Management & Orchestration** — central API registry, provider configuration management, multi-protocol/auth support, health & reliability monitoring, intelligent routing, rate-limit management, failover, and observability.

The platform is a **new, separate service** that integrates with the existing ecosystem via their current APIs (read-only to existing services). It does not replace or modify the anime backend, frontends, or sidecars. Existing service ownership and functionality are preserved.

---

## Ecosystem Inventory (from Stage 1 discovery)

| # | Service | Path | Port | Stack | Role |
|---|---------|------|------|-------|------|
| 1 | Anime Backend API | `apps/backend/` | 3000 | Node/Express/TS + Prisma + Redis | Anime metadata, episode sources, stream proxy, sync scheduler, watch history |
| 2 | Frontend (Vite) | `apps/frontend/` | 5173 | React 18 + TS | Anime/movie web frontend |
| 3 | Anivexa API | `apps/anivexa-api/` | 4000 | Node.js | Anime streaming provider sidecar |
| 4 | Shivra API | `apps/shivra-api/` | 8005 | Python FastAPI | Dub-only WCOStream scraper + AniList client |
| 5 | Kuhi API | `apps/kuhi-api/` | 8000 | Python FastAPI + venv | Streaming proxy sidecar |
| 6 | Miruro API (submodule) | `Miruro API/` | 8001 | Python FastAPI | Streaming pipe + Cloudflare bypass |
| 7 | MovieBox API (gitlink) | `moviebox-mobile-api/` | 8002 | Python FastAPI | Movie/series catalog + stream BFF |
| 8 | services/kuhi (gitlink) | `services/kuhi/` | — | Python | Deprecated Kuhi service (remote `aryaniiil/anime-api`) |
| 9 | AniList GraphQL | external | 443 | GraphQL/HTTPS | Anime metadata (no auth) |
| 10 | WCOStream / Embed.wcostream.com | external | 443 | HTTP/HTML | Dubbed anime scrape + embed pages (blocks cross-origin framing) |

**Existing integrations already working:** Backend→AniList, Backend→Redis, Backend→PostgreSQL, Frontend→Backend (Vite proxy), Backend→Miruro (pipe), Backend→MovieBox, Shivra→WCOStream+AniList, CI→Postgres+Redis.

**Key integration facts relevant to platform design:**
- Backend already has a streaming provider fallback chain: Consumet → Anivexa → Kuhi → Miruro → Shivra (priority-ordered, one-at-a-time).
- Shivra embed URLs are **not playable in-browser** (WCOStream CSP `frame-ancestors` + referer-gated 403; confirmed in Chromium). Platform must handle this — direct-media resolution or exclude embed sources from browser-visible chains.
- Miruro pipe is Cloudflare-protected; not deployable on datacenter/Vercel IPs.
- MovieBox uses cookie sessions + signCookie fallback chains (up to 5 upstream calls per stream).
- Existing sync scheduler only covers `consumet` + `anivexa` adapters; Miruro/Kuhi/Shivra lack sync adapters.
- Root `package.json` workspaces model is Node-only; Python sidecars use dedicated scripts (not npm workspaces).

---

## Resolved Architectural Decisions

All five decisions below are resolved and incorporated consistently throughout this plan.

| # | Decision | Resolution | Rationale |
|---|----------|-----------|-----------|
| 1 | Platform runtime | **Python FastAPI** | 4 of 5 sidecar providers already run Python FastAPI; Python scraping stack (httpx/BeautifulSoup/lxml) already in use; runtime does not restrict provider technologies since protocol independence lives in the adapter framework |
| 2 | Registry storage | **Existing PostgreSQL instance**; dedicated schema + separate restricted role + encryption at rest | Reuses existing DB infrastructure; Redis used only for cache/rate-limit/temp state; aggregator owns tables independently via dedicated schema and migrations |
| 3 | Shivra embed handling | **Direct-media aggregation only**; embed-only sources preserved separately with `isEmbed=true` + "embed-only" classification; no iframe proxying; consumer controls rendering; embed-only never reported as verified direct-media availability | WCOStream embed pages block cross-origin framing (CSP `frame-ancestors` + referer-gated 403; confirmed in Chromium) |
| 4 | Sync scheduler integration | **Read-only visibility**; backend retains exclusive sync ownership; no competing scheduler/worker/SyncJob writes; aggregator independently manages provider health/circuit breakers/rate limits/routing; failure isolation guaranteed | Backend already runs SyncScheduler+SyncWorker with Redis locks and SyncJob table; duplicating would create job races and violate "avoid duplicate infrastructure" |
| 5 | Platform port | **`8006`**, configurable via environment variable; Docker Compose uses `expose` (not `ports`); internal Compose network only; no host/public exposure; backend and frontend reach aggregator via internal service networking; startup port-conflict detection included | No other service uses 8006; expose-only keeps platform reachable internally without host exposure |

---

## Target Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                   UNIFIED API AGGREGATION & MANAGEMENT PLATFORM          │
│                      (new service: apps/api-aggregator/, FastAPI)        │
│                      Port: 8006 (env-configurable; expose-only in Compose)│
└─────────────────────┬────────────────────────────────────────────────────┘
                      │
    ┌─────────────────┴─────────────────┐
    ▼                                   ▼
┌──────────────┐              ┌──────────────────┐
│   Registry   │              │   Management     │
│   & Discovery│              │   API (JWT-auth) │
│  providers,  │              │  CRUD providers, │
│  endpoints,  │              │  config, secrets │
│  auth, health│              │  health dashboard│
│  routing)   │              └──────────────────┘
└──────────────┘                                   │
         │                                         │
         ▼                                         ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  Adapter Framework (protocol-independent)                                │
│  REST • GraphQL • HTML scrape • Custom pipe (Miruro) • WebSocket        │
│  Each adapter: fetch, normalize, healthCheck, getConfig, getAuth        │
└─────────────────────┬────────────────────────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  Orchestration Engine                                                   │
│  • Health monitoring + circuit breakers per provider                    │
│  • Rate-limit tracking & concurrency controls                           │
│  • Intelligent routing & failover (provider priority + cost/latency)    │
│  • Read-only sync job visibility via backend endpoints                  │
└─────────────────────┬────────────────────────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  Aggregation Engine                                                     │
│  • Concurrent fan-out with per-provider timeout                         │
│  • Merge strategies: union / first-success / priority-merge             │
│  • Per-field source attribution + conflict resolution (provider priority)│
│  • Partial results when subset of providers fail                        │
│  • Unified response contract                                            │
└─────────────────────┬────────────────────────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  Caching • Secrets (encrypted at rest) • Observability (metrics/traces)│
└─────────────────────┬────────────────────────────────────────────────────┘
                      │ calls existing services via their current APIs
                      ▼ (read-only integration; no modification)
┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│  Anime       │ │  Shivra      │ │  Miruro      │ │  MovieBox    │ │  AniList     │
│  Backend     │ │  (WCO dub)   │ │  (pipe+CF)   │ │  (movies)    │ │  (GraphQL)   │
│  (port 3000) │ │  (port 8005) │ │  (port 8001) │ │  (port 8002) │ │  (external)  │
└──────────────┘ └──────────────┘ └──────────────┘ └──────────────┘ └──────────────┘
```

---

## Component Specifications

### 1. Central API Registry & Discovery
- Provider registry: id, name, base URL, protocol, auth type, secret ref, capabilities (dub/sub/movie/metadata), priority, enabled flag, health status, last checked
- Endpoint registry: provider id, path, method, request/response schema, rate limit, timeout
- Auto-discovery: on startup, poll existing service `/health` endpoints to register discovered services (anime backend, shivra, kuhi, miruro, moviebox, anilist)
- Dynamic registration: management API supports add/update/remove providers at runtime (no restart required)
- Storage: existing backend PostgreSQL instance, dedicated schema (`api_aggregator`), independently managed migrations, separate restricted database role

### 2. Modular, Protocol-Independent Adapter Framework
- Base adapter interface: `fetch(request)`, `normalize(response)`, `healthCheck()`, `getConfig()`, `getAuth()`
- Built-in adapters: REST/JSON, GraphQL (AniList), HTML scrape (WCOStream), custom pipe (Miruro), cookie-session (MovieBox)
- Adapter selection by provider config.protocol
- Each adapter is independently testable and replaceable

### 3. Aggregation Engine
- Request model: `providerIds?: string[]`, `strategy: 'union' | 'first-success' | 'priority-merge'`, `timeoutMs`, `allowPartial: boolean`
- Concurrent fan-out: fire all selected providers in parallel, respect per-provider timeout and circuit breaker state
- Merge:
  - `union`: combine all results, deduplicate by canonical key, attribute each field to source provider
  - `first-success`: return first provider's successful result
  - `priority-merge`: merge by provider priority; higher-priority fields win on conflict
- Conflict resolution: per-field "source of truth" = highest-priority provider that returned the field; alternate values preserved in `_sources` metadata
- Partial results: if `allowPartial`, return successful subset with `degraded: true` and list of failed providers; otherwise error if any provider fails
- Unified response contract: `{ data, sources: [{provider, url, status, latency}], aggregatedAt, degraded, errors: [] }`

### 4. Orchestration Engine
- Health monitoring: periodic GET `/health` (or provider-specific) per registered provider; track success/failure rates, latency p95, last error
- Circuit breakers: per-provider, open after N consecutive failures, half-open after cooldown, closed on success; open circuit short-circuits aggregation calls
- Rate limiting: per-provider request budget (req/sec, req/min) tracked in Redis; 429/backoff handling; respect provider Retry-After headers
- Intelligent routing: route requests to healthy, in-circuit providers; failover to next-priority provider on failure; weight by historical latency
- Failover: automatic provider exclusion on repeated failure; re-enable on recovery
- Sync integration: read-only GET to supported backend status/health endpoints for sync job visibility; no writes to SyncJob table, no SyncWorker, no duplicate scheduler

### 5. Management API (JWT-authenticated)
- `GET /api/providers` — list registered providers with health/status
- `POST /api/providers` — register a new provider
- `GET /api/providers/:id` — provider detail + health history
- `PUT /api/providers/:id` — update config/priority/enabled
- `DELETE /api/providers/:id` — deregister
- `POST /api/providers/:id/secret` — store/update provider credential (encrypted at rest)
- `GET /api/health` — platform + all provider health summary
- `GET /api/metrics` — Prometheus-style metrics (request count, latency, error rate, circuit state)
- `POST /api/aggregate` — ad-hoc aggregation request (for testing/integration)
- `GET /api/routes` — current routing table (provider → priority + circuit state)

### 6. Auth, Authorization & Secrets
- Management API protected by platform JWT (issue via `/api/auth/login`; refresh via `/api/auth/refresh`)
- Role-based access: `admin` (full), `operator` (read + toggle enabled), `viewer` (read-only)
- Provider secrets: encrypted at rest (Fernet/AES-GCM), key from env `AGGREGATOR_SECRET_KEY`; never logged or returned in responses
- End-user calls to aggregation engine do NOT require platform JWT (public read aggregation); management mutations require JWT

### 7. Caching, Rate Limiting & Concurrency
- Response cache: per-provider + endpoint TTL cache (Redis), configurable per provider; cache key = normalized request hash
- Rate limiting: token bucket per provider + per client IP for management API
- Concurrency: max concurrent requests per provider (semaphore); queue excess with backpressure

### 8. Observability
- Structured JSON logs (provider, endpoint, latency, status, error)
- Metrics: aggregation request count, provider success/failure rate, latency p50/p95/p99, circuit breaker state changes, cache hit rate
- Distributed trace context propagation (trace_id) across fan-out calls

---

## Integration with Existing Services (read-only; no modification)

| Existing service | How platform integrates | Modified? |
|-----------------|------------------------|-----------|
| Anime backend (port 3000) | Read `/api/health` for discovery; optionally call `/api/anime/*` as a provider source; read-only sync job visibility | No |
| Frontend (port 5173) | Unchanged; may optionally consume platform aggregation endpoints via new backend routes or direct calls | No |
| Anivexa, Kuhi, Miruro, Shivra, MovieBox | Read their `/health`; call existing stream/metadata endpoints as provider sources | No |
| AniList GraphQL | Direct GraphQL calls via GraphQL adapter | No |
| Existing sync scheduler | Read sync job state via backend; do not run competing sync | No |
| PostgreSQL | Reuse existing instance; dedicated schema `api_aggregator`; separate restricted role | No (schema additions only via platform migrations) |
| Redis | Reuse existing instance; caching, rate limiting, temporary state, distributed coordination | No |

---

## Data Contracts

**Unified provider record:**
```json
{
  "id": "shivra",
  "name": "Shivra",
  "protocol": "rest",
  "baseUrl": "http://localhost:8005",
  "authType": "none",
  "capabilities": ["dub", "embed"],
  "priority": 5,
  "enabled": true,
  "health": {"status": "healthy|degraded|unhealthy", "lastChecked": "...", "latencyMs": 42, "consecutiveFailures": 0},
  "circuitBreaker": {"state": "closed|open|half-open"}
}
```

**Unified aggregation response:**
```json
{
  "data": { ...merged result... },
  "sources": [
    {"provider": "anilist", "endpoint": "/anime/20", "status": 200, "latencyMs": 120, "fields": ["title","cover"]},
    {"provider": "shivra", "endpoint": "/stream/1", "status": 200, "latencyMs": 850, "fields": ["streamUrl"], "note": "embed-only"}
  ],
  "aggregatedAt": "2026-...",
  "degraded": false,
  "errors": []
}
```

**Conflict resolution:** For field `title` returned by both anilist and shivra, value comes from higher-priority provider; the losing value is recorded in `_sources.title.alternatives`.

**StreamSource `isEmbed` handling:**
- Only `verificationLevel === 'direct_media'` sources are eligible for HLS/file player chains.
- Embed-only sources (`verificationLevel === 'embed_discovered'`) are marked `isEmbed=true` with an explicit "embed-only" classification; never reported as verified direct-media availability.
- Consumer decides whether to render in a sandboxed iframe or skip.

---

## Pre-Implementation Verification (prerequisite)

Before implementing, the implementer must verify the actual Compose configuration and active listeners rather than relying solely on the existing port inventory:
1. Confirm `docker-compose.yml` and `docker-compose.prod.yml` current port mappings and exposed ports.
2. Confirm no service is already listening on port 8006 (or whichever port is configured via env var).
3. Verify the existing PostgreSQL instance is reachable and the platform can create a dedicated schema/role.
4. Verify Redis is reachable for caching/rate limiting.

This verification is required because port inventory from discovery may be stale; active listeners could differ.

---

## Implementation Roadmap (ordered, no source modification by this agent)

1. **Platform scaffolding** — Create `apps/api-aggregator/` FastAPI workspace: `main.py`, `requirements.txt`, Dockerfile, `.env.example`, test config; add to docker-compose (expose-only port 8006, internal network).
2. **Registry models & storage** — SQLAlchemy models for Provider, Endpoint, ProviderSecret; Alembic migration against dedicated schema; separate restricted DB role; auto-discovery from existing `/health` endpoints.
3. **Adapter framework** — Base adapter class + REST, GraphQL, HTML-scrape adapters; unit tests with mocked providers.
4. **Aggregation engine** — Concurrent fan-out, merge strategies, conflict resolution, partial results, unified response contract; unit tests.
5. **Orchestration engine** — Health monitoring, circuit breakers, rate limiting, intelligent routing, failover; tests with failure injection.
6. **Management API** — Provider CRUD, secrets, health dashboard, metrics, auth (JWT + roles); integration tests against real backend/test containers.
7. **Caching & observability** — Redis response cache, structured logging, Prometheus metrics, trace propagation.
8. **Integration smoke test** — Platform successfully aggregates from at least 3 existing providers (e.g., AniList + Shivra + anime backend) in both `priority-merge` and `union` strategies; degraded mode verified when one provider is down.
9. **CI integration** — Add platform tests/lint/build to `.github/workflows/ci.yml`; add Python deps compile step.
10. **Documentation** — Provider onboarding guide, adapter authoring guide, routing/circuit-breaker tuning.

**Out of scope for Phase 1:** Modifying existing anime backend/frontend source code; replacing the existing sync scheduler; building a unified frontend UI; WCOStream embed-framing workaround (documented as a known limitation — embed sources are excluded from browser-visible chains unless direct media resolution succeeds).

---

## Measurable Success Criteria

| Metric | Target | Verification |
|--------|--------|--------------|
| Source files modified in existing services | 0 | `git diff` on existing apps/ shows no changes |
| New platform workspace created | `apps/api-aggregator/` exists with `main.py`, `requirements.txt`, Dockerfile, tests | Directory listing |
| Providers auto-discovered on startup | ≥5 existing services registered (anime backend, shivra, kuhi, miruro, moviebox, anilist) | `/api/providers` returns ≥5 entries after startup |
| Concurrent aggregation | Fan-out to ≥3 providers in parallel; total latency < max individual provider latency | Timing test |
| Merge strategies | `union`, `first-success`, `priority-merge` all produce correct merged output | Unit tests |
| Source attribution | Every field in merged result has `source.provider` | Response inspection |
| Partial results | When 1 of 3 providers fails, returns successful subset with `degraded: true` | Failure-injection test |
| Circuit breaker | Provider opens after N consecutive failures; subsequent calls short-circuit | Failure-injection test |
| Rate limiting | Per-provider req/min enforced; 429 returned when exceeded | Load test |
| Management API auth | JWT required for mutations; public read aggregation allowed | Auth test |
| CI passes | Platform lint + tests + build green in workflow | CI run |
| No duplicate infrastructure | Platform does not run its own sync scheduler competing with backend | Code review |
| Port-conflict detection | Startup fails loudly if port 8006 (or configured port) is already in use | Startup test |

---

## Remaining Risks & Unresolved Assumptions

| Risk / Assumption | Status | Impact if wrong | Mitigation |
|-------------------|--------|-----------------|------------|
| Platform port 8006 available | Unverified (see pre-implementation verification step) | Port conflict prevents startup | Env-configurable port; startup port-conflict detection |
| Backend exposes sync job status via HTTP endpoint | Assumed; not verified | Platform cannot show sync visibility | Fall back to no sync visibility; degradation is acceptable |
| Existing PostgreSQL allows schema/role creation | Assumed; not verified | Platform cannot store registry/secrets | Fall back to Redis-only (less durable) or separate DB |
| WCOStream direct-media resolution succeeds | Not guaranteed; bot gates may block from this host | Shivra dub fallback limited to embed-only | Embed-only sources preserved separately; consumer decides |
| Miruro pipe reachable from platform host | Cloudflare blocks datacenter IPs | Miruro unusable as provider | Miruro marked degraded/unhealthy; excluded from routing |

---

## Security & Ownership Boundaries

- **No existing service tables are modified.** Platform adds tables only in dedicated `api_aggregator` schema.
- **Platform does not own or run the existing sync scheduler.** Backend SyncScheduler/SyncWorker continue to own all catalog sync scheduling, execution, retries, and persistence.
- **Provider credentials encrypted at rest.** Plaintext API keys/tokens/cookies are never stored, logged, returned in API responses, or included in error messages.
- **No iframe proxying of third-party embed pages.** CSP/frame restrictions and referer protections are not bypassed.
- **Failure isolation:** Backend sync scheduler failure does not disable platform aggregation or provider management.

---

## Ecosystem Coverage

The platform covers the entire independently discovered API ecosystem:
- Internal APIs: Anime Backend, Anivexa, Kuhi, Miruro, Shivra, MovieBox
- External APIs: AniList GraphQL, WCOStream / Embed.wcostream.com
- Deprecated/untracked: services/kuhi gitlink (remote `aryaniiil/anime-api`) — discovered but not integrated (documented as out of scope)

No provider technology is excluded by the Python runtime choice — protocol independence lives in the adapter framework.

---

This plan is implementation-ready. All architectural decisions are resolved. No source code, configuration, database, or infrastructure changes are made by this plan.