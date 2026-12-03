# Premium Pages Refactor — Plan

## Goal
Elevate every frontend page to a more premium feel while **refining the existing Obsidian Black + purple identity** (not replacing it). Allowed to add, remove, and modify. No backend/API/logic changes.

## Constraints (must hold)
- Frontend only (`apps/frontend`). No backend, API, store, or hook logic changes.
- Preserve all functionality, data flow, routing, auth guards, and responsive behavior.
- Reuse the existing `kuro-*` design system in `src/app.css`; extend it, don't fork it.
- Keep accessibility: focus rings, `aria-*`, `prefers-reduced-motion`.
- **No new npm dependencies.** Typography uses the already-declared `@fontsource/inter` only (no Manrope/Sora add).
- **Keep all existing tests green** (`HomePage.test.ts`, `SearchAutocomplete.test.ts`, `usePlayerStore.test.ts`, `useHls.test.ts`).
- Validate with `npm run lint:frontend`, `npm test --workspace=apps/frontend` (vitest), `npm run build:frontend` (tsc + vite).

## Decisions locked
- Aesthetic: refine Obsidian/purple (layered glass, gradient borders, refined type/spacing, cinematic hero, smoother motion).
- Scope: every page + shared shell + cards.
- Remove the repeated `OBSIDIAN / 0X` eyebrows; replace with short, meaningful per-page eyebrows.
- Ad-hoc inline/Tailwind-utility styling (AnimeDetail, Watch) migrates onto the design system for consistency.

---

## Task 1 — Design tokens & typography foundation
Files: `apps/frontend/src/app.css`, `apps/frontend/src/main.tsx`, `apps/frontend/tailwind.config.js`

- Add CSS variables: `--kuro-shadow-1/2/3` (layered ambient shadows), `--kuro-glass`, `--kuro-ring`, `--kuro-gradient-border`, refined `--kuro-radius-*`.
- Typography: import `@fontsource/inter` (already a declared dep) in `main.tsx`; set `--kuro-font-display` to Inter with tighter tracking for headings. No new dependency. Update `body`/headings to use it.
- New component utilities in `@layer components`:
  - `.kuro-panel` (glass surface + gradient border + shadow)
  - `.kuro-gradient-border` (masked 1px gradient border)
  - `.kuro-eyebrow` refinement (tracking, weight, accent dot)
  - `.kuro-page-head` (eyebrow + title + copy block, replaces repeated markup)
  - `.kuro-button` variants polish (primary gradient, hover lift, active press) — reuse the existing `.kuro-button` / `.kuro-button-primary`; do **not** introduce a new `.kuro-btn` name.
  - `.kuro-card` upgrade: gradient border on hover, deeper ambient shadow, image zoom, sheen sweep.
- Respect `prefers-reduced-motion` for all new transitions.

## Task 2 — Shared shell (`KuroShell`) + cards
Files: `src/components/layout/KuroShell.tsx`, `src/components/ui/AnimeCard.tsx`, `src/components/ui/Skeleton.tsx`

- Top bar: frosted glass, refined active-pill, subtle bottom hairline gradient; brand mark with gradient text.
- Mobile bottom nav: refined glass, active pill glow, safe-area polish.
- `AnimeCard`: apply upgraded `.kuro-card` (gradient border, hover lift, score/badge glass), skeleton shimmer already present—align sizes.
- Skeletons: match new radii/shadows.

## Task 3 — Home page
File: `src/pages/HomePage.tsx`

- Cinematic hero: layered overlay, gradient eyebrow, refined title (display font), glass meta chips, primary gradient CTA with play icon.
- Featured-item transition: apply a subtle keyed fade/slide-in on the hero content (CSS animation keyed by `currentIndex`). Do **not** render a second crossfade `<img>` — that would violate the first-`<img>` test contract. Keep the swap instant in state; only the visual eases.
- Replace placeholder "Continue Watching" empty card and "MY LIST" note with premium empty-state panels (`.kuro-panel`).
- Meaningful eyebrow: `FEATURED` / `CONTINUE WATCHING` / `NEW THIS SEASON` / `TRENDING` / `YOUR LIBRARY`.
- **Hero DOM contract (must not break `HomePage.test.ts`):**
  - Keep exactly one `<h1>` in the hero whose `textContent` is the featured title; render nothing (no `<h1>`) when there is no eligible media.
  - Keep the hero banner as the first `<img>` in the document with the banner/cover `src` (no decorative `<img>` before it).
  - Keep exactly two nav `<button>`s with `aria-label="Previous"` / `"Next"`, only when `eligible.length > 1`.
  - Do not change rotation mechanics: single `setInterval` at `5000ms`, manual nav clears+restarts, visibility pause/resume. Styling only.

## Task 4 — Browse / Search / Seasonal
Files: `src/pages/BrowsePage.tsx`, `src/pages/SearchPage.tsx`, `src/pages/SeasonalPage.tsx`

