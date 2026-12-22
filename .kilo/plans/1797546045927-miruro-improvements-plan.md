# Anime Streaming Platform — Master Enhancement Plan v2
## Outshining Miruro: Productivity + Appearance + Innovation

## Vision

Transform our anime streaming platform from a solid Miruro competitor into the definitive anime streaming experience. Every feature must be **functional, tested, and production-grade** — not just present. We will match Miruro's best features, surpass them where possible, and introduce **novel capabilities** that no existing anime streaming site offers.

---

## Part 0: Database Schema (New Tables Required)

All user-facing features require persistent storage. Add these tables to the backend Prisma schema:

```prisma
model UserPreference {
  id              String   @id @default(cuid())
  userId          String   @unique
  titleLanguage   String   @default("romaji") // romaji | english | native
  hideSpoilers    Boolean  @default(false)
  autoSkipIntro   Boolean  @default(false)
  autoSkipOutro   Boolean  @default(false)
  autoNextEpisode Boolean  @default(true)
  autoNextDelay   Int      @default(5) // seconds
  forceMaxQuality Boolean  @default(false)
  audioBoost      Boolean  @default(false)
  theaterMode     Boolean  @default(false)
  subtitleOffset  Float    @default(0)
  accentColor     String   @default("#6366f1")
  theme           String   @default("system") // light | dark | system
  reducedMotion   Boolean  @default(false)
  highContrast    Boolean  @default(false)
  dyslexiaFont    Boolean  @default(false)
  colorblindMode  String?  // protanopia | deuteranopia | tritanopia
  anilistToken    String?  // encrypted
  anilistUserId   Int?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}

model WatchProgress {
  id          String   @id @default(cuid())
  userId      String
  animeId     Int      // AniList ID
  episode     Int
  position    Float    // seconds
  duration    Float    // seconds
  completed   Boolean  @default(false)
  lastWatched DateTime @default(now())
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@unique([userId, animeId, episode])
  @@index([userId, lastWatched])
}

model WatchHistory {
  id          String   @id @default(cuid())
  userId      String
  animeId     Int
  episode     Int
  watchedAt   DateTime @default(now())
  duration    Float    // seconds watched

  @@index([userId, watchedAt])
}

model PartyRoom {
  id          String   @id @default(cuid())
  hostId      String
  animeId     Int
  episode     Int
  position    Float    @default(0)
  isPlaying   Boolean  @default(false)
  createdAt   DateTime @default(now())
  expiresAt   DateTime
  participants PartyParticipant[]
}

model PartyParticipant {
  id        String   @id @default(cuid())
  roomId    String
  userId    String
  joinedAt  DateTime @default(now())
  room      PartyRoom @relation(fields: [roomId], references: [id], onDelete: Cascade)

  @@unique([roomId, userId])
}

model UserAchievement {
  id          String   @id @default(cuid())
  userId      String
  achievement String   // e.g. "first_episode", "binge_10", "streak_7"
  unlockedAt  DateTime @default(now())

  @@unique([userId, achievement])
}

model Notification {
  id        String   @id @default(cuid())
  userId    String
  type      String   // new_episode | recommendation | party_invite | achievement
  title     String
  body      String
  link      String?
  read      Boolean  @default(false)
  createdAt DateTime @default(now())

  @@index([userId, read, createdAt])
}

model CustomTheme {
  id        String   @id @default(cuid())
  userId    String?
  name      String
  isPublic  Boolean  @default(false)
  variables String   // JSON string of CSS variables
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

---

## Part 1: Miruro Feature Parity

### 1.1 Skip Intro/Outro (Smart + Manual)

**Backend:**
- Add to `Provider.ts` StreamSource: `intro?: {start: number; end: number}`, `outro?: {start: number; end: number}`, `skipTimesSource?: 'provider' | 'detected' | 'none'`
- Each provider adapter: extract `intro`/`outro` from upstream response if present (Consumet provides `intro`/`outro` in some endpoints)
- Aggregator: pass through `intro`/`outro` in `_merge()` — include in merged data under `_sources` provenance
- Backend route `/api/anime/{id}/episodes/{ep}/sources`: return skip times

**Frontend:**
- `SkipIntroButton.tsx`: floating button, appears when `currentTime >= intro.start - 5` and `currentTime < intro.end`. Click seeks to `intro.end`.
- Auto-skip: if `autoSkipIntro` setting enabled, auto-seek when `currentTime >= intro.start`. Show "Skipped intro" toast (2s).
- Keyboard: `Shift+Enter` triggers skip (intro if in range, else outro)
- Persist detected timestamps in IndexedDB: key `skip_times_${animeId}_${episode}`, value `{intro, outro, confidence, detectedAt}`
- **Smart Auto-Skip (NOVEL)**: When no provider timestamps, use client-side audio fingerprinting:
  1. Capture audio from `<video>` via `MediaElementAudioSourceNode`
  2. Analyze first 120s in 5s windows using `AnalyserNode` FFT
  3. Compute spectral centroid + energy per window
  4. Detect repeating pattern (intro music is identical across episodes): compare window fingerprints, if 3+ consecutive windows match a pattern seen in previous episode, mark as intro
  5. Store detected range in IndexedDB
  6. Confidence threshold: 0.7 (70% match) before showing skip button
  7. Fallback: if detection fails, no skip button shown (graceful)

### 1.2 Multiple Audio Tracks & Soft Subs

**Backend:**
- `StreamSource` already has `audio?: 'sub' | 'dub'`. Extend to `audioTracks: {label: string; lang: string; url: string; isDefault: boolean}[]`
- `subtitles: SubtitleTrack[]` already exists. Add `isForced?: boolean` and `offset?: number` to `SubtitleTrack`
- Providers: extract all audio/subtitle tracks from upstream

**Frontend:**
- Audio track selector: dropdown with language flags + labels
- Subtitle selector: dropdown with language + "Forced" badge
- Subtitle offset: +/- 0.5s buttons in subtitle menu, range -5s to +5s
- "Soft sub" badge when subtitles are separate VTT/SRT files (not burned in)

### 1.3 Server Switching (Multi-Source)

**Backend:**
- Add `healthScore: number` (0-100) to StreamSource based on recent success rate
- Add `provider: string` to StreamSource (already exists as sourceLabel, standardize)

**Frontend:**
- Source selector dropdown: provider name, quality, health score (color-coded: green >80, yellow 50-80, red <50)
- Auto-failover: on HLS error or 3 consecutive stalls, automatically switch to next source. Show "Switched to {provider}" toast.
- "Retry source" button

### 1.4 AniList Progress Sync

**Backend:**
- `POST /api/anilist/progress`: body `{mediaId, progress, status}` → AniList `SaveMediaListEntry` mutation
- Requires AniList OAuth token (stored encrypted per user in UserPreference.anilistToken)
- `GET /api/anilist/auth/url`: returns AniList OAuth URL
- `GET /api/anilist/auth/callback`: handles OAuth callback, stores token

**Frontend:**
- "Connect AniList" button in settings/profile
- OAuth flow: redirect to AniList → callback → store token
- Progress tracking: `useWatchProgress` hook tracks currentTime/duration
- At 80% threshold (configurable), call `POST /api/anilist/progress`
- Show sync status: syncing (spinner), synced (checkmark), failed (retry button)
- AutoList: create "Miruro" custom list, add watched episodes

### 1.5 Continue Watching (Enhanced)

- Backend: `GET /api/user/progress?animeId=X` → returns last position + episode
- Backend: `POST /api/user/progress` → saves position
- Frontend: ResumePrompt shows "Resume from X:XX" with thumbnail
- "Skip recap" option: if smart skip detected recap, offer "Skip to story" button
- Continue watching row on homepage: horizontal scroll with progress bars
- Clear history button in settings

### 1.6 Keyboard Shortcuts (Comprehensive)

Implement in VideoPlayer.tsx `useEffect` keydown handler. Full list:

| Key | Action |
|-----|--------|
| Space / K | Play/Pause |
| J / ← | Seek back 10s |
| L / → | Seek forward 10s |
| ↑ / ↓ | Volume up/down 5% |
| M | Mute toggle |
| F | Fullscreen toggle |
| T | Theater mode toggle |
| C | Toggle captions |
| P / B | Previous/next episode |
| S | Screenshot |
| I | Picture-in-picture |
| 0-9 | Jump to 0%-90% |
| , / . | Speed down/up |
| Shift+Enter | Skip intro/outro |
| ? | Show shortcut help overlay |
| Esc | Exit fullscreen/theater/close menus |
| Hold Space | 2x speed while held |

- Ignore keys when focused on input/textarea
- Show shortcut help overlay (modal) on `?`
- Persist custom keybindings in player store (future)

### 1.7 Screenshot Button
- Canvas `drawImage(video, 0, 0, video.videoWidth, video.videoHeight)`
- Add timestamp watermark (bottom-right corner, semi-transparent)
- Download as PNG with filename `{animeTitle}_ep{episode}_{timestamp}.png`
- Show toast: "Screenshot saved"
- Keyboard: `S`

### 1.8 Audio Boost
- Web Audio API: `AudioContext` → `MediaElementAudioSourceNode` → `GainNode` → `destination`
- Toggle button in volume control (speaker with boost indicator)
- Max gain: 2.0x
- Persist in player store
- Cleanup AudioContext on unmount

### 1.9 Force Max Quality (AHD)
- Toggle in player settings (gear icon → "Force Max Quality")
- When enabled: set quality to highest available level, disable auto
- Show "AHD" badge in quality selector button
- Persist in player store

### 1.10 Theater Mode
- Toggle: `T` key or button
- CSS: video container expands to 90vw, episode rail shrinks to sidebar
- Persist preference
- Exit on Esc

### 1.11 Seek Thumbnails
- **Backend**: Add `thumbnailUrl?: string` to StreamSource (sprite URL or per-frame)
- **HLS**: Check for `#EXT-X-I-FRAME-STREAM-INF` in manifest
- **Frontend**: On progress bar hover, show tooltip with:
  - Time (MM:SS)
  - Thumbnail (if available) or gradient placeholder
