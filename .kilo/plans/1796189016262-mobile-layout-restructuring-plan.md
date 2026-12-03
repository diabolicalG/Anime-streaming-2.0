# Mobile Layout Restructuring — STEP 0 Audit & Implementation Plan

**Project:** Kuro Anime Streaming (apps/frontend)
**Branch:** feat/mobile-layout (to be created from feat/watch-overhaul)
**Reference:** anichi.cz (mobile viewports 360×800, 390×844, plus 768px/1024px+ testing)

---

## A. Existing Sections — Mapping to Reference Requirements

| Reference Section | Current Implementation | Status |
|---|---|---|
| **Global Shell** | | |
| Top bar (logo, search, title-lang, account) | `KuroShell.tsx` — logo, search (collapsible on mobile), user actions | ✅ Exists, needs EN/JP toggle + bottom nav |
| Bottom nav (Home, Updated, Filter, Schedule, Menu) | `KuroShell.tsx` — has 5-item mobile nav (Home, Browse, My List, Profile, Settings) | ⚠️ Wrong items, needs restructure |
| Menu bottom sheet (Genres, Types, Quick links) | ❌ Missing |
| Safe-area handling | Partial — `env(safe-area-inset-bottom)` used in mobile nav | ⚠️ Incomplete |
| **HomePage** | | |
| Hero/Spotlight slider | `HomePage.tsx` — rotating hero with eligible airing anime | ✅ Exists |
| Latest Episode grid | `HomePage.tsx` — AnimeRail "New releases" + "Trending" | ⚠️ No tabs (All/Sub/Dub/Trending) |
| Upcoming Anime | `HomePage.tsx` — seasonal query exists but not exposed as section | ⚠️ Data exists, section missing |
| Tabbed Anime Section (New Release/Newly Added/Just Completed) | ❌ Missing tabs, only AnimeRail slices |
| Top Anime ranked list | ❌ Missing — AniList `popularity`/`averageScore` available |
| A-Z List | ❌ Missing |
| **AnimeDetailPage** | | |
| Anime intro (poster, score, breadcrumb, title) | `AnimeDetailPage.tsx` — poster, title, basic metadata | ⚠️ Missing score overlay, breadcrumb |
| Metadata badges | Partial — format, status, episodes shown | ⚠️ Missing rating, HD, Sub/Dub counts, duration |
| Primary actions (Watch Now, Add to List) | ✅ Exists |
| Synopsis (clamped, Read More) | ✅ Exists but no clamp/expand |
| Next episode countdown | ⚠️ Data exists (`anime.nextAiringEpisode`) not used |
| Details block (key-value) | ❌ Missing — data available in AniList |
| Episodes/Related tabs | `AnimeDetailPage.tsx` — fixed right sidebar panel | ⚠️ Must become in-flow tabs on mobile |
| Subtitle selection | `SubtitleMenu.tsx` — dropdown panel | ⚠️ Squeezed column on mobile, chips wrap badly |
| Recommendations | `AnimeDetailPage.tsx` — "More Like This" rail | ✅ Exists |
| **WatchPage** | | |
| Player (full-width, 16:9, visible without scroll) | `WatchPage.tsx` — sticky player frame, grid layout | ⚠️ Sidebar pushes player down on mobile |
| Compact playback prefs row | `WatchPage.tsx` — `kuro-watch-actions` horizontal scroll | ⚠️ Missing Auto Play/Next/Skip/Mini Player/Light |
| Next episode line | `AutoNextOverlay.tsx` — overlay only | ⚠️ Not persistent below player |
| Source/Quality/Subtitle/Sub-Dub selectors | `QualitySelector`, `SourceSelector`, `SubtitleMenu` | ⚠️ Source list becomes tall vertical on mobile |
| Anime info block | `WatchPage.tsx` — title, description, chips | ⚠️ Below episode strip, not compact |
| Episodes grid | `WatchPage.tsx` — jump grid + horizontal strip | ⚠️ Needs watched markers, chunk selector |
| Comments | ❌ No comment functionality in codebase |
| Recommendations | `AnimeRail` franchise + recommendations | ✅ Exists |
| **Browse/Filter/Schedule/Search** | | |
| Filter collapsible sheet | `BrowsePage.tsx` — inline filter grid | ⚠️ Must become bottom sheet on mobile |
| Schedule | `SeasonalPage.tsx` — season/year tabs | ⚠️ Needs horizontal day tabs |
| Search | `SearchPage.tsx` + `SearchAutocomplete` | ✅ Functional |
| Consistent card component | `AnimeCard.tsx` / `AnimeRail` | ✅ Reusable |

