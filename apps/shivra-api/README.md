# ShivraAPI

Standalone anime metadata and stream resolver. Metadata comes from the **AniList**
GraphQL API; video streams are scraped from **WCOStream**. ShivraAPI exposes a
single, standardized JSON envelope so callers (the Samren gateway and frontend)
do not need to know about either upstream.

## Architecture

```
Client
  -> ShivraAPI (FastAPI, port 8005)
       -> AniList GraphQL API  (metadata: search, detail, episodes, genres, schedule, top)
       -> WCOStream            (video stream URLs)
```

- **Metadata provider:** AniList (`https://graphql.anilist.co`).
- **Stream provider:** WCOStream (`https://www.wcostream.tv`).
- **Caching:** in-memory, 1 hour TTL for metadata responses.
- **No Jikan / MyAnimeList dependency.**

## Standardized envelope

Every response uses:

```json
{"success": true, "data": <payload>, "error": null}
```

On failure:

```json
{"success": false, "data": null, "error": "<message>"}
```

HTTP status codes are preserved where meaningful: `404` (not found / unverified
stream), `422` (validation), `503` (upstream unavailable), `504` (upstream
timeout), `502` (other upstream error), `500` (internal error).

### Stream extraction semantics

`GET /anime/{id}/stream/{episode}` returns `verified: true` only when a URL
was extracted from the provider page. The accompanying `verificationLevel`
is currently `embed_discovered`. This is **not** proof that the correct episode
was identified, that the embedded player loads, or that media playback works.
Guessed fallback URLs are never returned as successful results.

## Endpoints

### `GET /health`

