# PHASE 2 — BACKEND SYNCHRONIZATION AND JOB RELIABILITY

OBJECTIVE:
Repair the complete synchronization pipeline from scheduling through execution and job completion.

INSPECT:
SyncScheduler, SyncOrchestrator, SyncWorker, AvailabilityPipeline, sync routes, Redis locks, provider mappings and episode synchronization.

VERIFY AND FIX:
1. Incremental interval calculation. Minutes must not accidentally become hours.
2. Incremental jobs must perform actual incremental synchronization.
3. Full-catalog jobs must execute the actual catalog synchronization workflow.
4. Unmapped anime must be handled correctly rather than deferred indefinitely.
5. Workers must not report success when work is incomplete or failed.
6. Provider episode IDs must be merged rather than destructively replaced.
7. Missing episode records must not be interpreted as available.
8. Backfill and repair jobs must preserve target AniList IDs.
9. Scheduler locks must remain valid during long-running jobs.
10. Lock renewal timers must be correctly tracked and cleared.
11. Configured provider concurrency limits must actually be enforced.

IMPLEMENT:
- Correct scheduling calculations.
- Ensure each job invokes its advertised workflow.
- Preserve parameters and target IDs throughout execution.
- Distinguish complete success, partial success and failure.
- Implement bounded retries and interruption recovery.
- Preserve existing provider mappings.
- Correct false availability results.
- Implement safe lock renewal and release.
- Prevent duplicate job execution.
- Make completed work idempotent where appropriate.

TEST WITH REAL POSTGRESQL AND REDIS WHERE PRACTICAL:
- Incremental scheduling.
- Full-catalog execution.
- Backfill and repair targeting.
- Worker failure handling.
- Partial completion.
- Mapping merges.
- Missing episode records.
- Lock renewal and expiration.
- Duplicate job prevention.
- Concurrency limits.
- Worker interruption and recovery.

ACCEPTANCE:
Jobs accurately represent the work actually completed. Existing mappings are preserved. Failed jobs remain recoverable.

Do not start Phase 3 until verified.