- Use `video.currentTime` seek preview if no thumbnails available

### 1.12 Subtitle Timing Offset (UI)
- Already have `subtitleOffset` in store
- Add +/- 0.5s buttons in subtitle menu
- Show current offset: "Offset: +1.5s"
- Range: -5s to +5s
- Persist preference

### 1.13 Auto Play Next Episode
- Already have AutoNextOverlay. Enhance:
  - Configurable delay: 3s/5s/10s (default 5s)
  - Cancel button
  - Toggle in settings
  - Show next episode title + thumbnail in overlay

### 1.14 Auto Skip Intro/Outro
- Toggle in settings (per-intro and per-outro)
- When enabled and intro/outro timestamps available, auto-seek past
- Show "Skipped intro" toast (1.5s, non-blocking)
- Don't auto-skip if user manually seeks back into intro

### 1.15 Mobile Touch Gestures
- Swipe left/right on video: seek ±10s (with visual feedback)
- Double-tap left (left 1/3 of screen): seek -10s
- Double-tap right (right 1/3): seek +10s
- Double-tap center: play/pause
- Long press (500ms): 2x speed while held
- Pinch: zoom (optional, advanced)
- Show gesture feedback: animated "±10s" text, play/pause icon
- Vibration feedback on supported devices

### 1.16 Airing Schedule Page
- **Backend**: `GET /api/anime/schedule?date=YYYY-MM-DD&timezone=UTC`
  - AniList GraphQL: `Page { airingSchedules(airingAt_greater: X, airingAt_lesser: Y) { airingAt episode media { id title coverImage } } }`
