# Shivra API 0.2.0 — Modification Report

## Scope

This release is a targeted hardening pass over the supplied `shivra.zip` source.
Existing route paths and the standard `{success, data, error}` response envelope
were retained. No live provider behaviour or playback success is claimed.

## Changes made

### Data correctness
- Preserved AniList and MAL identifiers as separate `anilistId` and `malId` fields.
- Retained the legacy `id` field, preferring MAL ID and falling back to AniList ID.
- Added `id_type=auto|mal|anilist` to anime-detail and episode endpoints. `auto`
  preserves legacy MAL-first lookup.
- Mapped the actual AniList banner image rather than substituting cover artwork.
- Removed fabricated creation/update timestamps.
- Removed the invented 24-minute default for episodes with unknown duration.
- Unknown status/type values now remain explicit (`unknown`); cancelled/hiatus
  statuses and TV-short format receive explicit mappings.
- Airing-day grouping now uses `SCHEDULE_TIMEZONE` and omits entries with unknown
  airing timestamps rather than incorrectly assigning them to Monday.

### Upstream reliability and resource management
- AniList and WCO HTTP clients are reusable and have bounded connection pools.
- Clients are started and closed through FastAPI application lifespan.
- AniList cache now has a maximum entry count, LRU eviction and defensive copies.
- AniList genre and schedule errors now propagate instead of becoming successful
  empty responses.
- Anime and episode lookups no longer swallow network errors while attempting
  identifier fallback.

### Streaming and URL handling
- Stream quality and episode number are validated.
- External URL parsing accepts only HTTP(S) destinations and rejects localhost,
  `.local`, and literal non-public IP destinations.
- Stream results now expose `verificationLevel`.
- The API explicitly documents that `verified=true` means URL extraction only;
  it does not mean actual playback has been verified.
- Guessed fallback URLs continue to be rejected as successful API results.

### API and deployment
- Pagination and search input limits are constrained.
- CORS origins are configurable through `CORS_ORIGINS`.
- Request validation errors use a stable, non-leaky error message.
- Unexpected exceptions are logged server-side without exposing internal details.
- Docker runtime uses a non-root account.
- Docker Compose passes explicit environment variables and works with or without a local `.env` file (Compose automatically uses `.env` for interpolation).
- Added `.dockerignore`, `tzdata`, updated configuration examples and documentation.

## Validation

- `python -m compileall -q .`: passed.
- `python -m pytest -q`: **20 passed**.
- FastAPI OpenAPI generation: passed; 9 routes registered.
- Docker Compose validation/build: not run because Docker is not installed in
  the execution environment.
- Live AniList/WCO integration: not run.
- Actual Android/browser playback: not verified.

## Known limitations retained

1. WCO title-to-slug construction remains heuristic and may fail for alternate
   titles, season naming, specials or provider catalogue differences.
2. An extracted iframe URL is not necessarily a direct HLS/MP4 source.
3. No actual playback verification, player compatibility test, provider failover,
   multi-provider registry or stream-health monitoring has been implemented.
4. Metadata cache is in-memory and per-process; it is not shared between workers.
5. Anime `auto` ID lookup remains MAL-first for backward compatibility. Callers
   that know the identifier namespace should set `id_type` explicitly.
6. The health endpoint checks upstream reachability; it is not a full synthetic
   playback readiness check.
7. Docker image build and deployment remain unverified until run in an environment
   with Docker/Compose installed.

## Upgrade notes

- Existing API paths and envelope remain compatible.
- New fields `malId`, `anilistId`, and `verificationLevel` are additive.
- `duration`, `createdAt`, and `updatedAt` may now be `null` when upstream data
  does not provide them. Consumers must not assume these fields are always set.
- `status` and `type` may now be `unknown` instead of receiving fabricated defaults.
- Configure `CORS_ORIGINS` to the actual frontend origin(s) before public deployment.
