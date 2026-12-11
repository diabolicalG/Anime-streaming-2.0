# Frontend Pages & Cards Improvement Plan

**Plan file:** `.kilo/plans/1797110000000-frontend-cards-pages-improvements.md`
**Target:** `apps/frontend/src/` (Next.js/React + Tailwind)
**Status:** Ready for implementation — all decisions resolved (Q1–Q5).

---

## Context

Current frontend structure (inventory):

**Pages** (14): `HomePage`, `BrowsePage`, `AnimeDetailPage`, `MovieDetailPage`, `MoviesPage`, `SearchPage`, `SeasonalPage`, `WatchPage`, `WatchlistPage`, `HistoryPage`, `ProfilePage`, `SettingsPage`, `WelcomePage`, `LoginPage`, `RegisterPage`

**Card components** (3): `AnimeCard.tsx` (anime grid/hero/compact variants), `MovieCard.tsx` (moviebox grid/compact), `Card.tsx` (generic wrapper, underutilized)

**Rail components** (2): `AnimeRail.tsx`, `MovieRail.tsx`

**Design system:** Tailwind + custom `kuro-*` CSS classes in `app.css`. Dark theme (`#08090d`), purple accent (`#9b6cff`), `bg-gray-900/50` surface, `14px` card radius.

**Already completed (not in scope):** `MovieBoxPlayer.tsx` created + wired into `MovieDetailPage.tsx` (Option A + B). Netflix-style `SearchPage.tsx` redesign. Prisma migration fix. Backend provider-racing + 503 fixes.

---

## Design Decisions

### D1: Card image loading & error states
**Problem:** `AnimeCard` and `MovieCard` render `` with no `onError` fallback and no loading state. Broken images show a blank box.

**Recommended answer:** Add `onError` fallback to a generic placeholder + `loading` attribute already present. Add a subtle "shimmer" skeleton while image loads.

**Why:** Improves perceived performance and prevents broken layout from missing artwork.

---

### D2: Watchlist toggle UX
**Problem:** `AnimeCard.addToList()` is fire-and-forget with no toast, no undo, and no "already saved" visual state on the card itself. User has no confirmation the action worked. No toast system exists in the frontend (confirmed: zero matches for "toast|notify|notification" in `src/`).

**Recommended answer:** Optimistic toggle (immediate UI flip to filled bookmark + "In My List" text). Auto-revert on failure after 2s. No separate toast component — rely on the button state change itself as confirmation (filled `BookmarkCheck` icon replaces `Bookmark`, text changes to "In My List"). If a toast is desired later, it can be added without changing card internals.

**Why:** Avoids introducing a new toast dependency; the button state change is sufficient confirmation and matches the existing `saveState` pattern already used in `AnimeDetailPage.tsx` (lines 196-209).

---

### D3: Keyboard accessibility on cards
**Problem:** Card action buttons (Play, My List) are `<button>` elements but lack Enter/Space keyboard activation beyond native behavior. Card itself is an `<a>` tag — fine, but action buttons inside need explicit focus management.

**Recommended answer:** All action buttons already use native `<button>`, so keyboard works. Add `:focus-visible` ring styling via Tailwind `focus-visible:ring-2 focus-visible:ring-accent` to make focus obvious.

**Why:** WCAG compliance without changing interaction model.

---

### D4: Card component unification
**Problem:** `AnimeCard` and `MovieCard` duplicate ~60% of markup (scrim, badge, score badge, hover transition). `Card.tsx` generic wrapper is unused by either.

**Recommended answer:** Extract shared `CardArt`, `CardBody`, `CardActions` sub-components into `src/components/ui/CardParts.tsx`. Both `AnimeCard` and `MovieCard` import from there. `Card.tsx` remains for generic non-media cards.

**Why:** Single source of truth for card styling; easier to change hover/scale/focus globally.

---

### D5: HomePage Continue Watching extraction
**Problem:** Continue Watching cards are inline JSX inside `HomePage.tsx` (lines 259-298), not reusable, and duplicate card markup patterns.

**Recommended answer:** Extract to `src/components/ui/ContinueWatchingCard.tsx` with `item`, `href`, `progress` props. Reuse the same card styling grammar.

**Why:** Enables reuse on Watchlist/History pages; keeps `HomePage.tsx` under 300 lines.

---

### D6: BrowsePage filter UX
**Problem:** Filter panel is always expanded, consuming vertical space. Filters are not synced to URL params (refresh loses filters). No "applied filters" chip display.

**Recommended answer:** Make filter panel collapsible (accordion). Sync filters to URL search params (`?genre=Action&status=RELEASING`). Add "applied filter" chips with X-to-remove above the results grid.

**Why:** Better mobile UX, shareable filter URLs, discoverability of active filters.

---

### D7: AnimeDetailPage modularization
**Problem:** 803 lines, inline styles throughout (`style={{ ... }}` on ~30 elements), hard to maintain.

**Recommended answer:** Break into subcomponents: `DetailHeader`, `PlayerControlsBar`, `EpisodeGrid`, `RelatedRail`, `WatchlistButton`, `MetaBadges`. Move inline styles to `app.css` utility classes.

