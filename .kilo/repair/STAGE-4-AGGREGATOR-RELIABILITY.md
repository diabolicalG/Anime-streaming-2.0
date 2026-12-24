# STAGE 4 — API Aggregator Reliability

## Objective
Fix the verified health-state, provider rate-limit and deadline defects.

Inspect:
- apps/api-aggregator/app/registry.py
- apps/api-aggregator/app/aggregator.py
- apps/api-aggregator/app/orchestration.py

### 1. Health sweep failure reset
The audit found that the health sweep recorded breaker failure, then called registry.update_health() for an HTTP failure without passing an error.

The registry interpreted the missing error as success and could reset persisted failures or close circuit state.

Fix the health update contract:
- Explicitly distinguish success from failure.
- A failed health probe must never be persisted as success.
- Preserve useful error details.

### 2. Persisted circuit state
When the configured failure threshold is reached:
- Persist the open circuit state.
- Keep in-memory and persisted state consistent.
- Only successful health results may reset failure counters.
- Ensure restart/rehydration preserves the correct state.

### 3. Configured rate limits
The audited request path used hardcoded:

self.rate_limiter.allow(pid, 60)

Replace this with actual provider-specific configured limits and an explicit default where no override exists.

### 4. Overall request deadline
deadlineMs was converted to an integer without the bounds applied to timeoutMs.

Validate and clamp or reject invalid/excessive overall deadlines using the existing policy. Preserve valid caller deadline semantics.

### Acceptance criteria
Add regression tests proving:
- Failed health probes cannot reset failure counts.
- Circuit threshold crossing persists open state.
- Successful recovery resets state correctly.
- Restart/rehydration preserves state.
- Different provider rate limits are actually enforced.
- Invalid/excessive overall deadlines are rejected or bounded.

Run aggregator unit and integration tests.

Do not proceed until this stage has been tested and verified.