- **Frontend**: `/schedule` page
  - Day selector (today + 6 days forward)
  - Grid of airing anime: image, title, episode, air time, countdown
  - "Add to calendar" button (generates .ics file)
  - Filter by: subscribed, all, genre
  - Notification toggle per anime

### 1.17 Advanced Filtering
- **Backend**: Extend `/api/anime/browse` to accept: `country`, `source`, `audio` (sub/dub), `tags`, `sort` (popularity/rating/trending/newest/oldest)
- **AniList GraphQL**: Add `countryOfOrigin`, `source`, `tag_in`, `sort` params
- **Frontend**: Filter panel (collapsible sidebar on desktop, bottom sheet on mobile)
  - All filters: genre, status, format, season, year, country, source, audio, tags
  - Sort dropdown
  - "Clear all" button
  - URL-synced: `?genre=Action&year=2024&sort=trending` (shareable)
  - Filter chips above results (already implemented per memory)

### 1.18 Hide Spoilers
- Settings toggle
- CSS: `.spoiler-blur { filter: blur(8px); transition: filter 0.3s; }`
- On hover: remove blur
- Apply to: episode thumbnails, episode titles, anime descriptions
- "Reveal all" button

### 1.19 Title Language Preference
- Settings: dropdown (Romaji / English / Native)
- Apply everywhere: anime cards, detail page, search, watch page, history
- Utility function: `getTitle(anime, preference)` → returns appropriate title
- Persist in UserPreference + localStorage (offline)

### 1.20 Episode Thumbnails in Grid
- Backend: AniList provides `streamingEpisodes` with thumbnails for some anime
- Frontend: show thumbnail on hover (tooltip with image)
- Fallback: gradient with episode number

### 1.21 Filler/Mixed Canon Badges
- Backend: pass through `filler` boolean from AniList episode data
- Frontend: badge on episode card:
  - "Filler" (yellow badge) when `filler === true`
  - "Mixed Canon" (orange badge) when `filler === 'mixed'`
  - No badge for canon (default)
- Filter option: "Hide filler episodes"