- Replace ad-hoc `card-grid`-as-toolbar with a proper `.kuro-toolbar`/`.kuro-filter` layout; filter "chips" get refined active state.
- Page header via `.kuro-page-head`; meaningful eyebrows (`DISCOVER`, `SEARCH`, `THIS SEASON`).
- Premium empty / error / end-of-results states using `.kuro-panel`.
- Consistent 5-col grid, refined "Load more" button.

## Task 5 — Anime Detail page (largest cleanup)
File: `src/pages/AnimeDetailPage.tsx`

- Migrate inline-styled two-column layout to design-system classes / a new `.kuro-detail-layout` grid (responsive: collapses under 900px).
- Player frame + control bar unified as one `.kuro-panel` with rounded corners and ambient shadow.
- Episode sidebar → refined `.kuro-episodes-panel` (glass, sticky, custom scrollbar, active row with accent bar + glow).
- Info block, chips, and actions use `.kuro-chip`, `.kuro-btn`; meaningful eyebrow (`NOW SHOWING`).
- Preserve all player/source/subtitle/audio logic and keyboard shortcuts unchanged.

## Task 6 — Watch page
File: `src/pages/WatchPage.tsx`

- Replace non-system Tailwind (`bg-black`, `text-gray-400`, `card`, `btn-primary`, spinner) with design-system equivalents.
- Premium loading state (skeleton/branded) instead of full-screen spinner; premium error/empty `.kuro-panel`.
- Player frame, action row, jump panel, episode strip, now-playing sidebar: apply refined surfaces, spacing, hover.
- Meaningful eyebrow (`NOW PLAYING` / `EPISODES` / `RELATED` / `MORE LIKE THIS`).
- Preserve all playback, resume, auto-next, history, and reaction logic.

## Task 7 — History / Watchlist / Profile / Settings
Files: `src/pages/HistoryPage.tsx`, `src/pages/WatchlistPage.tsx`, `src/pages/ProfilePage.tsx`, `src/pages/SettingsPage.tsx`

- Migrate to `.kuro-page-head`; meaningful eyebrows (`HISTORY`, `MY LIST`, `PROFILE`, `SETTINGS`).
- History rows & settings rows: refined `.kuro-panel` containers, hover, progress-bar gradient.
- Profile: premium stat cards (`.kuro-stat` upgrade), taste panel.
- Settings: section list + content panel as glass; refined form fields/toggles.
- Watchlist: refined card grid + remove button; premium empty state.

## Task 8 — Auth pages (Login / Register)
Files: `src/pages/LoginPage.tsx`, `src/pages/RegisterPage.tsx`

- Premium split layout: richer gradient/ambient art panel, glass form card, refined fields with floating focus ring, gradient submit button, polished error note.
- Keep `kuro-auth` structure and all form/validation logic.

## Task 9 — Final consistency & cleanup pass
- Grep for leftover `OBSIDIAN /`, stray Tailwind utilities (`text-gray-`, `bg-black`, `btn-primary`, `card p-`), and inline `style={{...}}` that should be classes; migrate or justify.
- Ensure consistent page padding, section rhythm, headings scale.
- Confirm responsive breakpoints still behave: `useIsCompact` = 820px (compact/rail/bottom-nav); CSS breakpoints at 1180 / 900 / 720; landscape-phone (`max-height:480px`) rules intact.
- Confirm keyboard focus visible and no console errors.

---

## Per-page acceptance checks (definition of done)
- Every route uses `.kuro-page-head` (or hero) with a meaningful eyebrow; no `OBSIDIAN / 0X` remains.
- No stray non-system utilities (`text-gray-*`, `bg-black`, `btn-primary`, `card p-*`) or one-off inline `style` blocks that should be classes.
- Cards, panels, buttons, chips, and form fields all read from the shared tokens/utilities (no per-page color literals except gradients defined in CSS).
- Keyboard focus ring visible on interactive elements; `prefers-reduced-motion` disables new animations.
- Layout holds at 1440 / 1024 / 820 / 390 widths and landscape phone; no horizontal overflow.
- All four vitest suites pass; `tsc` + `vite build` clean; no console errors.

## Risks
- Large inline-style migration in AnimeDetail/Watch could regress layout → migrate incrementally, verify visually after each page.
- Hero refactor could break `HomePage.test.ts` → honor the DOM contract above; run vitest after Task 3.
- Motion additions must respect reduced-motion.

## Validation
1. `npm run lint:frontend`
2. `npm test --workspace=apps/frontend` (vitest run — all four suites)
3. `npm run build:frontend` (runs `tsc` then `vite build`)
4. Manual: load each route at desktop + mobile widths; check hero, cards hover, detail two-col collapse, watch player, auth split, settings.
5. Confirm no console errors and keyboard focus visible.

## Out of scope
- Backend/API/store/hook logic, new features, palette replacement, light theme.
- Hand-editing `apps/frontend/dist/` (build output) — regenerate via `npm run build:frontend` only.