---

## B. Different Implementations — Features Presented Differently

| Feature | Current | Reference | Gap |
|---|---|---|---|
| **Mobile Navigation** | 5 items: Home, Browse, My List, Profile, Settings (auto-hide on scroll) | 5 items: Home, Updated, Filter, Schedule, Menu (fixed, safe-area) | Wrong items, missing Menu sheet |
| **Episodes Panel (Detail)** | Fixed right sidebar (`position: sticky`, `top: 90`, `height: calc(100vh - 120px)`) | In-flow tabbed section (Episodes / Related) | Floating panel breaks mobile flow |
| **Subtitle Selection (Detail)** | Inline flex-wrap chips below player | Compact selector, grouped by language, horizontal scroll | Chips wrap into tall ovals on mobile |
| **Watch Page Layout** | Two-column grid (player + sidebar) with `isCompact` stack | Player-first, single column, sidebar content moved below | Sidebar "Now Playing" duplicates controls |
| **Hero Slider** | Auto-rotating, mouse pause, arrow buttons | Swipeable, CSS scroll-snap | No touch swipe, no scroll-snap |
| **Filter UI** | Inline grid of selects | Collapsible bottom sheet | Desktop pattern used on mobile |
| **Schedule** | Season/Year dropdown tabs | Horizontal day tabs | Different mental model |

---

## C. Missing Sections & Required Data/Functionality

| Missing Feature | Required Data | Available? | Notes |
|---|---|---|---|
| **Menu Bottom Sheet** (Genres, Types, Quick Links) | Genre list (hardcoded), Types (AniList format), Routes for quick links | ✅ Routes exist for most | A-Z list needs letter array |
| **EN/JP Title Toggle** | AniList `title.english`, `title.romaji`, `title.native` | ✅ In `AniListMedia` | Persist in localStorage or auth store |
| **Upcoming Anime Section (Home)** | AniList `status: NOT_YET_RELEASED` + `season/seasonYear` future | ✅ Queryable via `anilistApi.browse` | Need new query/filter |
| **Latest Episode Tabs** (All/Sub/Dub/Trending) | Provider `audio` field on `StreamSource` | ⚠️ `StreamSource.audio?: 'sub' | 'dub'` exists but not populated | Backend support unknown |
| **Top Anime Ranked (Day/Week/Month)** | AniList `popularity` + time-windowed sorting | ❌ AniList doesn't provide time-windowed popularity | Would need backend aggregation |
| **Next Episode Countdown (Detail)** | AniList `nextAiringEpisode` | ✅ Available in detail query | Not currently fetched |
| **Details Block (Detail)** | All AniList metadata fields | ✅ All in `AniListMedia` | Just needs rendering |
| **Episode Watched Markers** | Watch history per episode | ✅ `useWatchHistory` per anime | Need batch query or per-episode check |
| **Comments Section** | Comment API/data | ❌ Not in codebase | Report gap |
| **Sub/Dub Selector (Watch)** | `StreamSource.audio` field | ⚠️ Type exists, data source unknown | Report if backend doesn't provide |
| **Auto Play/Next/Skip/Mini Player/Light** | Preferences in `usePlayerStore` | ⚠️ `autoPlayNext` in user prefs, others missing | Need store extensions |

---

## D. CSS Conflicts — Mobile Breakage Root Causes

### 1. Episodes Panel Floating as Fixed Box (AnimeDetailPage)
**File:** `app.css` lines 861–871
```css
.kuro-episodes-panel {
  position: relative;
  border: 1px solid var(--kuro-border);
  border-radius: var(--kuro-radius-panel);
  background: var(--kuro-glass);
  box-shadow: var(--kuro-shadow-2);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
```
**Inline style in component (line 353):**
```tsx
<div style={{ height: 'calc(100vh - 120px)', position: 'sticky', top: 90, display: 'flex', flexDirection: 'column' }}>
```
**Problem:** Fixed height + sticky positioning traps the panel. On mobile, the grid becomes single-column but the sidebar still reserves space via `grid-template-columns: minmax(0, 1fr) 320px` (line 828).

**Mobile override (line 1197):**
```css
@media (max-width: 720px) {
  .kuro-detail { grid-template-columns: 1fr; }
  .kuro-cover { max-width: 240px; }
}
```
But `.kuro-detail-layout` (line 826) is separate from `.kuro-detail` — the watch page uses `.kuro-watch-grid` (line 984) which has its own mobile override (line 322).