### 1.22 Related Anime & Recommendations
- Backend: AniList `recommendations` and `relations` queries
- Frontend: enhance RelatedRail with:
  - "Sequels & Prequels" section
  - "More like this" section (recommendations)
  - "Same studio" section
  - Click to navigate

### 1.23 Characters & Voice Actors
- Backend: `GET /api/anime/{id}/characters` → AniList characters + staff
- Frontend: new section on AnimeDetailPage
  - Character cards: image, name, role (main/supporting)
  - VA info: name, image, language
  - Click character → search for other anime with that character

### 1.24 Download Links
- Backend: provide `downloadUrl?: string` in StreamSource when upstream supports it
- Frontend: download button on episode (when available)
- Show file size estimate (if provided by upstream)
- Progress indicator for downloads

### 1.25 AniList OAuth Login
- Frontend: "Connect AniList" button → redirect to AniList OAuth
- Backend: `/api/anilist/oauth/callback` → exchange code for token → store encrypted
- Show connection status: connected (username + avatar) / not connected
- Disconnect option (revoke token)

---

## Part 2: Novel Features (Genuinely New)

### 2.1 AI Mood Match Recommendations

**Concept**: Natural language anime recommendations based on mood/description.

**Backend:**
- `POST /api/recommendations/mood` body: `{query: string, limit?: number}`
- Algorithm:
  1. Parse mood keywords from query (e.g., "uplifting" → genres: Comedy, Slice of Life; "dark" → Horror, Psychological, Thriller)
  2. Fetch candidate anime from AniList by parsed genres/tags
  3. Score each candidate:
     - Genre match: +2 per matching genre
     - Tag match: +1 per matching tag
     - Rating: +0.1 per 0.1 rating (max +1)
     - Popularity: +0.05 per 10k popularity (max +1)
     - User history boost: +3 if similar to highly-rated watched anime
  4. Return top N with score + reason ("Matches your mood: uplifting, short, comedy")
- No external AI API needed — keyword-based scoring is sufficient and fast

**Frontend:**
- "Mood Match" section on homepage
- Text input: "What are you in the mood for?"
- Suggested mood chips: Uplifting, Dark, Short & Sweet, Binge-worthy, Comfort watch, Mind-bending, Emotional, Action-packed
- Results: anime cards with match score badge + reason text
- "Try another mood" button

### 2.2 Smart Auto-Skip (Audio Fingerprinting)

**Concept**: Detect intro/outro even without API timestamps.

**Implementation (client-side only):**
1. On video load, capture audio via `MediaElementAudioSourceNode` → `AnalyserNode`
2. Sample first 120s in 5s windows
3. For each window, compute: spectral centroid, spectral rolloff, zero-crossing rate, RMS energy
4. Store fingerprint array in IndexedDB per (animeId, episode)
5. On subsequent episodes of same anime, compare fingerprints:
   - Find longest matching sequence of windows (min 3 consecutive matches)
   - If match found with confidence > 0.7, mark as detected intro
6. Show "Skip Intro" button during detected range
7. Cache results; re-detect if user reports incorrect

**Fallback**: If detection fails or confidence < 0.7, no skip button shown

### 2.3 Watch Together / Party Mode

**Backend (WebSocket):**
- `ws://backend/party/{roomId}` — WebSocket endpoint
- Room creation: `POST /api/party/create` → `{roomId, shareUrl}`
- Room join: `WS /party/{roomId}?token=JWT`
- Messages:
  - `{type: 'sync', position: number, isPlaying: boolean}` — host broadcasts
  - `{type: 'chat', message: string, userId: string}` — chat message
  - `{type: 'reaction', emoji: string, userId: string}` — floating reaction
  - `{type: 'join', userId, username}` / `{type: 'leave', userId}` — presence
- Host controls: only host can play/pause/seek; others follow
- "Follow host" mode: participants auto-sync to host position
- Room expires after 24h of inactivity

**Frontend:**
- "Watch Together" button on watch page → creates room → shows shareable link
- Party UI: video player + chat sidebar + participant list
- Floating emoji reactions over video
- "Follow host" toggle
- Copy link button

### 2.4 Visual Search (trace.moe)

**Backend:**
- `POST /api/search/visual` body: `{image: base64}` → proxy to trace.moe API
- Returns: `{results: [{anime, episode, timestamp, similarity, video, image}]}`
- Rate limit: 5 requests/min per user (trace.moe limit)

**Frontend:**
- "Search by screenshot" button in search page
- Drag-and-drop image upload or paste from clipboard
- Show results: anime card + episode + timestamp + similarity %
- "Watch this scene" button → navigates to episode at timestamp

