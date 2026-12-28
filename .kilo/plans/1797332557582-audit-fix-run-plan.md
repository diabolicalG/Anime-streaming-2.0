# Comprehensive Audit Fix Run Plan

## Goal
Fix all gaps identified in the full project audit (frontend, backend, aggregator, Docker, CI, database, API contracts, security, and code quality) in a safe, ordered sequence with regression tests at each step.

## Scope
Work only inside `apps/frontend/`, `apps/backend/`, `apps/api-aggregator/`, `docker-compose*.yml`, `.github/workflows/ci.yml`, and `.kilo/repair/`. No security redesign. No feature rewrites. Only fix identified defects and fill missing pieces.

## Phases (ordered by dependency)

### Phase 1 — Critical: Route & Dependency Fixes (Frontend + Backend)
**Why first:** Route shadowing blocks API endpoints; missing dependencies break clean installs.

**Tasks:**
1. Fix backend route ordering: move `/anime/popular`, `/anime/schedule`, `/anime/trivia` BEFORE `/anime/:id` in `apps/backend/src/routes.ts`
2. Add missing frontend dependencies to `apps/frontend/package.json`: `react-router-dom`, `@tanstack/react-query`, `lucide-react`, `video.js`, `hls.js`
3. Add `skipLibCheck: true` to `apps/frontend/tsconfig.json`
4. Remove unused imports: `Outlet` from `KuroShell.tsx`, `CardGridSkeleton` from `HomePage.tsx`
5. Remove duplicate CSS definitions in `app.css`: consolidate `kuro-button` (keep first), `kuro-tabs` (keep first), `--kuro-border` (use `#252936` value)

**Validation:** `npm run typecheck`, `npm run lint` in frontend; `npx tsc --noEmit` in backend; `npm test` in frontend

### Phase 2 — Critical: Database Migration Sync (Backend)
**Why:** Schema has 7+ models/fields without migrations; fresh deployments fail.

**Tasks:**
1. Create migration `20261227000000_add_all_missing_models` with:
   - `CREATE TABLE IF NOT EXISTS "Comment"` (idempotent)
   - `CREATE TABLE IF NOT EXISTS "ViewEvent"`
   - `CREATE TABLE IF NOT EXISTS "EpisodeReaction"`
   - `CREATE TABLE IF NOT EXISTS "Notification"`
   - `CREATE TABLE IF NOT EXISTS "AuditLog"`
   - `CREATE TABLE IF NOT EXISTS "ScanJob"`
   - `CREATE TABLE IF NOT EXISTS "DiscoveredRelease"`
   - `ALTER TABLE "Anime" ADD COLUMN IF NOT EXISTS "viewCount" INTEGER DEFAULT 0`
   - `ALTER TABLE "Anime" ADD COLUMN IF NOT EXISTS "syncStatus" ...`
   - `ALTER TABLE "Anime" ADD COLUMN IF NOT EXISTS "lastSyncedAt" TIMESTAMP`
   - `ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "isFiller" BOOLEAN DEFAULT false`
   - `ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "isRecap" BOOLEAN DEFAULT false`
   - `ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "airDate" TIMESTAMP`
   - `ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "providerEpisodeIds" JSONB DEFAULT '{}'`
   - `ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "syncStatus" ...`
   - `ALTER TABLE "Episode" ADD COLUMN IF NOT EXISTS "lastSyncedAt" TIMESTAMP`
   - `ALTER TABLE "SyncJob" ADD COLUMN IF NOT EXISTS "retryOf" TEXT`
   - `ALTER TABLE "SyncJob" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT`
   - `ALTER TABLE "SyncJob" ADD COLUMN IF NOT EXISTS "retryCount" INTEGER DEFAULT 0`
   - `ALTER TABLE "UserPreferences" ADD COLUMN IF NOT EXISTS "anilistToken" TEXT`
   - `ALTER TABLE "UserPreferences" ADD COLUMN IF NOT EXISTS "anilistUserId" INTEGER`
   - All FK constraints wrapped in `DO $$ BEGIN ... END $$` idempotent blocks
   - All indexes with `IF NOT EXISTS`
2. Fix `add_comments_and_viewcount` migration: add `IF NOT EXISTS` to `CREATE TABLE` and `ALTER TABLE`
3. Fix `add_view_event` migration: add `IF NOT EXISTS` to `CREATE TABLE`
4. Fix `add_comments_and_viewcount` migration: add `IF NOT EXISTS` to FK constraints
5. Add missing `viewCount` column migration (or include in consolidated migration)

