-- The database role the app runs as. Run by deploy/db-roles.sh and CI after the migrations, as the role that owns the
-- tables (matteo in production), and safe to run again: every run re-applies the grants.
--
-- Needs the psql variable app_password (db-roles.sh sets it on stdin). The app role cannot create or alter anything
-- (no CREATE on the schema, no ownership), is no superuser, and only reads the knowledge tables.
\set ON_ERROR_STOP on

-- A failed statement must not put the password in the server log.
SET log_min_error_statement = panic;

SELECT current_database() AS db_name, current_user AS owner_role,
       EXISTS (SELECT FROM pg_roles WHERE rolname = 'matteo_app') AS role_exists \gset

\if :role_exists
  ALTER ROLE matteo_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
\else
  CREATE ROLE matteo_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
\endif

GRANT CONNECT ON DATABASE :"db_name" TO matteo_app;
GRANT USAGE ON SCHEMA public TO matteo_app;
REVOKE CREATE ON SCHEMA public FROM matteo_app;

-- The app may read and write every table, except these, which it only reads: the knowledge graph and the content (loaded
-- by matteo_kg below) and the migration log. A new table from a migration is writable at once, through the default
-- privileges below, so a new table of students' data is never forgotten; a new knowledge table has to be added here.
SELECT ARRAY['kg_goals', 'kg_nodes', 'kg_edges', 'content_units', 'unit_nodes', 'unit_refs', 'unit_embeddings',
             'node_embeddings', 'schema_migrations'] AS app_read_only \gset

-- In one transaction, so the app never sees a half-applied set of grants.
BEGIN;
SELECT format('REVOKE ALL ON TABLE public.%I FROM matteo_app', tablename)
  FROM pg_tables WHERE schemaname = 'public' \gexec
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO matteo_app', tablename)
  FROM pg_tables WHERE schemaname = 'public' AND tablename <> ALL (:'app_read_only'::text[]) \gexec
SELECT format('GRANT SELECT ON TABLE public.%I TO matteo_app', tablename)
  FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY (:'app_read_only'::text[]) \gexec
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO matteo_app;

-- Tables and sequences that later migrations create (as the owner) work for the app at once.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO matteo_app;
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO matteo_app;
COMMIT;

-- matteo_kg loads the knowledge graph and the content (deploy/load-knowledge.sh runs psql -U matteo_kg inside the db
-- container). It has no password: pg_hba.conf trusts only connections over the container's own socket and loopback,
-- and requires scram-sha-256 from the network, which a role without a password can never pass. It reaches the eight
-- knowledge tables only, never the students' data, and can't change the schema.
SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = 'matteo_kg') AS kg_exists \gset
\if :kg_exists
  ALTER ROLE matteo_kg WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL;
\else
  CREATE ROLE matteo_kg WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
\endif

SELECT ARRAY['kg_goals', 'kg_nodes', 'kg_edges', 'content_units', 'unit_nodes', 'unit_refs', 'unit_embeddings',
             'node_embeddings'] AS kg_tables \gset

GRANT CONNECT ON DATABASE :"db_name" TO matteo_kg;
GRANT USAGE ON SCHEMA public TO matteo_kg;
REVOKE CREATE ON SCHEMA public FROM matteo_kg;

BEGIN;
SELECT format('REVOKE ALL ON TABLE public.%I FROM matteo_kg', tablename)
  FROM pg_tables WHERE schemaname = 'public' \gexec
SELECT format('GRANT SELECT, INSERT, TRUNCATE ON TABLE public.%I TO matteo_kg', tablename)
  FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY (:'kg_tables'::text[]) \gexec
-- Sequences that belong to those tables (none today), for inserts that draw from them.
SELECT format('GRANT USAGE, SELECT ON SEQUENCE %s TO matteo_kg', s.oid::regclass)
  FROM pg_class s
  JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i')
  JOIN pg_class t ON t.oid = d.refobjid
  WHERE s.relkind = 'S' AND t.relname = ANY (:'kg_tables'::text[]) \gexec
COMMIT;