### 2.5 Anime Stats Dashboard

**Backend:**
- `GET /api/user/stats` → aggregated watch data:
  - Total episodes watched, total hours
  - Genre distribution (count per genre)
  - Studio breakdown (count per studio)
  - Seasonal heatmap (episodes per month)
  - Top 10 anime (by watch time)
  - Watching streak (consecutive days)
  - "Anime personality" (determined by top genres: Shonen Enthusiast, Slice of Life Connoisseur, Isekai Addict, etc.)

**Frontend:**
- `/stats` page with:
  - Summary cards: total hours, episodes, anime completed, current streak
  - Genre pie chart (recharts or chart.js)
  - Studio bar chart
  - Seasonal heatmap (calendar grid)
  - Top 10 list
  - "Your Anime Personality" card with shareable image
  - "Year in Anime" summary (shareable)

### 2.6 Smart Resume (Skip Recap)

**Concept**: When resuming, detect recap and offer to skip.

**Implementation:**
- On resume (initialTime > 0), analyze audio from 0 to initialTime
- Compare spectral features with previous episode's ending (stored in IndexedDB)
- If match found (recap detected), show "Skip recap" button
- Auto-skip if `autoSkipRecap` setting enabled

### 2.7 Adaptive Quality (Network-Aware ABR)

- Monitor `navigator.connection.effectiveType` + actual segment download speed
- If buffering detected (3 stalls in 10s): drop to next lower quality
- If stable for 30s at lower quality: attempt upgrade
- Show "Auto" badge with current effective quality
- User can override with manual selection (disables auto)

### 2.8 PWA Offline Mode

- Service worker: cache-first for assets, network-first for API
- IndexedDB: store episode metadata, watch progress, downloaded episodes
- "Download for offline" button on episodes (when source supports download)
- Offline indicator: "You're offline" banner
- Sync progress when back online

### 2.9 Anime Trivia & Quiz

**Backend:**
- `GET /api/trivia?count=10&difficulty=easy|medium|hard`
- Generate questions from AniList data:
  - "What studio produced {anime}?" (multiple choice)
  - "In what year did {anime} air?" (multiple choice)
  - "Who voiced {character} in {anime}?" (multiple choice)
  - "Which genre does {anime} belong to?" (multiple choice)
- Return: `{questions: [{question, options, correctIndex, animeId, animeImage}]}`

**Frontend:**
- `/quiz` page with:
  - Question cards with 4 options
  - 15s timer per question
  - Score tracking
  - Results screen with shareable score
  - "Guess the anime from screenshot" mode (uses trace.moe)

### 2.10 Custom Player Themes

- Theme engine: CSS variables for player colors
- Built-in themes: Default (indigo), Midnight (blue), Sakura (pink), Neon (cyan), Retro (amber), Forest (green)
- Custom theme creator: color pickers for primary, secondary, accent, background
- Share via URL: `?theme=base64encoded`
- Persist in player store + UserPreference

### 2.11 Accessibility First

- Full keyboard navigation: Tab through all elements, Enter to select, Esc to close
- ARIA: `role="application"` on player, `aria-label` on all controls, `aria-live="polite"` for time updates
- Screen reader: announce play/pause, seek, volume changes
- High contrast mode: increased contrast, thicker borders
- Dyslexia font: OpenDyslexic (toggle in settings)
- Reduced motion: respect `prefers-reduced-motion`, disable animations
- Colorblind modes: protanopia/deuteranopia/tritanopia color adjustments
- Closed captions: always available, not just when audio on
- Focus indicators: visible focus ring on all interactive elements
- Skip to content link

### 2.12 Smart Prefetching

- When `currentTime / duration > 0.8`, prefetch next episode's source URL
- Pre-resolve DNS for CDN domains: `<link rel="dns-prefetch" href="//cdn.example.com">`
- Cache next episode's HLS manifest in service worker
- Show "Next episode ready" indicator (subtle green dot)

### 2.13 Anime Discovery Feed

- Vertical scroll feed (like TikTok/Reels) of anime trailers
- Fetch trailers from AniList (trailer field) + YouTube
- Snap scrolling: one item per viewport
- Like/save/share buttons
- "Watch full episode" CTA
- Personalized: weight by user's genre preferences

### 2.14 Watch History Heatmap

- GitHub-style contribution heatmap
- Backend: `GET /api/user/watch-heatmap` → `{dates: {YYYY-MM-DD: minutesWatched}}`
- Frontend: 52-week grid (7 rows × 52 columns)
- Color intensity based on minutes watched
- Click day → tooltip with watched anime list
- Streak counter: "🔥 47 day streak!"

