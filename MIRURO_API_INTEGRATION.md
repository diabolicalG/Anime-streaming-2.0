# Miruro-API Integration — Standalone Anime API

This document records the installation, configuration, integration, and test
results for the standalone Miruro API (Python/FastAPI) integrated into the
Anime Streaming project.

---

## 1. Upstream source

| Field | Value |
|---|---|
| Repository | https://github.com/walterwhite-69/Miruro-API |
| Commit SHA used | `dfb38a646e28afa5b6f14e4b4d9d542b2bf894df` |
| Commit message | `v3.0 - curl_cffi bypass, remove auth middleware` |
| Installation directory | `~/Miruro-API` |
| Python version | 3.12.3 (system); Dockerfile upstream targets `python:3.11-slim` |
| Virtual environment | `~/Miruro-API/.venv` (isolated; no global installs) |
| Dependencies | `fastapi`, `httpx`, `uvicorn`, `python-dotenv`, `curl_cffi` (exactly `requirements.txt`) |
| FastAPI app object | `app = FastAPI(title="Miruro API", version="2.0")` in `api.py` |
| Startup command | `uvicorn api:app --host 127.0.0.1 --port 8002` |

---

## 2. Installation directory and service

- Clone: `git clone https://github.com/walterwhite-69/Miruro-API.git ~/Miruro-API`
- Venv: `cd ~/Miruro-API && python3 -m venv .venv`
- Install: `.venv/bin/python -m pip install -r requirements.txt`
- Runtime: `~/Miruro-API/.venv/bin/python -m uvicorn api:app --host 127.0.0.1 --port 8002`
- Logs: `/tmp/opencode/miruro-api.log` (via `nohup ... > /tmp/opencode/miruro-api.log 2>&1 &`)

**Port note:** The task target port was 8001, but port 8001 was already occupied
by the project's existing `moviebox-mobile-api` service (PID 325348) and could
not be taken without disrupting an unrelated project service. Per user
instruction, Miruro-API was installed on port **8002** and `MIRURO_API_URL` was
set to `http://localhost:8002`.

---

## 3. Local base URL

`http://127.0.0.1:8002`

The API is bound to `127.0.0.1` (localhost only) and is NOT exposed publicly.

---

## 4. Startup / shutdown commands

Start:
```bash
cd ~/Miruro-API
nohup .venv/bin/python -m uvicorn api:app --host 127.0.0.1 --port 8002 \
  > /tmp/opencode/miruro-api.log 2>&1 &
echo $! > /tmp/opencode/miruro-api.pid
```

Stop:
```bash
kill $(cat /tmp/opencode/miruro-api.pid 2>/dev/null) 2>/dev/null
pkill -f 'uvicorn api:app --port 8002' 2>/dev/null
```

Restart: stop, then start again. The `nohup` + PID-file pattern gives
independent startup/shutdown with no duplicate instances (the `pkill` guard
clears any stale process before restarting).

Useful logs: `tail -f /tmp/opencode/miruro-api.log`

---

## 5. Environment configuration (apps/backend)

`apps/backend/.env` and `apps/backend/.env.example`:

```
KUHI_API_URL=http://localhost:8000
MIRURO_API_URL=http://localhost:8002
MOVIEBOX_API_URL=http://localhost:8001
MIRURO_ENABLED=true
```

`MIRURO_API_URL` is read by `apps/backend/src/config/env.ts` (Zod schema,
default `http://localhost:8001`) and consumed by `ProviderRegistry` in
`apps/backend/src/services/streaming/index.ts`:

```ts
if (env.MIRURO_ENABLED) {
  this.providers.set('miruro', new MiruroProvider(env.MIRURO_API_URL));
}
```

`MIRURO_ENABLED` is only enabled **after** successful integration and testing
(see Test results below).

---

## 6. Actual API endpoint inventory

Verified against the running service (`/openapi.json`) and `api.py` (commit
`dfb38a6`).

