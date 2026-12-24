# STAGE 1 — Production Deployment and Database Migrations

## Objective
Fix the verified production deployment and Prisma migration inconsistencies.

Inspect the current code before editing. The audit identified the following defects:

### 1. Frontend serving
Inspect docker-compose.prod.yml and apps/frontend/nginx.prod.conf.

The external Nginx container was serving its own /usr/share/nginx/html without the frontend build being mounted there or requests being proxied to the frontend service.

Fix the topology:
- Public / requests must reach the actual production frontend.
- SPA routes must correctly fall back to the frontend entry point.
- /api must continue routing to the backend.
- Use one coherent serving strategy. Do not introduce unnecessary infrastructure.

### 2. Production database migrations
Production startup was launching the backend and scheduler without executing Prisma production migrations.

Fix this:
- Run prisma migrate deploy before backend processes that depend on the database schema.
- Ensure migrations are not raced across multiple replicas.
- Use existing scripts and dependencies where practical.
- Make the execution order explicit.

### 3. TLS provisioning
Nginx referenced ./ssl/fullchain.pem and ./ssl/privkey.pem, but those files were not present in the repository.

Fix this:
- Do not commit private keys or dummy certificates.
- Make certificate provisioning explicit.
- Fail with a clear actionable message if required certificates are missing.
- Respect an existing supported external TLS termination arrangement if one exists.

### 4. Cookie domain
Remove the production fallback that silently sets the cookie domain to localhost.

Support an explicitly configured production domain or deliberate host-only cookie configuration.

### 5. Prisma migration/schema consistency
Inspect:
- apps/backend/prisma/schema.prisma
- apps/backend/prisma/migrations/
- 20261224081710_add_episode_reaction_notification_auditlog/migration.sql

The audit found that Prisma declares EpisodeReaction uniqueness on userId, animeId and episodeNumber, but the migration creates an ordinary non-unique index.

Fix the inconsistency:
- Enforce the declared uniqueness in the database.
- Reconcile foreign keys and relations with the Prisma schema.
- Preserve existing production data.
- Never silently discard duplicate user data.
- If duplicates prevent migration, fail safely with an actionable diagnostic or implement a justified data-preserving migration.

Restore a genuine schema-drift check. The audited test named test_migration_consistency_no_drift performed upgrade/downgrade/upgrade but did not actually perform the expected drift check.

### Acceptance criteria
- Production frontend, SPA routes and API routing work through the configured topology.
- Migrations execute before backend startup and are not duplicated across replicas.
- Missing TLS configuration produces a clear error.
- Production cookies never silently default to localhost.
- Prisma schema and database migrations agree.
- Regression tests cover migration uniqueness and schema consistency.
- CI builds the actual production Dockerfiles, not merely development images.
- Production Compose configuration validates successfully.

Do not proceed until the stage has been tested and verified.
