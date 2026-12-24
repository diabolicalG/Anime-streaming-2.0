# PHASE 3 — API AGGREGATOR AND PROVIDER ORCHESTRATION

OBJECTIVE:
Repair the aggregator and its integration with every API and provider intended to participate.

INSPECT:
AggregationEngine, ProviderRegistry, adapters, health monitoring, circuit breakers, cache, rate limiting, database models and backend integration.

VERIFY AND FIX:
1. Missing provider registry health-update functionality.
2. Health-monitor paths calling nonexistent methods.
3. Incorrect health classification of authentication and client errors.
4. Overlapping health sweeps and leaked adapter resources.
5. Health checks failing to update circuit-breaker state.
6. Duplicate provider IDs overwriting execution tasks.
7. First-success execution waiting unnecessarily for all providers.
8. Missing bounded execution deadlines and cancellation.
9. Missing global and per-provider concurrency enforcement.
10. Capability metadata not influencing provider selection.
11. Rate limiting applied before cache lookup.
12. Cache keys ignoring provider identity or relevant configuration.
13. Configured rate limits being ignored.
14. Adapter fingerprints ignoring relevant configuration.
15. Database race conditions and incomplete relationships.
16. Backend and aggregator response contract mismatches.
17. Provider-specific endpoint differences handled incorrectly.
18. Backend service-account configuration incompatible with aggregator accounts.
19. Mocked tests concealing actual integration failures.

IMPLEMENT:
- Consistent registry and health interfaces.
- Accurate provider health classification.
- Correct circuit-breaker integration.
- Safe health sweep scheduling and resource cleanup.
- Bounded execution deadlines and cancellation.
- Global and per-provider concurrency controls.
- Correct first-success execution and cleanup of unnecessary tasks.
- Explicit acceptable-result criteria.
- Capability-aware provider selection.
- Correct cache and rate-limit behaviour.
- Provider-specific endpoint routing and response normalization.
- Correct backend-to-aggregator contracts.
- Database consistency and race-condition fixes.

TEST:
Use real backend-to-aggregator communication and actual adapters wherever possible.
Verify actual service authentication and response contracts.
Verify every intended provider's real execution path.

Do not invent new providers or expand the architecture unnecessarily.

Do not implement security remediation.

ACCEPTANCE:
Registry health, provider execution, concurrency, caching, response contracts and real integration all work correctly.

Do not start Phase 4 until verified.