### 2.15 Smart Notifications

- Backend: cron job (every 15 min) checks AniList for new episodes of watchlisted anime
- Web Push API: request permission, store subscription
- In-app notification center (bell icon with badge)
- Notification types: new_episode, recommendation, party_invite, achievement
- Preferences: per-anime toggle, global toggle, quiet hours

---

## Part 3: Appearance & Design System

### 3.1 Design Tokens

```css
:root {
  /* Colors */
  --color-bg-primary: #0a0a0f;
  --color-bg-secondary: #14141f;
  --color-bg-tertiary: #1e1e2e;
  --color-bg-elevated: #252538;
  --color-text-primary: #f0f0f5;
  --color-text-secondary: #a0a0b0;
  --color-text-muted: #606070;
  --color-accent: var(--user-accent, #6366f1);
  --color-accent-hover: #818cf8;
  --color-success: #22c55e;
  --color-warning: #f59e0b;
  --color-error: #ef4444;
  --color-info: #3b82f6;

  /* Spacing */
  --space-1: 0.25rem;
  --space-2: 0.5rem;
  --space-3: 0.75rem;
  --space-4: 1rem;
  --space-6: 1.5rem;
  --space-8: 2rem;
  --space-12: 3rem;

  /* Typography */
  --font-sans: 'Inter', system-ui, -apple-system, sans-serif;
  --font-mono: 'JetBrains Mono', 'Fira Code', monospace;
  --text-xs: 0.75rem;
  --text-sm: 0.875rem;
  --text-base: 1rem;
  --text-lg: 1.125rem;
  --text-xl: 1.25rem;
  --text-2xl: 1.5rem;
  --text-3xl: 1.875rem;

  /* Shadows */
  --shadow-sm: 0 1px 2px rgba(0,0,0,0.3);
  --shadow-md: 0 4px 6px rgba(0,0,0,0.4);
  --shadow-lg: 0 10px 15px rgba(0,0,0,0.5);
  --shadow-glow: 0 0 20px var(--color-accent);

  /* Radii */
  --radius-sm: 0.375rem;
  --radius-md: 0.5rem;
  --radius-lg: 0.75rem;
  --radius-xl: 1rem;
  --radius-full: 9999px;

  /* Transitions */
  --transition-fast: 150ms ease;
  --transition-normal: 250ms ease;
  --transition-slow: 350ms ease;
}
```

### 3.2 Glassmorphism
- Overlays: `backdrop-filter: blur(12px); background: rgba(20,20,31,0.7);`
- Player controls: glassmorphic bottom bar
- Modals: glassmorphic backdrop
- Cards on hover: subtle glass effect

### 3.3 Animations
- Page transitions: fade + slight slide (200ms)
- Card hover: scale(1.02) + shadow glow
- Player controls: fade in/out (300ms)
- Episode grid: stagger fade-in (50ms per item)
- Loading: anime-themed spinner (rotating circle with gradient)
- Skeleton: shimmer effect (already have)

### 3.4 Responsive Design
- Mobile: 2 columns, bottom nav, full-width player
- Tablet: 3-4 columns, collapsible sidebar
- Desktop: 5-6 columns, persistent sidebar
- Ultrawide: 7-8 columns, max-width container

### 3.5 Typography
- Primary: Inter (variable font, 300-800 weight)
- Monospace: JetBrains Mono (timestamps, code)
- Anime titles: slightly larger, medium weight
- Body: regular weight, 1.5 line height

---

## Part 4: Productivity Features

### 4.1 Command Palette (Ctrl+K / Cmd+K)
- Global modal overlay
- Search across: anime titles, episodes, settings, pages, actions
- Fuzzy matching (fuse.js)
- Keyboard navigation: arrows to navigate, Enter to select, Esc to close
- Recent searches shown when empty
- Quick actions: "Toggle dark mode", "Go to settings", "Skip intro"

### 4.2 URL State Sync
- All filters, search queries, page numbers, sort in URL params
- `useSearchParams` hook (React Router)
- Shareable links for any view state
- Browser back/forward works correctly
- Deep linking: `/anime/123?ep=5&audio=dub&t=120` → opens episode 5, dub, at 2:00

### 4.3 Batch Operations
- Episode grid: "Select all" checkbox
- Actions: "Mark all as watched", "Add all to watchlist", "Download all"
- Confirmation dialog before bulk action

### 4.4 Smart Search
- Autocomplete with thumbnails (already have SearchAutocomplete)
- Inline filters: "naruto 2023 action" → parses and filters
- Recent searches (localStorage, last 10)
- Trending suggestions when empty
- Search by AniList ID: "anilist:12345"

