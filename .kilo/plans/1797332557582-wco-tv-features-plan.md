# WCO.TV Feature Analysis & Implementation Plan

## Scope Decision
All high + medium priority items EXCEPT: Cartoons (skip), Premium tier (skip), Slug-based URLs (skip), Episode Search (skip).

## User Decisions (Resolved)
1. **Cartoon support**: Skip — focus on anime only
2. **Premium tier**: Skip — no ad system exists yet
3. **Slug-based URLs**: Keep current `/watch/:anilistId/:episode` URLs
4. **Status page**: Public (no auth required)
5. **Episode Search**: Skip — anime-only search
6. **Genre browsing page**: Add dedicated /genres page
7. **A-Z browse**: Enhance to show anime grid per letter
8. **Genre tag cloud**: Add to Browse page
9. **Season Final markers**: Add badge to last episode
10. **Episode quality indicators**: Add quality badges
11. **Recent releases by audio type**: Add All/Sub/Dub tabs
12. **Service status page**: Add public /status page

## Implementation Checklist (11 items)

### Item 1: Service Status Page
- **New file:** `apps/frontend/src/pages/StatusPage.tsx`
- **Route:** Add `/status` to `App.tsx` (public, no auth)
- **Components:** Reuse `PageEmpty`, `PageError`, `Skeleton`, `SectionHead`
- **Data:** `fetchAggregatorStatus()` from `api.ts`, backend `/health`, `anilistApi` health check
- **Backend:** Verify `/health` endpoint returns status. Add provider health endpoint if not exists.
- **CSS:** Add status page styles to `app.css`
- **Nav:** Add link in KuroShell footer or settings page

### Item 2: Genre Browsing Page
- **New file:** `apps/frontend/src/pages/GenresPage.tsx`
- **Route:** Add `/genres` to `App.tsx`
- **Components:** Genre grid, each linking to `/browse?genre=Comedy`
- **Data:** Static genre list (20+ genres from existing BrowsePage)
- **CSS:** Add genre grid styles

### Item 3: Season Final Markers
- **Modify:** `apps/frontend/src/pages/AnimeDetailPage.tsx` episode list
- **Modify:** `apps/frontend/src/pages/WatchPage.tsx` episode list
- **Add:** "Season Final" badge when `episode.number === anime.episodes`
- **Data model note:** Each AniList media entry represents one season. The `episodes` field is the total for that season. So `episode.number === anime.episodes` correctly identifies the last episode of that season. No season boundary detection needed — AniList already scopes episodes per season.
- **CSS:** Add badge style (e.g., `kuro-badge-season-final`)

### Item 4: Episode Quality Indicators
- **Modify:** `apps/frontend/src/pages/AnimeDetailPage.tsx` episode list
- **Modify:** `apps/frontend/src/pages/WatchPage.tsx` episode list
- **Add:** Generic "HD" badge on all episode cards (no per-episode source fetch)
- **Data:** No additional API calls — badge is static
- **CSS:** Add quality badge style (e.g., `kuro-badge-hd`)

### Item 5: Recent Releases by Audio Type
- **Modify:** `apps/frontend/src/pages/HomePage.tsx` Latest Episodes section
- **Add:** Tabs for All/Sub/Dub
- **Data:** Filter latest episodes by `audio` field on StreamSource
- **Note:** Depends on backend populating `StreamSource.audio` field

### Item 6: A-Z Browse Enhancement
- **Modify:** `apps/frontend/src/pages/HomePage.tsx` A-Z section
- **Add:** Clicking a letter shows anime grid for that letter
- **Data:** `anilistApi.search({ search: letter, perPage: 24 })`
- **CSS:** Add A-Z grid styles

### Item 7: Genre Tag Cloud
- **New component:** `apps/frontend/src/components/ui/GenreCloud.tsx`
- **Modify:** `apps/frontend/src/pages/BrowsePage.tsx` — add genre cloud
- **Data:** Static genre list (same as BrowsePage)
- **CSS:** Add genre cloud styles

### Item 8: Ongoing & Popular Series Sidebar
- **Modify:** `apps/frontend/src/pages/HomePage.tsx`
- **Add:** Sidebar or rail showing top 20-30 ongoing series alphabetically
- **Data:** `anilistApi.browse({ status: 'RELEASING', perPage: 30 })`
- **CSS:** Add sidebar styles

