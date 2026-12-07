# HLS Playback Fix — Implementation Plan (approved: Option 1)

## Root cause (confirmed, read-only)
- Backend/proxy fully functional (curl: `/sources` 200; master 200; level-0 media 200; segment 200 `video/mp2t`, content-length 3224576, `connection: close`, 3.2 MB in 2.8 s via :5173).
- The "1560 s single segment" is the **default subtitle playlist** (normal), not the cause.
- hls.js selects **level 0 = 1080p** (first `#EXT-X-STREAM-INF`, ~3.2 MB / 4 s segment). On the client these exceed `fragLoadingTimeOut` (15 s, `useHls.ts:108`) → XHR cancelled at ~15 s (the 719 KB partial) → infinite `networkError - fragLoadTimeOut level=0` → stuck at 0:00.
- Why level 0: `startLevel` auto (-1) + `capLevelToPlayerSize` + the `QualitySelector` render side-effect (`setQuality('480p')` in render body) apply the cap *after* hls.js already began fetching level 0.

## Changes

### 1. `apps/frontend/src/components/player/useHls.ts`
- Add helpers:
  - `redactUrl(url)` → origin+pathname+`?[redacted]` (strip signed tokens).
  - `classifyHlsError({type,details})` → category string.
- Add `const pendingAutoRestoreRef = useRef(false);`.
- Remove now-unused `connection`/`dataSaver` locals.
- `MANIFEST_PARSED`: pick highest level with `height <= 480` (else lowest index), set `hls.currentLevel` + `setCurrentLevel`, set `pendingAutoRestoreRef.current = true`, log `initial level=… ABR resumes after first buffered fragment`.
- Add `FRAG_BUFFERED` handler: if `pendingAutoRestoreRef.current`, set `hls.currentLevel = -1`, `setCurrentLevel(-1)`, clear flag, log restore.
- Enhance `ERROR` handler: compute `category`, `level`, `duration`, `status`, redacted `url`; `console.warn/error` one structured line; keep existing fatal network-retry / media-recovery logic unchanged. Do not change timeouts/retries.

### 2. `apps/frontend/src/components/watch/QualitySelector.tsx`
- Move `setQuality('480p')` out of render body into `useEffect(() => { setQuality('480p'); }, [setQuality]);` (removes render side-effect racing hls.js). No UI change; manual selection preserved.

### 3. Regression tests (frontend, vitest)
- `useHls` initial level: mock levels `[1080,720,480,360,240,144]` → expect `currentLevel` = index of 480 (2).
- No level ≤480 (e.g., `[1080,720]`) → expect lowest index (1).
- After first `FRAG_BUFFERED` → expect `currentLevel` reset to -1 (auto).
- (If no frontend test harness exists, add a minimal one or document that tests are pending harness setup.)

### 4. Verification
- `npx tsc --noEmit` (frontend), `npm run build` (frontend), backend `vitest run` (unchanged, 25 pass).
- Explicitly: real-browser playback NOT verified in this environment.

## Constraints honored
- No timeout/retry increases; no permanent 480p cap; ABR restored after first buffer; quality options preserved; no provider/URL hardcoding; no architecture change; no unrelated edits; no commit/push.