**Why:** Maintainability; consistent styling; easier to test individual pieces.

---

### D8: Shared loading & empty states
**Problem:** Each page implements loading/error/empty differently (`CardGridSkeleton`, `MovieGridSkeleton`, inline "No results" text, `kuro-panel` with message).

**Recommended answer:** Create `src/components/ui/PageSkeleton.tsx` (card grid skeleton), `PageEmpty.tsx` (icon + message + optional retry button), `PageError.tsx` (error icon + message + retry). Use across HomePage, BrowsePage, SeasonalPage, SearchPage.

**Why:** Consistent look & feel; faster page loads visually.

---

## Component Prop Contracts

### CardParts.tsx
- `CardArt({ src, alt, loading, onError, badge, score, className? })` — image with scrim overlay, format badge, score badge
- `CardBody({ title, subtitle?, className? })` — h3 title + meta text
- `CardActions({ children?, className? })` — wrapper for Play + My List buttons
- `CardBadge({ children, className? })` — pill badge (format)
- `CardScore({ value, className? })` — score badge (★ X.X)

### ContinueWatchingCard.tsx
- `props: { item: { animeId: number; episode: number; position: number; completed: boolean }, href: string, progress?: number }`

### PageSkeleton.tsx
- `props: { count?: number }` — renders grid of card-shaped shimmer blocks

### PageEmpty.tsx
- `props: { message: string; retry?: () => void }`

### PageError.tsx
- `props: { message: string; retry: () => void }`

### CountdownTimer.tsx
- `props: { timeUntilAiring: number; label?: string }` — `timeUntilAiring` in seconds; if ≤ 0, renders "Airing now" instead of negative countdown; updates every 60s; formats as "Airs in Xh Ym" (drops minutes if 0)

### MovieBoxPlayer.tsx
- Already created (prior session). Props: `streamUrl, title, cover?, onReady?, onError?, onEnded?, initialTime?`.

---

## Detailed AnimeDetailPage Subcomponent Breakdown (Q1 — Yes)

| Subcomponent | Props | Responsibility |
|---|---|---|
| `DetailHeader` | `{ anime: AniListMedia }` | eyebrow, h1 title, meta line (season/year/format) |
| `PlayerControlsBar` | `{ selectedEpisode, totalEpisodes, audioMode, toggleAudioMode, handleEpisodeSelect }` | prev/next buttons, audio toggle, server chip |
| `EpisodeGrid` | `{ visibleEpisodes, selectedEpisode, handleEpisodeSelect, chunks, chunkIndex, epSearch, setEpSearch }` | episode cards, chunk selector, find input |
| `RelatedRail` | `{ items: AniListMedia[], eyebrow: string }` | AnimeRail wrapper for related + recommendations |
| `WatchlistButton` | `{ animeId: number, saveState, setSaveState, isAuthenticated }` | add-to-list button with optimistic state |
| `MetaBadges` | `{ anime: AniListMedia }` | score, format, status, episodes, duration, season/year badges |

---

## Decade Chips Specification (Q4 — Yes)

**Range:** Current year − 10 through current year (e.g., 2016–2026 in 2026).  
**Behavior:** Clicking a decade chip sets the year `<select>` to that decade's first year and filters results to that decade. Chips render as `kuro-filter` pills; active decade gets `is-active` styling.  
**Placement:** In `kuro-filter-row` alongside WINTER/SPRING/SUMMER/FALL buttons.

---

## CountdownTimer Edge Cases (Q5 — Yes)

- `timeUntilAiring ≤ 0`: renders "Airing now" (green text), stops updating
- `timeUntilAiring > 0`: computes hours and minutes; drops minutes if 0; updates every 60 seconds via `setInterval`
- Cleanup interval on unmount
- Component is stateless except for the interval ref; receives `timeUntilAiring` as a prop from parent query data

---

## Implementation Tasks (ordered)

### Phase 1: Card foundation (no page changes)
1. Create `src/components/ui/CardParts.tsx` — `CardArt`, `CardBody`, `CardActions`, `CardScore`, `CardBadge` with prop contracts above
2. Refactor `AnimeCard.tsx` to use `CardParts` + add `onError` fallback (fallback: `data:image/svg+xml` placeholder) + optimistic watchlist (immediate `saved=true`, auto-revert after 2s on failure, filled `BookmarkCheck` icon + "In My List" text; no separate toast — button state is confirmation)
3. Refactor `MovieCard.tsx` to use `CardParts` + add `onError` fallback
4. Create `src/components/ui/CardSkeleton.tsx` — shimmer skeleton matching card aspect ratio (2/3)
5. Run `npx tsc --noEmit`; run `npx vitest run src/components/ui/AnimeCard.test.tsx src/components/ui/MovieCard.test.tsx`

### Phase 2: Page component extraction
6. Create `src/components/ui/ContinueWatchingCard.tsx` — props: `{ item, href, progress }`; extracted from HomePage lines 259-298
7. Update `HomePage.tsx` to use `ContinueWatchingCard`; remove inline JSX block
8. Create `src/components/ui/PageSkeleton.tsx`, `PageEmpty.tsx`, `PageError.tsx`
9. Run `npx tsc --noEmit`; run `npx vitest run`

