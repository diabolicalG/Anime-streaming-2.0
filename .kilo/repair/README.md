# Anime-streaming 2.0 — Post-Audit Repair Plan

Implement these stages sequentially. Complete and verify each stage before proceeding.

1. STAGE-1-PRODUCTION-AND-MIGRATIONS.md
2. STAGE-2-SYNC-CORRECTNESS.md
3. STAGE-3-PLAYER-AUDIO.md
4. STAGE-4-AGGREGATOR-RELIABILITY.md
5. STAGE-5-ROUTES-CI-AND-PLAYBACK-TESTS.md

Global requirements:
- Work directly on the latest main branch. Never create or switch branches.
- Inspect git status and preserve unrelated user changes.
- Never reset, clean, stash, or overwrite user work.
- Re-verify every finding against the current code before editing.
- No security implementation or security redesign.
- No unrelated redesigns or provider rewrites.
- Add regression tests. Never delete, skip, or weaken tests to hide failures.
- Run and verify each stage before proceeding.
- Commit and push directly to origin/main only after all required checks pass and the full diff is reviewed.
- Never force-push.
- If blocked, report the blocker and leave unverified changes unpushed.