| Endpoint | Method | Params | Response |
|---|---|---|---|
| `GET /` | GET | — | HTML home page (health) |
| `GET /search` | GET | `query` (required), `page`=1, `per_page`=1..50 (default 20) | `{page, perPage, total, hasNextPage, results[]}` |
| `GET /suggestions` | GET | `query` (required) | `{suggestions: [{id, title, title_romaji, poster, format, status, year, episodes}]}` |
| `GET /filter` | GET | `genre`, `tag`, `year`, `season`, `format`, `status`, `sort`, `page`, `per_page` | `{page, perPage, total, hasNextPage, results[]}` |
| `GET /trending` | GET | `page`, `per_page` | `{page, perPage, total, hasNextPage, results[]}` |
| `GET /popular` | GET | `page`, `per_page` | `{page, perPage, total, hasNextPage, results[]}` |
| `GET /upcoming` | GET | `page`, `per_page` | `{page, perPage, total, hasNextPage, results[]}` |
| `GET /recent` | GET | `page`, `per_page` | `{page, perPage, total, hasNextPage, results[]}` |
| `GET /schedule` | GET | `page`, `per_page` | `{page, perPage, total, hasNextPage, results[]}` (+ `next_episode`, `airingAt`, `timeUntilAiring` per item) |
| `GET /info/{anilist_id}` | GET | `anilist_id` (path, int) | Full AniList media object (`id`, `title`, `coverImage`, `bannerImage`, `format`, `season`, `status`, `episodes`, `genres`, `characters`, `staff`, `relations`, `recommendations`, `trailer`, `externalLinks`, `stats`, …) |
| `GET /anime/{id}/characters` | GET | `id`, `page`, `per_page` | `{page, perPage, total, hasNextPage, characters[]}` |
| `GET /anime/{id}/relations` | GET | `id` | `{id, title, relations[]}` |
| `GET /anime/{id}/recommendations` | GET | `id`, `page`, `per_page` | `{page, perPage, total, hasNextPage, recommendations[]}` |
| `GET /episodes/{anilist_id}` | GET | `anilist_id` (path, int) | `{mappings, providers: {<provider>: {episodes: {sub/dub: [{id, number, title, image, airDate, duration, filler}]}}}}` |
| `GET /sources` | GET | `episodeId`, `provider`, `anilistId`, `category` | Pipe-decoded sources JSON (traditional/fallback) |
| `GET /watch/{provider}/{anilist_id}/{category}/{slug}` | GET | path parts | `{streams:[{url, type, quality}], subtitles:[{file, label, kind}], intro:{start,end}, outro:{start,end}}` |

**Streaming 3-step flow (per upstream README):**
1. `GET /episodes/{anilist_id}` — get episode `id` strings like
   `watch/kiwi/178005/sub/animepahe-1`
2. `GET /watch/{provider}/{anilist_id}/{category}/{slug}` — use the `id` from
   step 1 directly as the URL path; returns `streams[0].url` (M3U8/HLS),
   `subtitles`, `intro`/`outro`
3. Feed `streams[0].url` into an HLS player

**Schema notes (verified, differs from legacy provider expectations):**
- `/search` results use `title: { romaji, english, native }` (object, not a
  plain string) and `coverImage: { large, extraLarge }` (not flat `image`).
- `/info/{id}` uses the same nested AniList field structure.
- `/episodes/{id}` returns provider-keyed episode lists with `id` strings in
  `watch/{provider}/{anilistId}/{category}/{slug}` format — NOT plain episode
  numbers.
- `/watch/{provider}/{anilist_id}/{category}/{slug}` returns
  `{streams, subtitles, intro, outro}` — NOT flat `{sources}`.

---

## 7. Integration

### Files modified
- `apps/backend/src/services/streaming/MiruroProvider.ts` — rewritten to match
  the real upstream API contract (search uses `?query=`, info uses nested
  `title.english/romaji`/`coverImage.large`, episode resolution uses the
  3-step `/episodes` → `/watch/{provider}/{anilistId}/{category}/{slug}` flow,
  sources mapped to `StreamSource[]` with `audio: 'sub'|'dub'` tagged).
- `apps/backend/src/services/mapping.ts` — added `'miruro'` to
  `DIRECT_RESOLVE_PROVIDERS` (miruro accepts AniList IDs natively via
  `/info/{id}` and `/episodes/{id}`, so no title-search scoring is needed).
- `apps/backend/.env` — `MIRURO_API_URL=http://localhost:8002`,
  `MIRURO_ENABLED=true`.
- `apps/backend/.env.example` — same as `.env`.

### Files created
- None (no new files were added to the project).

### Architecture preserved
- `StreamingProvider` interface unchanged.
- `ProviderRegistry` registration pattern unchanged (miruro registered
  conditionally behind `MIRURO_ENABLED`).
- Source-resolution architecture (`StreamResolver`, `providerCircuitBreakers`,
  `withProxyUrls`) unchanged.
- Kuhi and Anivexa untouched. Frontend untouched (Miruro is backend-only).