### 4.5 Quick Actions (Context Menu)
- Right-click on anime card: "Add to watchlist", "Mark as watched", "Share", "Open in new tab"
- Long-press on mobile for same
- Keyboard: `W` to add to watchlist, `M` to mark watched

---

## Part 5: Performance & Reliability

### 5.1 Service Worker
- Cache-first: static assets (JS, CSS, images, fonts)
- Network-first: API responses (stale-while-revalidate)
- Offline fallback: cached pages + "You're offline" banner
- Background sync: queue progress updates, sync when online

### 5.2 Image Optimization
- WebP/AVIF with JPEG fallback
- Lazy loading with blur placeholder (LQIP)
- Responsive images (srcset with 3 sizes)
- CDN integration (if available)

### 5.3 Bundle Optimization
- Route-based code splitting (React.lazy)
- Dynamic imports for heavy components (VideoPlayer, charts, quiz)
- Tree shaking (Vite handles this)
- Preload critical assets (fonts, hero images)

### 5.4 Error Recovery
- Retry failed requests: 3 attempts with exponential backoff (1s, 2s, 4s)
- User-friendly error messages (not raw HTTP errors)
- "Try again" button on all error states
- Offline detection: show "You're offline" banner, disable network features

### 5.5 Performance Monitoring
- Web Vitals: LCP, FID, CLS tracking
- Custom metrics: video start time, buffering ratio, quality switches
- Error tracking: Sentry or similar (optional)
- Performance budget in CI: bundle size < 500KB gzipped

---

## Part 6: Security & Privacy

### 6.1 Privacy First
- No tracking/analytics without explicit consent
- No registration required (AniList OAuth optional)
- Local-first data storage (IndexedDB for preferences)
- Data export: download all user data as JSON
- Data delete: clear all local + server data

### 6.2 Content Security
- CSP headers: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self' https:`
- XSS prevention: sanitize all user input (DOMPurify)
- CSRF: SameSite cookies + CSRF token on state-changing requests
- Rate limiting: already implemented in aggregator

### 6.3 Secure Streaming
- All streams proxied through backend (already done)
- No direct CDN URL exposure
- Token-based stream access (expiring URLs, 1h TTL)
- CORS restricted to frontend origin

---

## Implementation Priority (Final)

### Tier 1 — Core Experience (Week 1-2)
1. Skip intro/outro (B1 + smart detection)
2. AniList progress sync (OAuth + auto-update)
3. Seek thumbnails + screenshot
4. Expanded keyboard shortcuts + help overlay
5. Mobile touch gestures

### Tier 2 — Discovery & UX (Week 3-4)
6. Airing schedule page
7. Advanced filtering (backend + UI)
8. Episode thumbnails + filler badges
9. Characters & voice actors
10. Related anime & recommendations enhancement

### Tier 3 — Novel Features (Week 5-6)
11. AI Mood Match recommendations
12. Smart Auto-Skip (audio fingerprinting)
13. Watch Together / Party Mode
14. Visual Search (trace.moe)
15. Anime Stats Dashboard

### Tier 4 — Polish & Performance (Week 7-8)
16. PWA offline mode
17. Custom player themes
18. Accessibility (full WCAG 2.1 AA)
19. Smart prefetching
20. Anime discovery feed
21. Watch history heatmap
22. Smart notifications
23. Anime trivia & quiz
24. Command palette (Ctrl+K)

### Tier 5 — Infrastructure (Week 9-10)
25. Design system overhaul
26. Bundle optimization
27. Performance monitoring
28. Security hardening
29. Privacy compliance

---

## What Makes This Outshine Miruro

| Feature | Miruro | Our Platform (After) |
|---------|--------|---------------------|
| Skip intro | Manual button only | Smart auto-detect + manual + auto-skip + skip recap |
| Recommendations | Basic related | AI mood-match + personalized + visual search |
| Watch together | No | Real-time party mode with chat + reactions |
| Visual search | No | Screenshot → anime identification |
| Stats | No | Full analytics dashboard + personality + heatmap |
| Accessibility | Basic | Full WCAG 2.1 AA (screen reader, colorblind, dyslexia) |
| Offline | No | PWA offline mode |
| Player themes | Light/dark | Custom themes + community sharing |
| Keyboard shortcuts | Good (15) | Comprehensive (25+) |
| Mobile | Responsive | Touch gestures + swipe + long-press |
| AniList sync | Yes | Enhanced (auto-sync, AutoList, threshold, OAuth) |
| Multiple sources | Yes | Yes + health scores + auto-failover |
| Audio boost | Yes | Yes + Web Audio API |
| Anime4K | Yes | Not copying (niche, high cost) |
| Trivia/Quiz | No | Full trivia with leaderboard |
| Command palette | No | Ctrl+K global search |
| Discovery feed | No | TikTok-style vertical feed |
| Notifications | No | Smart push notifications |