### Phase 3: BrowsePage filter UX
10. Make filter panel collapsible (accordion state; default expanded)
11. Sync filters to URL search params (`?genre=Action&status=RELEASING`); read params on mount; write on change with `replace: true`
12. Add applied-filter chips above results grid (one chip per active filter) with X-to-remove
13. Run `npx tsc --noEmit`; run `npx vitest run`

### Phase 4: AnimeDetailPage modularization (Q1 — Yes)
14. Create `src/components/ui/DetailHeader.tsx` — eyebrow + h1 + meta line
15. Create `src/components/ui/PlayerControlsBar.tsx` — prev/next + audio toggle + server chip
16. Create `src/components/ui/EpisodeGrid.tsx` — episode cards + chunk selector + find input
17. Create `src/components/ui/RelatedRail.tsx` — AnimeRail wrapper for related + recommendations
18. Create `src/components/ui/WatchlistButton.tsx` — optimistic add-to-list button
19. Create `src/components/ui/MetaBadges.tsx` — score/format/status/episodes/duration/season badges
20. Refactor `AnimeDetailPage.tsx` to compose subcomponents; remove ~30 inline `style={{...}}` blocks into `app.css` utility classes
21. Run `npx tsc --noEmit`; run `npx vitest run src/pages/AnimeDetailPage.test.tsx`

### Phase 5: Countdown + Seasonal decade chips
22. Create `src/components/ui/CountdownTimer.tsx` — props: `{ timeUntilAiring: number; label? }`; edge case: ≤ 0 renders "Airing now"; updates every 60s
23. Wire `CountdownTimer` into HomePage hero cards, BrowsePage cards, SeasonalPage cards
24. Consolidate AnimeDetailPage lines 396-406 into `CountdownTimer`
25. SeasonalPage: add decade chips (current year − 10 through current year) alongside season toggle; clicking a decade sets year select to that decade's first year
26. Run `npx tsc --noEmit`; run `npx vitest run`

### Phase 6: Cross-page wiring
27. Wire `PageSkeleton`/`PageEmpty`/`PageError` into BrowsePage, SeasonalPage, SearchPage (replace `CardGridSkeleton`, inline "No results" text, `kuro-panel` message)
28. Add `focus-visible:ring-2 focus-visible:ring-accent` to all card action buttons via CSS
29. Run `npx tsc --noEmit`; run full `npx vitest run`

---

## Open Questions (all resolved)

**Q1: AnimeDetailPage modularization scope** — RESOLVED: **Yes**. Break `AnimeDetailPage` into subcomponents (`DetailHeader`, `PlayerControlsBar`, `EpisodeGrid`, `RelatedRail`, `WatchlistButton`, `MetaBadges`) and move inline styles to `app.css` utility classes.

**Q2: Filter chip display on BrowsePage** — RESOLVED: **Yes**. Show applied filters as removable chips above results grid, with an X button to remove each individually.

**Q3: Card hover intensity** — RESOLVED: **Keep subtle (2-3px)** — matches existing design language.

**Q4: Year quick-select on SeasonalPage** — RESOLVED: **Yes**. Add decade chips (2020s, 2010s, 2000s, etc.) alongside the season toggle; clicking a decade pre-fills the year select.

**Q5: Countdown for new episode releases** — RESOLVED: **Yes**. Add a countdown timer on titles with upcoming episodes (HomePage hero, AnimeDetailPage). Show "Airs in Xh Ym" using AniList `nextAiring.timeUntilAiring`, updating live every minute. Matches the existing "Next Episode Countdown" section already partially implemented in `AnimeDetailPage.tsx` (lines 396-406), but should also appear on HomePage hero cards and BrowsePage cards.

---

## Risks

| Risk | Mitigation |
|------|------------|
| Refactoring `AnimeCard`/`MovieCard` breaks existing visual tests | `AnimeCard.test.tsx` and `MovieCard.test.tsx` exist — run after refactor |
| URL param sync on BrowsePage conflicts with existing state logic | Test with `replace: true` to avoid history pollution |
| Breaking `Card.tsx` generic wrapper usage | Only `CardParts` is new; `Card.tsx` left untouched |

---

## Validation

- `npx tsc --noEmit` passes (frontend)
- `npx vitest run` passes (existing `AnimeCard.test.tsx`, `MovieCard.test.tsx`, `SearchPage` behavior)
- Manual: hover card → lift + shadow; click Play → navigate; click My List → optimistic fill (bookmark icon + "In My List" text); broken image URL → fallback placeholder shows; countdown timer decrements every minute on titles with `nextAiring`
- Keyboard: Tab into card, Enter/Space activates action buttons

---

## Out of Scope

- Backend API changes (already done in prior sessions)
- New pages not already in the repo
- Video player changes (already done — `MovieBoxPlayer`)
- Backend provider-racing (already done)

---

## Next Step

All design decisions are resolved (Q1–Q5). Plan is implementation-ready. Switch to an implementation-capable agent and execute Phase 1 tasks starting with task 1 (`CardParts.tsx`).