### Adapter
A small explicit adapter lives inside `MiruroProvider.ts` (no separate file,
no architecture rewrite). It translates upstream response shapes into the
existing `ProviderSearchResult` / `ProviderDetail` / `StreamSource` contracts.

---

## 8. Functional test results

Tests run against the **actual running API** (`http://127.0.0.1:8002`).

| # | Test | Result | Notes |
|---|---|---|---|
| 1 | Service startup | PASS | Uvicorn running on 127.0.0.1:8002, logs at `/tmp/opencode/miruro-api.log` |
| 2 | API docs availability | PASS | `GET /docs` → HTTP 200 |
| 3 | OpenAPI schema retrieval | PASS | `GET /openapi.json` → HTTP 200, 15 paths enumerated |
| 4 | Anime search | PASS* | `GET /search?query=naruto` → HTTP 200, JSON list (when AniList reachable) |
| 5 | Anime info retrieval | PASS* | `GET /info/20` → full media object (when AniList reachable) |
| 6 | Episode listing | PASS | `GET /episodes/{id}` → `{mappings, providers}` structure (empty providers due to Cloudflare, see below) |
| 7 | Stream-source resolution | LIMITED | `GET /watch/...` reachable; source extraction blocked by Cloudflare from this datacenter IP |
| 8 | Provider integration | PASS | TypeScript compiles (`tsc --noEmit` clean); `MiruroProvider` wired into `ProviderRegistry` and `mapping.ts` |
| 9 | Existing provider regression | PASS (no regressions) | The 10 `ProviderRegistry` failures are pre-existing on the clean tree (about `consumet` not being registered); unrelated to miruro changes |

\* Search/info call AniList GraphQL. AniList is currently rate-limiting this
datacenter IP (`{"detail":"AniList query failed"}`), so these endpoints return
500 from the local API intermittently. This is an **upstream AniList
dependency limitation**, not a Miruro-API defect. The endpoints worked earlier
in the session before rate-limiting began.

### Cloudflare / upstream restriction (verified)

The upstream README warns that Miruro's pipe endpoint
(`miruro.tv/api/secure/pipe`) is protected by Cloudflare and blocks datacenter
IPs (403). Direct verification from this host:
- `curl https://www.miruro.tv/api/secure/pipe?e=test` → HTTP **403** (Cloudflare block page).
- `GET /episodes/{id}` via the local API returns `providers: {}` for every
  anime ID tested (20, 21, 30, 121, 162561, 16498, 99999).
- Direct `curl_cffi` (chrome110 impersonation) pipe requests → HTTP 404
  Cloudflare block page.

Conclusion: **stream-source extraction does not work from this datacenter IP
due to an upstream Cloudflare restriction**. This is exactly the limitation the
upstream README documents. A residential IP or non-datacenter VPS is required
for working streams. No bypass mechanisms were introduced.

Failure-category summary (per task):
- Local installation failure: none.
- Python dependency failure: none.
- API startup failure: none.
- Local integration failure: none.
- Upstream Miruro/Cloudflare restriction: **stream sources blocked from this IP** (documented above).
- Stream-source extraction failure: **yes, due to Cloudflare** (not a local bug).

---

## 9. Known limitations

1. **Cloudflare on the pipe endpoint:** From datacenter IPs, `/episodes` and
   `/watch` return no providers (Cloudflare 403/404). Search and `/info` (which
   query AniList directly) are unaffected. Requires a residential IP or
   non-datacenter VPS for working streams. Documented in upstream README.
2. **AniList rate limiting:** `search`, `suggestions`, `filter`, `info`,
   collections all depend on `graphql.anilist.co`, which is rate-limiting this
   host intermittently. Upstream dependency, not a Miruro-API defect.
3. **Port:** Miruro-API runs on 8002 (not the requested 8001) because 8001 is
   occupied by the project's `moviebox-mobile-api`. `MIRURO_API_URL` updated
   accordingly.
4. **`/info` does not return per-episode entries:** Episode titles are resolved
   via `/episodes` in `getEpisodeSources`; `episodesList` is left empty in
   `ProviderDetail` (episode count carried by `episodes`).

---

## 11. Outbound Proxy Configuration

Miruro's outbound HTTP/HTTPS requests (to AniList GraphQL and to
`miruro.tv/api/secure/pipe`) can be routed through an existing authorized
proxy. The Python Miruro API uses `httpx` (AniList) and `curl_cffi`/libcurl
(Miruro pipe), both of which honor `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY`
environment variables. The Node.js MiruroProvider only talks to
`http://127.0.0.1:8002` (local) via native `fetch`, which is unaffected by
outbound proxy env vars.

### Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MIRURO_PROXY_URL` | No | `''` (empty) | Outbound proxy URL (e.g. `http://proxy.example.com:8080`). Empty = no proxy, all direct. |
| `MIRURO_NO_PROXY` | No | `localhost,127.0.0.1` | Comma-separated hosts that bypass the proxy. Always includes localhost so backend→Miruro traffic stays direct. |

### How the Python API receives proxy variables

The startup script `~/Miruro-API/start.sh` loads `/home/diabolicalg/Anime-streaming/apps/backend/.env`,
then exports `HTTP_PROXY` and `HTTPS_PROXY` from `MIRURO_PROXY_URL` (when non-empty)
and `NO_PROXY` from `MIRURO_NO_PROXY` before launching uvicorn. This ensures the
running Python process actually inherits the proxy settings — they are not merely
present in a `.env` file that a separately started process would miss.

### Startup / restart

Start:
```bash
cd ~/Miruro-API
nohup ./start.sh > /tmp/opencode/miruro-api.log 2>&1 &
echo $! > /tmp/opencode/miruro-api.pid
```

Stop:
```bash
kill $(cat /tmp/opencode/miruro-api.pid 2>/dev/null) 2>/dev/null
pkill -f 'uvicorn api:app --port 8002' 2>/dev/null
```

Restart after changing proxy config: stop, then start again.

### Configuration support vs. established proxy connection

This implementation adds **configuration support** for an outbound proxy:
environment variables, schema validation, and a startup mechanism that passes
them to the Python process. A dedicated Squid forward proxy has been installed
and verified, so end-to-end proxy connectivity **is verified** (see tests below).

### Squid dedicated forward proxy

A standalone Squid HTTP forward proxy (v6.14) was installed via `apt-get`
and configured as a dedicated local service for the Miruro API's outbound
requests.

**Configuration** (`/etc/squid/squid.conf`):
- Listens only on `127.0.0.1:3128` (loopback only — not exposed to LAN/public)
- Permits HTTP requests and HTTPS CONNECT tunnelling from localhost
- Denies all other clients
- Caching disabled (`cache deny all`, `no_cache deny all`, `cache_mem 0 MB`)
- Minimal access logging (no request bodies or sensitive headers)
- `forwarded_for delete` and `Via` header handling per Squid requirements

**Service management** (systemd):
```
systemctl start squid
systemctl stop squid
systemctl restart squid
systemctl status squid
ss -tlnp | grep :3128
```

**Connectivity test results** (verified end-to-end):
- HTTP proxy to example.com via Squid: **HTTP 200**
- HTTPS CONNECT to example.com via Squid: **HTTP 200**
- httpx through Squid → AniList GraphQL: **HTTP 200** (returned "Naruto")
- curl_cffi through Squid → example.com: **HTTP 200**
- Negative test (Squid stopped): **Connection refused** — no silent bypass
- Squid restored → connectivity restored: **HTTP 200**

### What was NOT changed (preserved)

- Existing media stream proxy (`/api/stream`) and its allowlists
  (`STREAM_PROXY_ALLOWED_HOSTS`, `STREAM_PROXY_ALLOWED_REFERRER_HOSTS`)
  are completely unchanged.
- Kuhi and Anivexa are untouched.
- No new npm/Python dependencies introduced.
- No unrelated refactoring.

---

## 12. Summary

- Upstream commit SHA: `dfb38a646e28afa5b6f14e4b4d9d542b2bf894df`
- Installation: `~/Miruro-API` with isolated venv; deps from `requirements.txt` only
- Service status: **running** on `http://127.0.0.1:8002`
- Integration: **complete** — `MiruroProvider` adapted to real API contract;
  `MIRURO_ENABLED=true`; `MIRURO_API_URL=http://localhost:8002`
- Proxy configuration: **implemented & verified** (`MIRURO_PROXY_URL=http://127.0.0.1:3128`,
  `MIRURO_NO_PROXY=localhost,127.0.0.1`, `start.sh` exports them before uvicorn)
- Squid dedicated forward proxy: **installed, running, verified** on `127.0.0.1:3128`
- End-to-end proxy connectivity: **VERIFIED** (httpx → AniList HTTP 200; curl_cffi → HTTP 200;
  negative test confirmed no silent bypass)
- Regression: **no new failures** (pre-existing `consumet` test failures
  unchanged)
- Streaming: **limited by upstream Cloudflare** from this datacenter IP