## Novel Factor: "Something I've Never Done Before"

The **Smart Auto-Skip** (client-side audio fingerprinting) and **AI Mood Match** (natural language recommendations) represent genuinely novel approaches. No existing anime streaming site uses client-side audio analysis to detect intros, and no site offers mood-based natural language recommendations.

The **Anime Stats Dashboard** with "Your Anime Personality" is a shareable, viral feature. The **Watch Together** mode creates social engagement. The **Visual Search** (screenshot → anime) is a unique utility. Together, these create a value proposition no competitor offers.

## Technical Architecture

### New Backend Services
- `anilistOAuth.ts` — AniList OAuth2 flow + token storage
- `websocket.ts` — Party mode WebSocket server
- `recommendations.ts` — Mood match algorithm
- `trivia.ts` — Question generation
- `schedule.ts` — Airing schedule aggregation
- `notifications.ts` — Push notification service
- `stats.ts` — Watch analytics aggregation

### New Frontend Services
- `audioFingerprint.ts` — Smart auto-skip detection
- `moodMatch.ts` — AI mood recommendations client
- `partyMode.ts` — WebSocket party client
- `visualSearch.ts` — trace.moe integration
- `offlineStorage.ts` — IndexedDB wrapper
- `themeEngine.ts` — Custom theme system

### New Frontend Components
- `SkipIntroButton.tsx`, `ScreenshotButton.tsx`, `AudioBoostControl.tsx`
- `TheaterModeToggle.tsx`, `SeekThumbnails.tsx`, `CommandPalette.tsx`
- `PlayerThemeSelector.tsx`, `ShortcutHelpOverlay.tsx`, `NotificationBell.tsx`
- `PartyRoom.tsx`, `PartyChat.tsx`, `StatsDashboard.tsx`
- `GenreChart.tsx`, `YearInAnime.tsx`, `Heatmap.tsx`
- `QuizCard.tsx`, `DiscoveryFeed.tsx`

### New Frontend Pages
- `SchedulePage.tsx`, `StatsPage.tsx`, `QuizPage.tsx`
- `DiscoverFeedPage.tsx`, `PartyPage.tsx`

### Modified Files (Core)
- `Provider.ts` — add intro/outro, audioTracks, subtitleTracks, thumbnailUrl, downloadUrl, healthScore
- `VideoPlayer.tsx` — all player enhancements (skip, screenshot, boost, theater, seek thumbs, gestures)
- `usePlayerStore.ts` — 15+ new settings
- `WatchPage.tsx` — skip timestamps, auto-skip, party mode, smart resume
- `AnimeDetailPage.tsx` — characters, recommendations, schedule link
- `BrowsePage.tsx` — advanced filters
- `SettingsPage.tsx` — all new toggles
- `HomePage.tsx` — continue watching, mood match, discovery feed
- `animeController.ts` — pass through new fields, new routes
- `anilist.ts` — schedule, characters, progress sync
- `aggregator.py` — pass through skip timestamps, audio/subtitle tracks

---

## Risk Assessment

| Risk | Mitigation |
|------|-----------|
| Audio fingerprinting accuracy | Confidence threshold 0.7; fallback to no skip button; user can report incorrect |
| WebSocket scaling | Use Redis pub/sub for multi-instance; connection pooling |
| AniList rate limits | Cache responses; batch progress updates; respect 90 req/min limit |
| PWA complexity | Start with basic offline (assets only), add episode download later |
| Mobile performance | Lazy load heavy components; test on low-end devices |
| Accessibility compliance | Use axe-core in CI; manual testing with screen readers |
| Bundle size | Code splitting; performance budget in CI |

## Testing Strategy

- **Unit tests**: Each new service/utility (audioFingerprint, moodMatch, etc.)
- **Component tests**: Each new component (SkipIntroButton, ScreenshotButton, etc.)
- **Integration tests**: API endpoints (schedule, progress, recommendations, trivia)
- **E2E tests**: Full user flows (watch episode → sync progress → view stats)
- **Accessibility tests**: axe-core on all pages
- **Performance tests**: Lighthouse CI with budget

## Success Metrics

- Skip intro detection accuracy > 80%
- AniList sync success rate > 95%
- Page load time < 2s (LCP)
- Bundle size < 500KB gzipped
- Lighthouse score > 90
- Zero accessibility violations (axe-core)
- All existing tests still pass
