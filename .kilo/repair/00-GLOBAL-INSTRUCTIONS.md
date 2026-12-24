# GLOBAL REPAIR INSTRUCTIONS

Project: Anime-streaming-2.0

Implement all previously identified production, backend, synchronization, aggregator, provider, streaming, frontend playback and CI reliability fixes.

RULES:
1. Inspect the latest repository state before modifying anything.
2. Work directly on main. Never create branches or worktrees.
3. Check git status, latest commit and remote synchronization first.
4. Never overwrite unrelated user changes.
5. Verify historical findings against current code.
6. Fix root causes, not symptoms.
7. Preserve existing working functionality and architecture.
8. No placeholder implementations or fake success responses.
9. Do not remove tests to obtain passing results.
10. Do not claim tests passed unless actually executed.
11. Complete and verify each phase before starting the next.
12. Inspect the complete diff after every phase.

SECURITY EXCLUSION:
Security remediation is explicitly outside this project.
Do not modify authentication, authorization, JWT, sessions, OAuth, SSRF, audit logging, secret management, encryption, security headers or security policies.
Document encountered security issues separately without implementing them.

ENGINEERING:
- Use real database and Redis integration where applicable.
- Use forward-only database migrations.
- Maintain accurate error reporting and job status.
- Ensure asynchronous operations have bounded lifecycles.
- Test actual service integrations wherever practical.
- An API returning a media URL does not prove browser playback works.

GIT:
Work directly on main.
Inspect changes and run relevant tests before committing.
Push to origin/main only after verification passes.
Never claim completion when mandatory tests fail.

EXECUTION:
Read and implement phases in numerical order.
For each phase: inspect, reproduce, implement, test, review regressions and report.
Do not implement all phases simultaneously.
