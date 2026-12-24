# STAGE 2 — Backend Synchronization Correctness

## Objective
Repair the existing backend synchronization system without creating a competing scheduler.

Inspect:
- apps/backend/src/services/sync/SyncOrchestrator.ts
- apps/backend/src/services/sync/SyncScheduler.ts
- apps/backend/src/services/sync/Worker.ts
- apps/backend/src/services/sync/locks.ts

Re-verify and fix these audit findings:

### 1. Full catalog ingestion
runFullCatalogSync() was found to process already-mapped anime while deferring unmapped provider entries.

Implement discovery, ingestion and mapping for new provider catalog entries.

If an entry cannot be safely mapped:
- Record it as deferred.
- Include a meaningful reason.
- Do not report successful catalog completion without actual progress or an explicitly valid no-op result.

### 2. Release lifecycle
processNewReleases() repeatedly selected DISCOVERED items without advancing successfully processed records.

Implement correct lifecycle transitions and idempotent processing so the same release is not repeatedly processed as new.

### 3. Truthful job outcomes
Worker and scheduler code marked jobs successful without inspecting orchestration results.

Propagate:
- Successful outcomes.
- Partial failures.
- Failed outcomes.
- Deferred items.

Do not report full success when the underlying operation partially failed.

### 4. Targeted backfill
backfillAnime(provider) was limited to the first 500 records and lacked targeted AniList ID execution.

Implement:
- Bounded pagination/batching.
- Targeted anime execution where supported by the job contract.
- Accurate completion reporting.

### 5. Targeted episode repair
repairEpisodes(provider) was found to process only a first-page subset, fail to correctly restrict work to the requested provider, and lose the target AniList ID through the job payload.

Fix:
- Provider scoping.
- Target ID preservation throughout the job lifecycle.
- Pagination and batching beyond the first 500 records.

### 6. Global scheduler lock
The global scheduler lock expired after one hour without renewal.

Implement:
- Safe lock renewal.
- Ownership/token checks.
- Stop scheduling new work if lock ownership is lost.
- Never release another process's lock.

### 7. Graceful shutdown
Track in-flight scheduled orchestration tasks.

On shutdown:
- Stop scheduling new work.
- Wait for in-flight work within a bounded grace period.
- Release locks safely.
- Close resources only after tracked work has stopped or the shutdown policy has explicitly handled timeout.

### Acceptance criteria
Regression tests must cover:
- New catalog ingestion and deferred entries.
- Release lifecycle transitions and idempotency.
- Accurate partial/failure job outcomes.
- Backfill beyond 500 entries.
- Targeted AniList IDs.
- Provider-scoped episode repair.
- Global lock renewal and lock loss.
- Graceful shutdown with in-flight work.

Keep the existing SyncScheduler and SyncWorker as the execution authority.

Do not proceed until this stage has been tested and verified.
