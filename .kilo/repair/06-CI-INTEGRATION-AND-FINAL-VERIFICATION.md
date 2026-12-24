# PHASE 6 — CI, INTEGRATION TESTING AND FINAL VERIFICATION

OBJECTIVE:
Establish reliable evidence that all previous repair phases work together.

VERIFY AND FIX PREVIOUSLY IDENTIFIED CI ISSUES:
1. Python JWT dependency/import mismatch.
2. Hardcoded developer filesystem paths in tests.
3. Tests expecting database tables not initialized in CI.
4. ESLint missing during CI.
5. Frontend and backend typechecks not executing.
6. Development Dockerfiles being used instead of production Dockerfiles.
7. E2E tests silently skipped after earlier failures.
8. Mocked integration responses concealing real service failures.

IMPLEMENT:
- Correct Python dependency declarations and imports.
- Remove developer-specific filesystem paths.
- Initialize required databases and migrations.
- Install workspace dependencies before lint.
- Ensure frontend and backend typechecks execute.
- Build actual production Docker images.
- Make E2E execution status explicit.
- Fail CI when mandatory tests are skipped or prerequisites fail.

VERIFY INTEGRATION:
- Production configuration.
- Database migrations.
- Backend startup.
- Redis readiness.
- Scheduler and worker execution.
- Aggregator integration.
- Provider health.
- Real adapter contracts.
- Streaming source resolution.
- HLS and direct media playback.
- Player lifecycle and audio processing.
- Frontend routing and pagination.

Use real service boundaries where practical. Mocks are acceptable for isolated unit tests, not as proof of cross-service integration.

FINAL ACCEPTANCE:
1. Required lint checks execute.
2. Required typechecks execute.
3. Backend tests pass.
4. Aggregator tests pass.
5. Relevant integration tests pass.
6. Migration checks pass.
7. Production Docker builds pass.
8. Production Compose validation passes.
9. Streaming tests provide actual playback evidence.
10. No mandatory tests are silently skipped.
11. Environmental limitations are documented.

FINAL REPORT:
- Final commit SHA.
- Every repaired issue and changed file.
- Root causes and implementation details.
- Migrations created.
- Actual test commands and results.
- CI run links.
- Production image build results.
- Services started and verified.
- Providers and playback modes tested.
- Remaining defects and blockers.
- Security issues deliberately left untouched.

Inspect the complete final diff. Do not include security-scope changes.
Commit and push directly to main only after verification passes.