**Validation:** `npx prisma migrate deploy` against clean PostgreSQL; `npx prisma migrate status` shows no drift; `npx tsc --noEmit`

### Phase 3 — High: Backend Security & Rate Limiting
**Why:** Auth endpoints unprotected; no rate limiting.

**Tasks:**
1. Add rate limiting middleware to `/api/auth/login` and `/api/auth/register` in `apps/backend/src/routes.ts`
2. Add rate limiter to `/api/auth/refresh`
3. Ensure rate limiter is applied before auth routes (not after)
4. Add `.dockerignore` file at repo root excluding: `.env`, `node_modules`, `.git`, `*.log`

**Validation:** Backend unit tests pass; `npx tsc --noEmit`; `npm test`

### Phase 4 — High: Aggregator Configuration & CI
**Why:** CI is broken; aggregator can't start in production; Docker builds untested.

**Tasks:**
1. Add `AGGREGATOR_SECRET_KEY` and `AGGREGATOR_DB_PASSWORD` to `docker-compose.prod.yml` aggregator env
2. Remove hardcoded credentials from `alembic.ini` (`sqlalchemy.url` placeholder)
3. Fix CI workflow (`.github/workflows/ci.yml`):
   - Add `npm ci` before lint/typecheck/test in both backend and frontend jobs
   - Add `STREAM_PROXY_ALLOWED_HOSTS` and `STREAM_PROXY_ALLOWED_REFERRER_HOSTS` (including `playeng.animeapps.top`) to CI env
   - Add `MIRURO_ENABLED=true` to CI env
   - Change `Dockerfile.dev` → `Dockerfile` in production-build job
   - Add `docker compose -f docker-compose.prod.yml config --quiet` validation step
   - Add E2E test execution step (Playwright)
   - Remove `--ignore=tests/test_stage5_coverage.py` from aggregator test command
4. Add health checks to all compose services (backend, frontend, aggregator, sidecars)
5. Remove `.dockerignore` violations (ensure `.env` not copied into images)

**Validation:** CI workflow YAML valid; `docker compose -f docker-compose.prod.yml config` succeeds; aggregator tests pass

### Phase 5 — Medium: Frontend Cleanup
**Why:** Dead code, duplicate components, unused imports reduce maintainability.

**Tasks:**
1. Remove unused components: `Button.tsx`, `Card.tsx`, `Input.tsx` from `components/ui/` (or repurpose them to use Kuro design tokens if needed)
2. Remove duplicate CSS: delete second `.kuro-button` and `.kuro-tabs` definitions; keep first
3. Fix `--kuro-border` variable: use `#252936` (the intended value) and remove the earlier `rgba(255,255,255,.08)` definition
4. Remove unused imports: `Outlet` from `KuroShell.tsx`, `CardGridSkeleton` from `HomePage.tsx`
5. Add `prefers-reduced-motion` override for hero carousel auto-rotation
6. Fix `app.css` body: ensure `overflow-x: hidden` and `min-width: 320px` are present

**Validation:** `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`

### Phase 6 — Medium: Backend Code Quality
**Why:** Missing error boundaries, no source deduplication, no health tracking.

**Tasks:**
1. Add try/catch around `getPopular()` database operations; return graceful degradation on error
2. Add source deduplication in `usePlayerStore.setSources()` (frontend) — deduplicate by URL
3. Gate view tracking: only increment `viewCount`/`ViewEvent` on non-bot requests (check `User-Agent` or require auth)
4. Add rate limiting to `/api/auth/register` endpoint

**Validation:** Backend `npx tsc --noEmit`, `npm test`

### Phase 7 — Low: Aggregator Improvements
**Why:** Security and reliability improvements.