### 2. Subtitle-Language Column Squeezed Against Left Side
**File:** `AnimeDetailPage.tsx` lines 289–303
```tsx
<div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
  <span style={{ fontSize: 12, color: 'var(--kuro-muted)', alignSelf: 'center' }}>Subs:</span>
  {subtitles.map((track) => (
    <button className={...} >{track.label}</button>
  ))}
</div>
```
**Problem:** No horizontal padding on mobile, `flex-wrap: wrap` creates tall rows when chips wrap. The parent container lacks `padding-inline`.

### 3. Fansub Chips Wrapping into Tall Ovals
**Root cause:** `.kuro-chip` (line 822–823) has `padding: 6px 9px` and `border-radius: 999px`. When `flex-wrap: wrap` forces wrapping, each chip becomes a tall pill because the container width is constrained by the fixed sidebar (320px) and the label text is long (e.g., "English [HorribleSubs]").

### 4. Missing/Insufficient Horizontal Padding
**Multiple locations:**
- `AnimeDetailPage` main container: `maxWidth: 1400` but no mobile padding
- `WatchPage` `.kuro-watch-shell`: `width: min(1500px, calc(100% - 32px))` — 32px only on desktop
- `app.css` line 266: `.kuro-container { width: min(100% - 24px, 1240px); }` — only in `@media (max-width: 820px)`

### 5. Player Sizing Issues
**WatchPage:** `.kuro-player-frame-compact` (line 338–343) uses `position: sticky; top: 64px; z-index: 150` but the player container doesn't enforce 16:9 on mobile — it relies on `aspect-video` (Tailwind) in VideoPlayer which works, but the sticky positioning can cause overlap with bottom nav.

### 6. Safe-Area Problems
- Bottom nav uses `calc(12px + env(safe-area-inset-bottom))` (line 207) ✅
- But page content padding-bottom only 76px (line 265) — may not clear nav on notched devices
- No `padding-bottom: env(safe-area-inset-bottom)` on main content areas

### 7. Desktop Styles Leaking into Mobile
- `.kuro-watch-actions` horizontal scroll (line 1040) works but pills have `white-space: nowrap` — good
- `.kuro-episode-strip-card` fixed `flex-basis: 200px` (line 1124) — too wide for 360px viewport (only 1.5 cards visible)

---

## E. Anime Detail Mobile Breakage — Specific Causes

| Issue | Exact CSS Rule / Component Relationship |
|---|---|
| **1. Episodes panel floating** | `AnimeDetailPage.tsx:353` inline `height: 'calc(100vh - 120px)', position: 'sticky', top: 90` + `app.css:826` `.kuro-detail-layout { grid-template-columns: minmax(0, 1fr) 320px; }` + `app.css:1197` `@media (max-width: 720px) { .kuro-detail { grid-template-columns: 1fr; } }` — but `.kuro-detail-layout` ≠ `.kuro-detail`, so mobile override doesn't apply |
| **2. Subtitle column squeezed** | `AnimeDetailPage.tsx:289` inline `display: 'flex', gap: 8, flexWrap: 'wrap'` on a container with no horizontal padding; parent `.kuro-detail-layout` left column has no mobile padding |
| **3. Fansub chips tall ovals** | `app.css:822` `.kuro-chip { padding: 6px 9px; border-radius: 999px; }` + long labels + constrained container width (320px sidebar) + `flex-wrap: wrap` |
| **4. Missing side padding** | `AnimeDetailPage.tsx:204` `maxWidth: 1400` with no `padding-inline`; `app.css:266` `.kuro-container` padding only applies to elements with that class |

---

## F. WatchPage Playback Audit — COMPLETE & FUNCTIONING

**Verified — all playback work is complete:**

| Component | Status | Notes |
|---|---|---|
| `VideoPlayer.tsx` | ✅ Complete | HLS.js integration, native fallback, Media Session, PiP, fullscreen, subtitle offset (cuechange + poll), quality selection |
| `useHls.ts` | ✅ Complete | Mobile config (capLevelToPlayerSize, abrEwmaDefaultEstimate: 500kbps, buffer 30/60/30), recovery (FRAG_LOADED reset, NETWORK_ERROR 3 retries backoff, MEDIA_ERROR recoverMediaError → swapAudioCodec → recover), data-saver 480p cap |
| `usePlayerStore.ts` | ✅ Complete | Zustand with persist (volume, rate, quality, subtitleStyle), selectors for performance |
| Progress saving | ✅ Complete | 15s interval + pause/ended/visibilitychange/pagehide with `fetch(keepalive, credentials: 'include')` |
| Prefetch next episode | ✅ Complete (Step 5) | `queryClient.prefetchQuery` at 70% playback |
| Source auto-fallback | ✅ Complete | `ENABLE_SOURCE_AUTO_FALLBACK` constant, `failedSourceUrls` Set, switched server notice |

