-- DBA bootstrap for the API aggregator restricted runtime role.
--
-- Run ONCE as a Postgres superuser (needs CREATEROLE), e.g.:
--   psql -h localhost -U postgres -d <appdb> \
--     -v role=api_aggregator_role -v pw='...' -v schema=api_aggregator \
--     -f scripts/init-db-role.sql
--
-- The application itself attempts this provisioning at startup and FAILS
-- LOUDLY (no fallback to the privileged connection) when it cannot.
-- This script is the manual equivalent for environments where the
-- bootstrap user lacks CREATEROLE.

\set ON_ERROR_STOP on

-- Pass psql variables in via GUCs (reliable inside DO blocks).
SELECT set_config('agg.role', :'role', false);
SELECT set_config('agg.pw', :'pw', false);
SELECT set_config('agg.schema', :'schema', false);

DO $$
DECLARE
    r     text := current_setting('agg.role');
    pw    text := current_setting('agg.pw');
    sch   text := current_setting('agg.schema');
    dbname text := current_database();
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', r, pw);
    ELSE
        EXECUTE format('ALTER ROLE %I LOGIN PASSWORD %L', r, pw);
    END IF;

    EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', dbname, r);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', sch, r);
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON %I.providers, %I.provider_secrets, %I.endpoints, %I.audit_logs TO %I',
      sch, sch, sch, sch, r);
    EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO %I', sch, r);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', sch, r);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT USAGE, SELECT ON SEQUENCES TO %I', sch, r);
END $$;
