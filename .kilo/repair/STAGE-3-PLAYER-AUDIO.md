# STAGE 3 — Player Audio Graph and Skip Detection

## Objective
Fix the verified Web Audio lifecycle defects without redesigning the player.

Inspect:
- apps/frontend/src/components/player/VideoPlayer.tsx
- apps/frontend/src/services/audioFingerprint.ts

Re-verify and fix:

### 1. Duplicate MediaElementAudioSourceNode creation
The Audio Boost effect was creating a new MediaElementAudioSourceNode when audioBoost changed.

A media element must not be associated with multiple source nodes. Closing an AudioContext does not make another source node safe to create for that element.

### 2. Conflicting skip detection graph
detectSkipTimes() independently created another source node, conflicting with Audio Boost.

### 3. Shared audio graph
Implement a reusable audio graph per media element.

It must:
- Own the single MediaElementAudioSourceNode.
- Support gain processing.
- Support analysis consumers.
- Allow Audio Boost toggling without recreating the source node.
- Have explicit cleanup and lifecycle handling.

### 4. Early media readiness
audioFingerprint.ts returned early when videoEl.readyState was below 2 without registering a retry/readiness listener.

Implement a readiness mechanism so detection retries when the media becomes ready.

### 5. Error cleanup
Ensure analysis errors:
- Do not leak AudioContexts.
- Do not leave media disconnected.
- Do not corrupt playback position or state.
- Restore playback state/time if analysis temporarily changes them.

### 6. Fabricated intro detection
detectIntroEnd() returned 90 seconds when no reliable boundary was found.

Remove this fabricated fallback.

Return an explicit unknown/no-detection result. The UI must not present an unverified timestamp as a confirmed skip point.

### Acceptance criteria
Add tests for:
- Repeated Audio Boost toggles.
- Audio Boost and skip detection sharing one media element.
- Single MediaElementAudioSourceNode creation.
- Early readiness and retry.
- Analysis errors and cleanup.
- Playback time/state restoration.
- No-detection behavior.

Verify normal playback remains connected and the features coexist.

Do not proceed until this stage has been tested and verified.