**No playback modifications needed.** Only WatchPage layout/CSS restructuring required.

---

## G. Data Availability — Supported vs Unsupported

| Section | Data Source | Supported? |
|---|---|---|
| Hero/Spotlight | `anilistApi.seasonal` (current season, airing) | ✅ |
| Latest Episode | `anilistApi.seasonal` + provider episode sources | ⚠️ Sub/Dub tabs need `StreamSource.audio` populated |
| Upcoming Anime | `anilistApi.browse` with `status: NOT_YET_RELEASED` | ✅ Queryable |
| New Release / Newly Added / Just Completed | AniList `startDate`, `status` | ✅ Filterable |
| Top Anime (Day/Week/Month) | AniList `popularity` (all-time only) | ❌ Time-windowed needs backend |
| A-Z List | Static letter array + AniList search | ✅ |
| Anime Detail Metadata | `anilistApi.detail` — all fields present | ✅ |
| Next Episode Countdown | `anime.nextAiringEpisode` in detail query | ✅ Available |
| Episode Watched Status | `useWatchHistory` per episode | ✅ Batchable |
| Sub/Dub Counts | Provider `StreamSource.audio` | ⚠️ Type exists, data unknown |
| Recommendations | `anime.recommendations.nodes` | ✅ |
| Franchise/Relations | `anime.relations.edges` | ✅ |
| Schedule (Day tabs) | AniList `season` + `seasonYear` + airing schedule | ⚠️ AniList has `nextAiringEpisode` per title, not daily schedule |
| Filter (Genre/Type/Status/Year/Sort) | `anilistApi.browse` params | ✅ |
| Search | `anilistApi.search` | ✅ |

**Reported gaps requiring backend clarification:**
1. `StreamSource.audio` population for Sub/Dub tabs
2. Time-windowed popularity rankings (Day/Week/Month)
3. Daily schedule data for Schedule page
4. Comments functionality (not in codebase)

---

## H. Reference Comparison — Key Observations (anichi.cz @ 390px)

| Aspect | anichi.cz | Kuro Current | Action |
|---|---|---|---|
| **Header** | Logo + Search icon + EN/JP + Menu (hamburger) | Logo + Search (collapsible) + User actions | Add EN/JP toggle, change menu to bottom nav |
| **Bottom Nav** | Fixed: Home, Updated, Filter, Schedule, Menu | Auto-hide: Home, Browse, My List, Profile, Settings | Replace items, make fixed, add safe-area |
| **Menu Sheet** | Genres (wrapped chips), Types, Quick links (Updated, New Release, Popular, Upcoming, Ongoing, Completed, Random, A-Z) | Missing | Implement |
| **Home Hero** | Swipeable carousel, CSS scroll-snap | Auto-rotate, arrow buttons | Convert to scroll-snap + touch swipe |
| **Home Sections** | Latest Episode (tabs), Upcoming, New Release/Newly Added/Just Completed (tabs), Top Anime (Day/Week/Month tabs), A-Z | Hero, Continue Watching, New Releases, Trending, Library | Restructure section order, add tabs |
| **Detail Page** | Poster + score overlay, breadcrumb, metadata badges row, Watch Now/Add to List full-width, synopsis clamp+expand, Next episode countdown, Details key-value, Episodes/Related tabs (in-flow), Subtitles selector (compact), Recommendations | Poster left, player right (desktop), fixed sidebar episodes (mobile), subtitle chips below player | Restructure to single-column mobile flow |
| **Watch Page** | Player full-width 16:9 visible without scroll, compact control row (Auto Play, Auto Next, Auto Skip, Mini Player, Light, Add Bookmark, Prev, Next), Next episode line, Source/Quality/Sub/Sub-Dub in compact rows, Anime info block (small poster, title, badges, synopsis clamp+more, key facts), Episodes grid (2-col), Comments link, Recommendations | Player + sidebar grid, watch actions horizontal scroll, episode jump grid + horizontal strip, franchise/recs rails, Now Playing sidebar | Restructure to player-first single column, move sidebar content below |
| **Browse/Filter** | Filter button opens bottom sheet | Inline filter grid | Convert to bottom sheet |
| **Schedule** | Horizontal day tabs, time-sorted list | Season/Year dropdown | Restructure |
| **Search** | Top bar search, poster grid | Top bar autocomplete + SearchPage grid | Keep, ensure mobile grid |

