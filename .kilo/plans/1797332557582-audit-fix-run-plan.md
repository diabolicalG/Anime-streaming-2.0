# Audio Fix Plan

## Goal
Fix video audio so it plays reliably in all scenarios, with Boost as an opt-in feature that never silences playback.

## Branch
Create `fix/audio-playback` from `main` (do not work on main).

## Problems Confirmed

### 1. Every video routed through Web Audio on mount
**File:** `src/components/player/VideoPlayer.tsx` lines 634-654
**Issue:** `useEffect` runs `getAudioGraph(videoEl)` on mount (empty deps `[]`), creating an AudioContext + MediaElementAudioSourceNode immediately. The context starts suspended (browser autoplay policy), so `ctx.resume()` is called but may fail silently. Audio is routed through the graph but never reaches speakers.
**Effect:** Silent video until user clicks.

### 2. StrictMode double-mount failure
**File:** `src/services/audioGraph.ts` lines 50-53, 101-128
**Issue:** `destroyGraph` calls `ctx.close()` and deletes from WeakMap. In StrictMode, cleanup runs then re-mount runs. `getAudioGraph` checks `graphs.get(video)` — after destroy it's gone, so it creates a new context and calls `ctx.createMediaElementSource(video)` on the same element. This throws `InvalidStateError` because the element already has a source node (the old one was closed but the element still references it).
**Effect:** Console error, audio graph fails to create, no audio.

### 3. Audio reaches ctx.destination twice
**File:** `src/services/audioGraph.ts` lines 86-93
**Issue:** Wiring connects `gain → destination` AND `analysisGain → analyser → destination`. The analyser passes audio through, so the signal goes to speakers twice — once via gain, once via analyser. This causes doubled volume / phase cancellation.
**Effect:** Distorted or doubled audio.

### 4. ensureAudioContext() creates untracked context
**File:** `src/services/audioGraph.ts` lines 30-42
**Issue:** Creates a new AudioContext, resumes it, never closes it, never tracks it in `audioContexts` Set. Orphaned context.
**Effect:** Resource leak; extra suspended context.

### 5. Client-side intro/outro detection seeks during playback
**File:** `src/services/audioFingerprint.ts` (entire file)
**Issue:** `detectSkipTimes` seeks the video to 0, then to 5s, 10s, etc. while playback may be in progress. Uses `getAudioGraph` which creates the graph. Seeks during playback cause jarring UX.
**Effect:** Playback interruption, audio glitches during seeking.

### 6. useHls native HLS (iOS Safari) may silence with Boost
**File:** `src/components/player/useHls.ts` lines 144-145, 327-333
**Issue:** On iOS Safari, `nativeHls` is true and video plays natively (no hls.js). If Boost is enabled, `createMediaElementSource` routes audio through Web Audio. On iOS, this can silence audio because the native HLS audio track isn't compatible with MediaElementSource in some cases.
**Effect:** Silent video on iOS Safari when Boost is on.

## Required Behavior
- With Boost off, videos play natively. No AudioContext or MediaElementSource is created.
- Create the graph only from a user gesture when Boost is enabled.
- If Boost was saved as on, apply it on the first play gesture (center button, control bar, video click, or keyboard). Playback must never go silent while waiting.
- If the context can't reach "running", don't route the video into it.
- One graph per video element, one path to the speakers. Never close the context while that element is in use; close it on real unmount without breaking StrictMode.
- Turning Boost off after it was on sets gain to 1.0.
- Remove client-side intro/outro detection. Keep provider skipTimes.
- Hide Boost on native HLS (iOS Safari) unless verified to work.

## Implementation Plan

### Commit 1: Rewrite audioGraph.ts — lazy graph, no double destination, StrictMode-safe

**File:** `src/services/audioGraph.ts`

Changes:
1. Remove `ensureAudioContext()` entirely (no extra context).
2. Add `createAudioGraph(video, boostEnabled)`:
   - If boostEnabled is false, return null (no graph created, native playback).
   - Create AudioContext, attempt `ctx.resume()`.
   - If ctx.state !== 'running' after resume attempt, don't create source node — return null.
   - Create MediaElementSource only if context is running.
   - Wiring: `source → gain → destination` ONLY. Analysis branch: `source → analyser` (no destination connection). Analyser is read-only for skip detection (now removed, but keep for future).
   - Track graph in WeakMap.
   - Track mount generation for StrictMode safety.
3. Add `destroyGraph(video, generation)`:
   - Only destroy if generation matches (StrictMode: cleanup's generation != new mount's generation).
   - Use `setTimeout` to defer destruction, allowing re-mount to cancel it.