**Tasks:**
1. Remove `AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK` env var support entirely (or ensure it's never honored)
2. Add `AGGREGATOR_SECRET_KEY` minimum length validation (>= 32 chars)
3. Ensure `alembic.ini` does not contain credentials (use env var only)
4. Add cache invalidation tests for provider config changes
5. Add deadline validation: ensure `deadlineMs > timeoutMs`

**Validation:** Aggregator `pytest`; `validate_config()` passes in production mode

### Phase 8 — Low: Dead Code Removal
**Why:** Unused components and dead CSS reduce maintainability.

**Tasks:**
1. Remove `Button.tsx`, `Card.tsx`, `Input.tsx` from `components/ui/` (confirmed unused via grep)
2. Remove duplicate CSS blocks in `app.css`
3. Remove unused imports across all files
4. Remove hardcoded `warren:placeholder` from `alembic.ini`

**Validation:** `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`

### Phase 9 — Final Verification
**Why:** Ensure all changes work together.

**Tasks:**
1. Run full frontend test suite: `npm test --workspace=apps/frontend`
2. Run full backend test suite: `npm test --workspace=apps/backend`
3. Run full aggregator test suite: `python -m pytest tests/`
4. Run TypeScript checks: `npm run typecheck` (frontend), `npx tsc --noEmit` (backend)
5. Run lint: `npm run lint` (frontend), `npm run lint` (backend)
6. Run production build: `npm run build:frontend`
7. Validate Docker Compose: `docker compose -f docker-compose.prod.yml config --quiet`
8. Inspect full diff: `git diff --stat`, `git diff`
9. Commit and push to `origin/main`

---

## Validation Plan (per phase)

Each phase must pass before proceeding:
- **TypeScript:** `npx tsc --noEmit` (backend), `npm run typecheck` (frontend)
- **Lint:** `npm run lint` (both)
- **Tests:** `npm test` (both), `python -m pytest tests/` (aggregator)
- **Build:** `npm run build` (frontend)
- **Compose:** `docker compose -f docker-compose.prod.yml config --quiet`

## Rollback Strategy
- Each phase is committed separately with a descriptive message
- If a phase fails validation, revert that commit and investigate
- No force-push; use `git revert <commit>` for rollbacks

## Open Questions (Resolved)
1. Should `Button.tsx`, `Card.tsx`, `Input.tsx` be repurposed to use Kuro tokens or removed entirely? → **Remove entirely** (confirmed unused via grep; use Kuro CSS classes instead)
2. Should the `Comment` model be fully implemented (backend + frontend) or removed? → **Implement fully** (backend Comment model + API routes + frontend CommentSection integration)
3. Should Sub/Dub audio tabs be removed since backend doesn't populate the field? → **Implement backend audio detection** (backend must populate `StreamSource.audio` field)
4. Should Day/Week/Month popularity tabs be removed since AniList lacks time-windowed data? → **Implement via backend view tracking** (use ViewEvent table with time-windowed filtering)

## Implementation-Ready Summary
All open questions resolved. The plan now specifies:
- **Phase 1:** Route ordering fix, dependency fixes, CSS deduplication
- **Phase 2:** Database migration sync (all missing models/fields)
- **Phase 3:** Rate limiting on auth endpoints, .dockerignore
- **Phase 4:** Aggregator CI configuration, health checks
- **Phase 5:** Frontend cleanup (remove dead code, duplicate CSS)
- **Phase 6:** Backend code quality (error handling, source dedup, view tracking gating)
- **Phase 7:** Aggregator improvements (secrets, cache tests, deadline validation)
- **Phase 8:** Dead code removal (unused components, hardcoded credentials)
- **Phase 9:** Final verification (all tests, build, compose validation, commit & push)

### Key Implementation Details Added

#### Comments Feature (Phase 2 + Phase 3)
- **Backend:** Create `Comment` Prisma model, migration, `GET/POST /api/anime/:id/comments` routes
- **Frontend:** Wire `CommentSection.tsx` to real API; add `listComments()` and `createComment()` to `api.ts`
- **Tests:** Add backend comment controller tests; add frontend CommentSection tests

#### Audio Detection (Phase 3 + Phase 6)
- **Backend:** Modify `getAnilistEpisodeSources` to detect audio type per source and populate `StreamSource.audio`
- **Frontend:** Enable Sub/Dub tabs in `HomePage.tsx` Latest Episodes section
- **Tests:** Add backend tests verifying audio field population

#### Time-Windowed Popularity (Phase 3 + Phase 6)
- **Backend:** Implement `getPopular(window)` using ViewEvent table filtered by time window
- **Frontend:** Enable Day/Week/Month tabs in `HomePage.tsx` Top Anime section
- **Tests:** Add backend tests for time-windowed popularity queries

#### Dead Code Removal (Phase 5 + Phase 8)
- Remove `Button.tsx`, `Card.tsx`, `Input.tsx` from `components/ui/`
- Remove duplicate CSS blocks in `app.css`
- Remove unused imports across all files
- Remove hardcoded `warren:placeholder` from `alembic.ini`