---

## I. Proposed File List — Implementation Plan (Steps 1–6)

### Step 1 — Global Shell (`feat/mobile-layout` branch)
| File | Change |
|---|---|
| `apps/frontend/src/components/layout/KuroShell.tsx` | Replace mobile nav items (Home, Updated, Filter, Schedule, Menu); add EN/JP title toggle in top bar; implement Menu bottom sheet (Genres, Types, Quick links, A-Z); fix safe-area padding on main content; add `padding-bottom: env(safe-area-inset-bottom) + 76px` to `.kuro-main` |
| `apps/frontend/src/app.css` | Update mobile nav styles (fixed, not auto-hide); add bottom sheet styles; add EN/JP toggle styles; ensure safe-area handling |
| `apps/frontend/src/store/useAuthStore.ts` (or new store) | Add `titleLanguage: 'en' | 'jp' | 'romaji'` persisted state |
| `apps/frontend/src/hooks/useTitleLanguage.ts` (new) | Hook for reading/writing title language preference |

### Step 2 — Watch Page (Highest Priority)
| File | Change |
|---|---|
| `apps/frontend/src/pages/WatchPage.tsx` | Restructure to single-column mobile: player first (full-width 16:9, no horizontal padding), compact control row beneath (horizontal scroll: Auto Play, Auto Next, Auto Skip, Mini Player, Light, Add Bookmark, Prev, Next), Next episode line, Source/Quality/Subtitle/Sub-Dub compact rows (SourceSelector → horizontal chips or bottom sheet), Anime info block (small poster, title, badges, synopsis clamp+more, key facts), Episodes grid (2-col responsive, watched markers, chunk selector), Recommendations grid. Hide Now Playing sidebar on mobile (`isCompact`). |
| `apps/frontend/src/components/watch/SourceSelector.tsx` | Mobile variant: horizontal scrollable chips or bottom sheet trigger |
| `apps/frontend/src/components/watch/QualitySelector.tsx` | Ensure horizontal scroll on mobile |
| `apps/frontend/src/components/watch/SubtitleMenu.tsx` | Mobile variant: compact trigger, bottom sheet panel |
| `apps/frontend/src/app.css` | Watch page mobile styles: player full-width, control row scroll, episode grid 2-col, hide sidebar, safe-area bottom padding |

### Step 3 — Anime Detail Page
| File | Change |
|---|---|
| `apps/frontend/src/pages/AnimeDetailPage.tsx` | Mobile: single column. Poster with score overlay. Breadcrumb. Metadata badges row (rating, HD, Sub/Dub counts, episodes, type, duration, status). Primary actions full-width. Synopsis clamp 3 lines + Read More. Next episode countdown (if `nextAiringEpisode`). Details key-value block (hide empty). Episodes/Related tabs (in-flow, not sidebar). Episode tab: chunk selector, find input, 2-col grid, 44px touch targets, current highlight, watched markers. Subtitles: compact selector grouped by language, horizontal scroll for chips. Recommendations 2-col grids. |
| `apps/frontend/src/components/ui/AnimeCard.tsx` | Ensure `compact` variant works for 2-col grids |
| `apps/frontend/src/app.css` | Detail page mobile: remove fixed sidebar styles, add tab styles, episode grid 2-col, subtitle selector mobile, synopsis clamp, details block |

### Step 4 — Homepage
| File | Change |
|---|---|
| `apps/frontend/src/pages/HomePage.tsx` | Reorder sections: Hero (scroll-snap swipeable), Latest Episode (tabs: All/Sub/Dub/Trending — only supported), Upcoming Anime (View More → SeasonalPage), Tabbed section (New Release/Newly Added/Just Completed — only supported), Top Anime (ranked 1-10, Day/Week/Month tabs if supported), A-Z List (compact letter strip), Footer minimal. Lazy-load below hero. Hero image `fetchpriority="high"`. |
| `apps/frontend/src/components/ui/AnimeCard.tsx` | Add `hero` variant for spotlight |
| `apps/frontend/src/app.css` | Hero scroll-snap, section styles, tab styles, A-Z strip, skeleton updates |