4. Add `applyBoost(graph, enabled)`:
   - If enabled: set gain to 1.5.
   - If disabled: set gain to 1.0.
   - If graph is null (context couldn't run), no-op.
5. Add `isGraphActive(video)` to check if a graph exists.

**StrictMode safety pattern:**
```
const mountGeneration = useRef(0);
useEffect(() => {
  const gen = ++mountGeneration.current;
  // ... create graph if needed ...
  return () => {
    // Deferred destroy: if re-mount happens before this runs,
    // the new mount increments generation and cancels destroy.
    const destroyGen = gen;
    setTimeout(() => {
      if (mountGeneration.current === destroyGen) {
        destroyGraph(videoEl, destroyGen);
      }
    }, 0);
  };
}, []);
```

### Commit 2: Rewrite VideoPlayer audio section — lazy graph, pending boost

**File:** `src/components/player/VideoPlayer.tsx`

Changes:
1. Remove `useEffect` that creates graph on mount (lines 634-654).
2. Add state: `pendingBoost` (boolean) — true if audioBoost was saved as on.
3. Add effect: when `audioBoost` changes to true:
   - If graph doesn't exist, set `pendingBoost = true` (don't create yet).
   - If graph exists, apply boost.
4. Add function `applyPendingBoost()`:
   - Called on user gestures (play, video click, keyboard, control bar).
   - If pendingBoost is true, create graph + apply boost, set pendingBoost = false.
5. Add `resumeAudio()` call on all user gesture handlers.
6. When `audioBoost` changes to false:
   - If graph exists, set gain to 1.0.
   - Don't destroy graph (keep for re-enabling).
7. Remove `detectSkipTimes` import and usage (lines 676-697).
8. Remove `detectedSkipTimes` state (keep `providerSkipTimes` only).
9. Hide Boost toggle when `nativeHls` is true (iOS Safari).

**User gesture handlers to update:**
- `handleVideoClick` (line 844): add `applyPendingBoost()` + `resumeAudio()`
- Central play button onClick (line 1126): add `applyPendingBoost()` + `resumeAudio()`
- Control bar play button (line 1177): add `applyPendingBoost()` + `resumeAudio()`
- Keyboard Space/KeyK (line 982): add `applyPendingBoost()` + `resumeAudio()`

### Commit 3: Remove audioFingerprint.ts and update imports

**File:** `src/services/audioFingerprint.ts` — DELETE entirely
**File:** `src/components/player/VideoPlayer.tsx` — Remove `detectSkipTimes` import and useEffect

### Commit 4: Update useHls.ts to expose nativeHls

**File:** `src/components/player/useHls.ts`
- Add `nativeHls: boolean` to `UseHlsResult` interface
- Return `nativeHls` from the hook (currently computed but not returned)

### Commit 5: Add tests

**New file:** `src/services/audioGraph.test.ts`
- Test: no AudioContext created when boost is off
- Test: graph created only when boost enabled + user gesture
- Test: context that can't reach "running" doesn't create source node
- Test: turning boost off sets gain to 1.0
- Test: StrictMode double-mount doesn't fail

**New file:** `src/components/player/VideoPlayer.audio.test.tsx`
- Test: audio plays natively when boost is off
- Test: boost applies on first play gesture
- Test: boost hidden on native HLS

### Commit 6: Run verification
- `npx tsc --noEmit --skipLibCheck`
- `npx oxlint src`
- `npx vitest run`
- `npm run build`

## Files to Change

| File | Action | Description |
|------|--------|-------------|
| `src/services/audioGraph.ts` | Rewrite | Lazy graph creation, no double destination, StrictMode-safe, remove ensureAudioContext |
| `src/services/audioFingerprint.ts` | Delete | Remove client-side skip detection |
| `src/components/player/VideoPlayer.tsx` | Modify | Lazy boost, pending boost, remove detectSkipTimes, hide boost on native HLS |
| `src/components/player/useHls.ts` | Modify | Expose nativeHls flag |
| `src/services/audioGraph.test.ts` | Create | Audio graph unit tests |
| `src/components/player/VideoPlayer.audio.test.tsx` | Create | VideoPlayer audio integration tests |

## Key Design Decisions

1. **Lazy graph creation**: The graph is only created when the user enables Boost. Until then, audio plays natively through the `<video>` element.

2. **Pending boost**: If Boost was saved as on (from localStorage/store), we don't create the graph immediately. Instead, we set `pendingBoost = true` and wait for the first user gesture (play, click, keyboard). On that gesture, we create the graph and apply boost.

3. **StrictMode safety**: Use a mount generation counter. On cleanup, schedule destruction with `setTimeout(0)`. If a re-mount happens (StrictMode), the new mount increments the generation, and the scheduled destruction checks if the generation still matches before destroying.

4. **Single destination**: Only `gain → ctx.destination`. The analyser is connected to the source for reading (analysis) but NOT to destination. This prevents double audio.

5. **No context close on StrictMode**: The context is only closed on real unmount (when the component is actually removed from the tree, not during StrictMode's fake unmount).

6. **Native HLS check**: On iOS Safari, native HLS is used. Boost is hidden in the UI when `nativeHls` is true, because `createMediaElementSource` may not work correctly with native HLS audio tracks.

## Validation Plan
- `npx tsc --noEmit --skipLibCheck` — 0 errors
- `npx oxlint src` — 0 warnings, 0 errors
- `npx vitest run` — all tests pass
- `npm run build` — success
- Manual testing: play video with Boost off (should have audio), enable Boost (should have audio + boost), toggle Boost off (gain → 1.0), StrictMode (no errors)

## What Cannot Be Verified
- Actual audio audibility (requires browser with speakers/headphones)
- iOS Safari native HLS + Boost compatibility (requires physical iOS device)
- Browser autoplay policy behavior (requires real browser interaction)