### Item 9: "No episodes match your filters" Empty State
- **Modify:** `apps/frontend/src/pages/AnimeDetailPage.tsx` episode list
- **Modify:** `apps/frontend/src/pages/WatchPage.tsx` episode list
- **Add:** Use `PageEmpty` component when filtered results are empty
- **CSS:** Already have PageEmpty styles

### Item 10: Genre Page Link from Browse
- **Modify:** `apps/frontend/src/pages/BrowsePage.tsx`
- **Add:** "Browse by Genre" link to /genres
- **CSS:** Add link styles

## Files to Modify (Estimated)

### New Files
1. `apps/frontend/src/pages/StatusPage.tsx`
2. `apps/frontend/src/pages/GenresPage.tsx`
3. `apps/frontend/src/components/ui/GenreCloud.tsx`

### Modified Files
1. `apps/frontend/src/App.tsx` — Add routes
2. `apps/frontend/src/app.css` — Add styles
3. `apps/frontend/src/pages/HomePage.tsx` — A-Z enhancement, Recent by audio, Ongoing series
4. `apps/frontend/src/pages/AnimeDetailPage.tsx` — Season Final, Quality badges, Empty state
5. `apps/frontend/src/pages/WatchPage.tsx` — Season Final, Quality badges, Empty state
6. `apps/frontend/src/pages/BrowsePage.tsx` — Genre cloud, genre page link

### Backend Changes
- Verify `/health` endpoint exists and returns proper status
- No new endpoints needed (reuse existing)

## Backend Endpoints Available (No New Endpoints Needed)

### For Status Page
- `GET /api/health` — Backend health (status: ok, timestamp)
- `GET /api/sync/status` — Sync job counts (pending, running, success, failure, partial)
- `GET /api/aggregator/status` — Aggregator health (enabled, reachable, latencyMs, service, error)
- Provider health checks are called internally by `providerRegistry` and exposed via aggregator

### For Genre Page
- No new endpoint needed — static GENRES list from `BrowsePage.tsx`
- Links to `/browse?genre=Comedy` which uses existing `anilistApi.browse()`

### For A-Z Browse
- Uses existing `anilistApi.search({ search: letter, perPage: 24 })`
- No new endpoint needed

### For Season Final / Quality Badges
- No backend changes — uses `anime.episodes` from existing AniList data
- Quality badge is static "HD" text

### For Recent Releases by Audio Type
- Uses existing `anilistApi.seasonal()` data
- Audio filtering done client-side based on `StreamSource.audio` field
- Note: Depends on backend populating `audio` field (currently unconfirmed)

## Component Patterns to Follow
- Use `SectionHead` for section headers (eyebrow + title + action)
- Use `PageContainer` for page wrapper (constrained width + bottom nav clearance)
- Use `AnimeCard` with `compact` prop for grid items
- Use `AnimeRail` for horizontal scrollable rails
- Use `PageEmpty` / `PageError` for loading/error states
- Use `CardGridSkeleton` / `RowSkeleton` for loading placeholders
- Use `kuro-*` CSS classes for styling (defined in `app.css`)
- Use `useIsCompact()` hook for mobile-specific rendering
- Use `cn()` utility for conditional class names

## Implementation Order
1. Status Page (new page + route)
2. Genres Page (new page + route)
3. Genre Tag Cloud (new component + BrowsePage integration)
4. Season Final + Quality Badges (EpisodeGrid + WatchPage episode list)
5. Recent Releases by Audio Type (HomePage tabs)
6. A-Z Browse Enhancement (HomePage inline results)
7. Ongoing & Popular Series Sidebar (HomePage)

## Final Open Questions (Resolved)
1. Status page: Service health only (no sync job details) ✅
2. Genre page: Links only (no counts) ✅
3. A-Z browse: Inline results (no navigation) ✅
4. Cartoon support: Skip ✅
5. Premium tier: Skip ✅
6. Slug-based URLs: Keep current ✅
7. Episode Search: Skip ✅
8. Season Final: Last episode of series (AniList scopes per season) ✅
9. Quality badges: Generic "HD" badge, no per-episode fetch ✅

## Implementation Ready
All design decisions resolved. Plan is ready for implementation.