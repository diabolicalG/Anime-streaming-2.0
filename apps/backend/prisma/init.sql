-- Runs once on first postgres init (docker-entrypoint-initdb.d).
-- Schema itself is managed by Prisma migrations; enable extensions here.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
