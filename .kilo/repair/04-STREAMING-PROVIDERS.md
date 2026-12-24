# PHASE 4 — STREAMING PROVIDERS AND SOURCE RESOLUTION

OBJECTIVE:
Make source resolution reliable and ensure returned sources are genuinely compatible with the existing playback architecture.

INSPECT:
Provider registry, provider adapters, fallback logic, episode source resolution, HLS, direct video, embeds, request headers, referer handling and playback errors.

VERIFY AND FIX:
1. Excessive startup latency from sequential fallback.
2. Provider response structures incompatible with backend expectations.
3. Incorrect handling of provider-specific endpoints.
4. Shivra/WCOStream embed restrictions and upstream header limitations.
5. Miruro availability problems in actual deployment environments.
6. Provider health not reflecting real playback availability.
7. Unplayable media URLs being returned as successful sources.
8. Source switching and recovery leaving invalid state.
9. Required referer and request headers being lost.
10. Unbounded or unobservable fallback behaviour.

IMPLEMENT:
- Trace source resolution end to end.
- Correct provider-specific request and response handling.
- Normalize source metadata.
- Preserve required playback headers.
- Handle empty and unavailable episode responses accurately.
- Reduce unnecessary fallback delays.
- Use bounded concurrency where appropriate.
- Respect provider health and execution limits.
- Define acceptable usable-source criteria.
- Preserve meaningful provider failure information.
- Distinguish source-resolution failures from browser playback failures.

VERIFY INDEPENDENTLY:
- HLS.
- Direct video.
- Supported embeds.
- Manifest loading.
- Segment loading.
- Required headers.
- Subtitles and audio metadata.
- Source switching.
- Real browser playback where possible.

For providers blocked by upstream restrictions, document the actual limitation. Do not fabricate playback success or introduce brittle workarounds.

ACCEPTANCE:
A source is considered successful only when it meets actual playback requirements. Fallback is bounded and observable.

Do not start Phase 5 until verified.
