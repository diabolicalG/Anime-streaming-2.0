# STAGE 5 — Routes, CI and Playback Verification

## Objective
Fix remaining verified route/CI defects and ensure test results accurately represent what was tested.

### 1. Static route shadowing
Inspect apps/backend/src/routes.ts.

The audit found dynamic /anime/:id registered before static routes including:
- /anime/popular
- /anime/schedule
- /anime/trivia

Reorder routes or make patterns unambiguous. Add route-level regression tests proving static endpoints reach their intended handlers.

### 2. Node CI dependencies
The latest audited GitHub Actions run failed with eslint: not found.

Ensure workspace dependencies are installed before lint and TypeScript commands. Use the repository lockfile and reproducible installation method.

### 3. Aggregator JWT test dependency
Integration test collection failed with ModuleNotFoundError: No module named 'jwt', while CI installed python-jose.

Inspect actual imports and intended implementation. Align requirements and CI. Do not install redundant JWT libraries.

### 4. Developer-specific paths
Remove hardcoded paths such as:

/home/warren/Anime-streaming 2.0/apps/api-aggregator

Use repository-relative path discovery or test fixtures.

### 5. Integration database provisioning
Some tests expected public.SyncJob, but CI did not provision the backend Prisma schema in the test database.

Make test database provisioning explicit and isolated. Never depend on a developer's local database.

### 6. Test coverage and exclusions
Review test command exclusions.

The audit found older moodMatch and trivia tests deleted or no longer covered.

Restore these tests or add equivalent coverage for current behavior. Do not merely exclude failing tests.

### 7. Production build CI
Ensure CI builds actual production Dockerfiles and validates production Compose configuration.

### 8. Browser playback tests
Where existing infrastructure permits:
- Load the watch page.
- Resolve a selected source.
- Initialize the player.
- Test actual media loading/playback only where a representative browser/runtime and suitable source are available.

Clearly distinguish player initialization from real HLS/direct/embed playback. Do not claim actual playback is verified merely because an API returns a media URL.

Do not rewrite provider adapters as part of this stage.

### Final verification
Run the applicable CI-equivalent checks:
- Node dependency installation.
- ESLint.
- TypeScript checks.
- Backend tests and route tests.
- Prisma migration/schema checks.
- Aggregator unit and integration tests.
- Frontend tests and build.
- Production Docker builds.
- Compose validation.
- Browser smoke/playback tests where genuinely executable.

Inspect the complete diff for unrelated changes, deleted/weakened tests, secrets, generated artifacts and developer-specific paths.

Only after required checks pass:
- Confirm current branch is main.
- Confirm unrelated user changes are excluded.
- Commit and push directly to origin/main.
- Never force-push.

If required checks fail or cannot run, report the blocker and do not claim completion or push an unverified result.

### Final report
Provide:
- Stage-by-stage implementation summary.
- Files changed and purpose.
- Exact commands and test results.
- Unresolved defects.
- What was and was not verified in a real browser/container.
- Commit SHA and push status.
- Explicit confirmation that no security work was performed.
