# PHASE 5 — FRONTEND PLAYER AND STREAMING RUNTIME

OBJECTIVE:
Repair player lifecycle, audio processing, source switching and streaming-related frontend runtime defects.

PRESERVE:
Existing design, visual identity and working functionality.

INSPECT:
VideoPlayer, EmbedPlayer, MovieBoxPlayer, player state, audio processing, auto-skip detection, HLS lifecycle, KuroShell polling, Discovery Feed, routing and Browse sorting.

VERIFY AND FIX:
1. Multiple MediaElementAudioSourceNodes being created for one video element.
2. Audio boost and skip detection creating conflicting audio graphs.
3. InvalidStateError and unexpected mute-state behaviour.
4. Incomplete AudioContext cleanup.
5. Auto-skip using anime ID 0 or episode 0.
6. Shared skip-detection cache entries across unrelated episodes.
7. Sampling before media readiness.
8. Unsafe seeking.
9. Unreliable outro-boundary detection.
10. Leaked listeners, timers and media resources.
11. Stale player state after source changes.
12. KuroShell polling repeatedly recreating intervals.
13. Discovery Feed using anime IDs as page numbers.
14. Discovery Feed calling refetch instead of fetchNextPage.
15. Schedule routes shadowed by dynamic route registration.
16. Browse sorting sending labels instead of API enum values.

IMPLEMENT:
- One compatible audio source graph per media element.
- Correct audio graph reuse and lifecycle.
- Reliable audio boost and mute restoration.
- Correct AudioContext handling.
- Episode-specific detection identifiers and cache keys.
- Media readiness and seeking checks.
- Safe event listener and timer cleanup.
- Correct player source-switching lifecycle.
- Correct HLS cleanup.
- Stable polling lifecycle.
- Correct pagination.
- Correct route ordering.
- Correct Browse sorting contracts.

TEST:
Audio boost, mute restoration, skip detection, episode changes, source changes, unmount/remount, HLS, direct video, embeds, buffering, seeking, polling, pagination, routing and sorting.

Do not pretend to provide outro detection if the implementation cannot reliably identify outros.

ACCEPTANCE:
No duplicate audio graph creation, no known audio lifecycle errors, no stale episode cache, complete cleanup, correct polling, pagination and routing.

Do not start Phase 6 until verified.