### Step 5 — Browse / Filter / Schedule / Search
| File | Change |
|---|---|
| `apps/frontend/src/pages/BrowsePage.tsx` | Mobile: Filter button opens bottom sheet (Genre, Type, Status, Year, Sort). Results: 2-col grid, infinite scroll/Load More. |
| `apps/frontend/src/pages/SeasonalPage.tsx` | Mobile: Horizontal day tabs (Mon–Sun) using `nextAiringEpisode` data, time-sorted list. |
| `apps/frontend/src/pages/SearchPage.tsx` | Mobile: 2-col grid, existing autocomplete, loading/empty/error states. |
| `apps/frontend/src/components/ui/AnimeCard.tsx` | Consistent card across all pages |
| `apps/frontend/src/app.css` | Filter bottom sheet, schedule day tabs, browse grid mobile |

### Step 6 — Polish & Regression Testing
| File | Change |
|---|---|
| `apps/frontend/src/app.css` | Global spacing audit, touch targets 44px, reduced-motion, safe-area fixes, landscape watch page |
| All pages | Test 360px, 390px, 768px, 1024px+; portrait/landscape; back/forward nav; fullscreen/PiP |
| `package.json` | Run `npm run build`, check bundle size, warnings, TypeScript errors |

---

## J. Git State

```
Current branch: feat/watch-overhaul
Recent commits (watch-overhaul):
  6c6b8a3 step5: next-episode prefetch at 70% playback
  7bef121 step4: correctness fixes + fix JSX syntax
  2ac049d step4: correctness fixes (navigate, Suspense, subtitle, episodes)
  b28b96b step3c: source auto-fallback
  4219322 step3b: hls.js recovery
  f870f3c step3a: hls.js mobile config
  e36d268 step2: fix progress saving
  ac97608 step1: stop watchpage re-renders

Modified files (uncommitted):
  apps/frontend/src/app.css
  apps/frontend/src/components/layout/KuroShell.tsx
  apps/frontend/src/components/player/useHls.ts
  apps/frontend/src/components/ui/AnimeCard.tsx
  apps/frontend/src/main.tsx
  apps/frontend/src/pages/BrowsePage.tsx
  apps/frontend/src/pages/HistoryPage.tsx
  apps/frontend/src/pages/HomePage.tsx
  apps/frontend/src/pages/LoginPage.tsx
  apps/frontend/src/pages/ProfilePage.tsx
  apps/frontend/src/pages/RegisterPage.tsx
  apps/frontend/src/pages/SearchPage.tsx
  apps/frontend/src/pages/SeasonalPage.tsx
  apps/frontend/src/pages/SettingsPage.tsx
  apps/frontend/src/pages/WatchlistPage.tsx
  apps/frontend/src/services/api.ts

Untracked:
  apps/frontend/src/hooks/useIsCompact.ts
  apps/frontend/src/hooks/useScrollDirection.ts

Action: Create new branch `feat/mobile-layout` from current `feat/watch-overhaul` to preserve playback work.
```

---

## Implementation Sequence & Validation Gates

Each step requires:
1. **TypeScript validation:** `npx tsc --noEmit` → must pass
2. **Visual verification:** Test at 360px and 390px (portrait), 768px, 1024px+
3. **Desktop regression:** Ensure no desktop changes
4. **Commit:** One commit per step with descriptive message
5. **Report:** Files changed, summary, verification results, missing functionality, git status, next step

**STOP after each step** — wait for explicit `next` instruction.

---

## Open Questions for Approval

1. **EN/JP Title Toggle Storage:** Use `useAuthStore` (persisted) or new `useTitleLanguageStore` with localStorage? Recommended: new store to avoid auth dependency.

2. **Latest Episode Sub/Dub Tabs:** `StreamSource.audio` type exists but may not be populated by backend. Implement tabs conditionally (only show if data exists) and report gap?

3. **Top Anime Day/Week/Month:** AniList only provides all-time popularity. Omit tabs and show single "Top Anime" list, or request backend aggregation?

4. **Schedule Day Tabs:** AniList provides `nextAiringEpisode` per title, not a daily schedule. Build client-side day grouping from current season data, or omit?

5. **Comments Section:** No backend/frontend support. Skip and report gap?

6. **Auto Play/Next/Skip/Mini Player/Light Controls:** Only `autoPlayNext` exists in user preferences. Implement UI for existing, hide others with TODO comments, or extend `usePlayerStore`?

7. **Sub/Dub Selector on WatchPage:** Same as #2 — depends on `StreamSource.audio` data.

**Recommendation:** Implement conditionally (show only when data available), report all gaps explicitly in each step report. Do not block on backend clarification.