```bash
curl -s http://localhost:8005/health
```

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "service": "shivra-api",
    "checks": {"anilist": "ok", "wco": "ok"}
  },
  "error": null,
  "status": "ok",
  "service": "shivra-api"
}
```

### `GET /search?q={query}`

```bash
curl -s "http://localhost:8005/search?q=Naruto&limit=2"
```

```json
{
  "success": true,
  "data": {
    "animes": [
      {
        "id": "20",
        "title": "NARUTO",
        "nativeTitle": "NARUTO -ナルト-",
        "description": "...",
        "coverImage": "https://s4.anilist.co/.../bx20-...jpg",
        "bannerImage": "https://s4.anilist.co/.../bx20-...jpg",
        "rating": 8.0,
        "status": "completed",
        "type": "tv",
        "episodes": 220,
        "duration": 23,
        "year": 2002,
        "season": "fall",
        "genres": [{"id": "Action", "name": "Action", "description": null}],
        "studios": [{"id": "1", "name": "Studio Pierrot", "logo": null, "url": null}],
        "tags": [],
        "source": "MANGA",
        "trailer": null,
        "createdAt": "...",
        "updatedAt": "..."
      }
    ],
    "total": 1,
    "page": 1,
    "hasNext": false
  },
  "error": null
}
```

### `GET /anime/{id}`

```bash
curl -s http://localhost:8005/anime/20
```

```json
{
  "success": true,
  "data": {
    "id": "20",
    "title": "NARUTO",
    "nativeTitle": "NARUTO -ナルト-",
    "description": "...",
    "coverImage": "https://s4.anilist.co/.../bx20-...jpg",
    "bannerImage": "https://s4.anilist.co/.../bx20-...jpg",
    "rating": 8.0,
    "status": "completed",
    "type": "tv",
    "episodes": 220,
    "duration": 23,
    "year": 2002,
    "season": "fall",
    "genres": [{"id": "Action", "name": "Action", "description": null}],
    "studios": [{"id": "1", "name": "Studio Pierrot", "logo": null, "url": null}],
    "tags": [],
    "source": "MANGA",
    "trailer": null,
    "createdAt": "...",
    "updatedAt": "..."
  },
  "error": null
}
```

### `GET /anime/{id}/episodes`

```bash
curl -s http://localhost:8005/anime/20/episodes
```

```json
{
  "success": true,
  "data": [
    {
      "id": "1",
      "animeId": "20",
      "number": 1,
      "title": "Episode 1 - Enter: Naruto Uzumaki!",
      "description": null,
      "thumbnail": "https://...",
      "duration": 24,
      "isFiller": false,
      "isPreview": false,
      "airDate": null,
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "error": null
}
```

### `GET /anime/{id}/stream/{episode}`

```bash
curl -s http://localhost:8005/anime/20/stream/1
```

```json
{
  "success": true,
  "data": {
    "streamUrl": "https://embed.wcostream.com/inc/embed/index.php?file=...&embed=neptun",
    "verified": true,
    "quality": "1080p",
    "animeId": "20",
    "episode": 1
  },
  "error": null
}
```

Unverified / missing stream:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8005/anime/99999999/stream/1
# 404
# {"success": false, "data": null, "error": "Stream not found or unverified"}
```

## Running locally (venv)

```bash
cd services/shivra-api
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --host 0.0.0.0 --port 8005 --reload
```

Health check:

```bash
curl -s http://localhost:8005/health
```

## Running with Docker

```bash
cd services/shivra-api
cp .env.example .env
docker compose up --build
```

The container exposes port `8005` and loads variables from `.env`.

## Tests

```bash
cd services/shivra-api
python3 -m pytest tests/ -q
```

The 20 automated contract and regression tests are deterministic and do not require
live upstream access.

## Configuration

See `.env.example` for every supported variable:

- `ANILIST_URL` — AniList GraphQL endpoint (default `https://graphql.anilist.co`)
- `ANILIST_TIMEOUT` — request timeout seconds (default `30.0`)
- `ANILIST_CACHE_TTL` — metadata cache TTL seconds (default `3600.0`)
- `WCO_BASE_URL` — WCOStream base URL (default `https://www.wcostream.tv`)
- `WCO_TIMEOUT` — scrape timeout seconds (default `15.0`)
- `PORT` — listen port (default `8005`)
- `HOST` — bind host (default `0.0.0.0`)
- `LOG_LEVEL` — Python logging level (default `INFO`)
- `CORS_ORIGINS` — comma-separated browser-origin allowlist (default `*` for compatibility)
- `SCHEDULE_TIMEZONE` — timezone used to group airing days (default `UTC`; sample uses `Africa/Nairobi`)


## Reliability and compatibility notes (0.2.0)

- Existing endpoint paths and the `{success, data, error}` envelope are retained.
- Anime objects now expose both `malId` and `anilistId`; `id` remains the MAL ID when
  available and falls back to the AniList ID for compatibility.
- Unknown timestamps and episode durations remain `null`; the API no longer invents them.
- AniList upstream errors from genres and schedule are propagated to the API layer rather
  than being represented as successful empty results.
- The in-memory cache is bounded and returns defensive copies. It is process-local and is
  not shared between multiple workers or containers.
- HTTP clients are reused during the application lifespan for connection pooling.
- `SCHEDULE_TIMEZONE` controls schedule weekday grouping (default in the sample config:
  `Africa/Nairobi`).
- Stream `verified` means an embed/media URL was extracted from the provider page. It does
  **not** prove that the embed plays, that the episode identity is correct, or that the
  media can be decoded. `verificationLevel` makes this limitation explicit.
- WCO title-to-slug lookup remains heuristic and the provider may change its HTML or URL
  conventions. No actual playback compatibility is claimed.
- Set `CORS_ORIGINS` to a comma-separated allowlist for deployment instead of `*`.

Run tests with:

```bash
python -m pytest -q
```

- `/anime/{id}` and `/anime/{id}/episodes` accept `?id_type=auto|mal|anilist`.
  `auto` preserves the legacy MAL-first lookup. Integrations that know their ID
  namespace should pass `id_type=anilist` or `id_type=mal` to avoid collisions.
