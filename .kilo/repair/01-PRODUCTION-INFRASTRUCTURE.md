# PHASE 1 — PRODUCTION INFRASTRUCTURE

OBJECTIVE:
Make the complete production deployment path consistent, reliable and reproducible.

INSPECT:
- Production Compose files.
- Backend, frontend and aggregator Dockerfiles.
- Nginx configuration.
- Prisma schema and migrations.
- Backend and aggregator entry points.
- Scheduler and worker startup.
- Environment variables.
- Health checks and service dependencies.

VERIFY AND FIX:
1. Production startup must execute required Prisma migrations safely.
2. Migration failure must prevent dependent application startup.
3. Compare Prisma schema against all committed migrations.
4. Create forward migrations for confirmed missing schema changes.
5. Correct production Compose configuration.
6. Correct service ports and environment-variable mismatches.
7. Correct frontend Nginx upstream and routing configuration.
8. Establish the actual TLS termination architecture.
9. Correct production cookie-domain defaults where relevant to deployment.
10. Ensure the existing scheduler and worker actually run in production.
11. Avoid duplicate scheduler instances.
12. Correct aggregator database connectivity and internal service configuration.
13. Ensure health checks test actual readiness.
14. Implement graceful shutdown for workers, schedulers and connections.
15. Prevent development-only settings from leaking into production.

Do not edit historical migrations or stamp migration history to conceal missing migrations.

TEST:
- Compose validation.
- Production Docker image builds.
- Clean database migrations.
- Existing database migration upgrades.
- Backend, frontend and aggregator configuration.
- Health checks.
- Scheduler and worker startup.
- Graceful shutdown.

ACCEPTANCE:
Production configuration is consistent, migrations execute correctly, services start in the intended architecture, and readiness checks reflect actual service health.

Do not start Phase 2 until verified.
