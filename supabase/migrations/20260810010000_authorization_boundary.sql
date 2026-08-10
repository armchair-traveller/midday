-- Canonical source: packages/db/migrations/0039_harden_team_authorization.sql
-- Keep everything below the CANONICAL marker byte-for-byte synchronized.
-- packages/db/src/test/supabase-migrations.test.ts enforces this copy contract.
-- CANONICAL CONTENT BEGINS

BEGIN;

-- Fail instead of waiting indefinitely for production traffic to release the
-- boundary tables. Schedule a maintenance window and retry deliberately.
SET LOCAL lock_timeout = '10s';

-- Membership cleanup and owner invariants require a stable governance
-- boundary. The privilege and policy replacement below is transactional, so
-- callers see either the old boundary or the fully replaced one.
LOCK TABLE
  public.teams,
  public.users_on_team
IN ACCESS EXCLUSIVE MODE;

-- Null legacy roles receive least privilege.
UPDATE public.users_on_team
SET role = 'member'::public."teamRoles"
WHERE role IS NULL;

-- Consolidate duplicate memberships deterministically. If conflicting
-- duplicates exist, retain an owner row so cleanup cannot remove authority.
WITH ranked_memberships AS (
  SELECT
    ctid AS row_ctid,
    row_number() OVER (
      PARTITION BY user_id, team_id
      ORDER BY
        CASE WHEN role = 'owner'::public."teamRoles" THEN 0 ELSE 1 END,
        created_at ASC NULLS LAST,
        id ASC
    ) AS membership_rank
  FROM public.users_on_team
)
DELETE FROM public.users_on_team AS membership
USING ranked_memberships AS ranked
WHERE membership.ctid = ranked.row_ctid
  AND ranked.membership_rank > 1;

-- Fail closed instead of guessing which legacy member should become owner.
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.teams AS team
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.users_on_team AS membership
      WHERE membership.team_id = team.id
        AND membership.role = 'owner'::public."teamRoles"
    )
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE =
        'Authorization migration blocked: every existing team must have an owner';
  END IF;
END
$migration$;

ALTER TABLE public.users_on_team
  ALTER COLUMN role SET NOT NULL;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.users_on_team'::regclass
      AND conname = 'users_on_team_user_id_team_id_key'
  ) THEN
    ALTER TABLE public.users_on_team
      ADD CONSTRAINT users_on_team_user_id_team_id_key
      UNIQUE (user_id, team_id);
  END IF;
END
$constraint$;

-- SECURITY DEFINER avoids recursive users_on_team RLS evaluation.
-- All referenced objects are schema-qualified and the search path is trusted.
CREATE OR REPLACE FUNCTION private.is_team_member(requested_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users_on_team AS membership
    WHERE membership.team_id = $1
      AND membership.user_id = (SELECT auth.uid())
  );
$function$;

CREATE OR REPLACE FUNCTION private.is_team_owner(requested_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users_on_team AS membership
    WHERE membership.team_id = $1
      AND membership.user_id = (SELECT auth.uid())
      AND membership.role = 'owner'::public."teamRoles"
  );
$function$;

-- Any permissive legacy policy can OR with a new policy and reopen access.
-- Public is application-owned, so replace every policy in the schema and add
-- back only the browser reads proven necessary by the dashboard inventory.
DO $policies$
DECLARE
  existing_policy record;
BEGIN
  FOR existing_policy IN
    SELECT schemaname, tablename, policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format(
      'DROP POLICY %I ON %I.%I',
      existing_policy.policyname,
      existing_policy.schemaname,
      existing_policy.tablename
    );
  END LOOP;
END
$policies$;

-- GRANT is additive. Remove inherited Supabase defaults and any legacy
-- table-, sequence-, or column-level grants before rebuilding the allowlist.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM authenticated;
REVOKE ALL PRIVILEGES ON SCHEMA private FROM PUBLIC;
REVOKE ALL PRIVILEGES ON SCHEMA private FROM authenticated;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM authenticated;

-- Keep future objects created by the migration role fail-closed too.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON SEQUENCES FROM authenticated;

DO $anon_privileges$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon'
  ) THEN
    EXECUTE 'REVOKE CREATE ON SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL PRIVILEGES ON SCHEMA private FROM anon';
    EXECUTE
      'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE
      'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public
         REVOKE ALL PRIVILEGES ON TABLES FROM anon';
    EXECUTE
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public
         REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon';
  END IF;
END
$anon_privileges$;

-- Table-level REVOKE does not clear column-level grants. Remove those too so a
-- legacy SELECT/INSERT/UPDATE/REFERENCES grant cannot retain partial access.
DO $column_privileges$
DECLARE
  boundary_table record;
  column_list text;
  target_role text;
  target_roles text[] := ARRAY['PUBLIC', 'authenticated'];
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon'
  ) THEN
    target_roles := array_append(target_roles, 'anon');
  END IF;

  FOR boundary_table IN
    SELECT namespace.nspname AS schema_name, relation.relname AS table_name
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
  LOOP
    SELECT string_agg(
      format('%I', attribute.attname),
      ', '
      ORDER BY attribute.attnum
    )
    INTO column_list
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = format(
      '%I.%I',
      boundary_table.schema_name,
      boundary_table.table_name
    )::regclass
      AND attribute.attnum > 0
      AND NOT attribute.attisdropped;

    FOREACH target_role IN ARRAY target_roles
    LOOP
      EXECUTE format(
        'REVOKE ALL PRIVILEGES (%s) ON TABLE %I.%I FROM %s',
        column_list,
        boundary_table.schema_name,
        boundary_table.table_name,
        CASE
          WHEN target_role = 'PUBLIC' THEN 'PUBLIC'
          ELSE format('%I', target_role)
        END
      );
    END LOOP;
  END LOOP;
END
$column_privileges$;

-- RLS is enabled even on server-only tables. Table owners and explicitly
-- BYPASSRLS server roles retain their normal behavior; browser roles need both
-- an ACL grant and a policy and therefore fail closed.
DO $row_security$
DECLARE
  application_table record;
BEGIN
  FOR application_table IN
    SELECT namespace.nspname AS schema_name, relation.relname AS table_name
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relkind IN ('r', 'p')
    ORDER BY relation.relname
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',
      application_table.schema_name,
      application_table.table_name
    );
  END LOOP;
END
$row_security$;

-- Browser/PostgREST access exists only for the five dashboard Realtime/direct
-- read consumers. All writes, governance, and credential access use the
-- server database role.
GRANT SELECT ON TABLE
  public.activities,
  public.customers,
  public.documents,
  public.inbox,
  public.transactions
TO authenticated;

CREATE POLICY "Authenticated users can read their activities"
  ON public.activities
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND private.is_team_member(team_id)
  );

CREATE POLICY "Authenticated team members can read customers"
  ON public.customers
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (private.is_team_member(team_id));

CREATE POLICY "Authenticated team members can read documents"
  ON public.documents
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (private.is_team_member(team_id));

CREATE POLICY "Authenticated team members can read inbox"
  ON public.inbox
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (private.is_team_member(team_id));

CREATE POLICY "Authenticated team members can read transactions"
  ON public.transactions
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (private.is_team_member(team_id));

-- Serialize every membership mutation by writing the parent team row.
-- A lock-only SELECT is insufficient under REPEATABLE READ because a waiter
-- can retain a snapshot from before the preceding membership commit. The
-- no-op write forces a serialization failure instead of allowing a stale
-- owner check to commit. Membership identity is immutable; role changes use
-- UPDATE.
CREATE OR REPLACE FUNCTION private.serialize_team_membership_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  affected_team_id uuid;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       NEW.id IS DISTINCT FROM OLD.id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.team_id IS DISTINCT FROM OLD.team_id
     )
  THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'Membership identity cannot be changed';
  END IF;

  affected_team_id :=
    CASE WHEN TG_OP = 'DELETE' THEN OLD.team_id ELSE NEW.team_id END;

  UPDATE public.teams AS team
  SET id = team.id
  WHERE team.id = affected_team_id;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$function$;

-- Deferred so createTeam may insert team then owner in one transaction, and
-- explicit team deletion may cascade memberships without a false rejection.
CREATE OR REPLACE FUNCTION private.assert_team_has_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  checked_team_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'teams' THEN
    checked_team_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    checked_team_id := OLD.team_id;
  ELSE
    checked_team_id := NEW.team_id;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.teams AS team
    WHERE team.id = checked_team_id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.users_on_team AS membership
    WHERE membership.team_id = checked_team_id
      AND membership.role = 'owner'::public."teamRoles"
  )
  THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'Team must retain at least one owner';
  END IF;

  RETURN NULL;
END;
$function$;

-- No browser caller uses a public RPC. PostgreSQL grants EXECUTE on new
-- functions to PUBLIC by default, so revoke both existing and future public
-- function access before PostgREST can expose it. Authenticated needs only the
-- private membership predicate used by the five read policies.
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC;
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA private FROM authenticated;

-- Function EXECUTE defaults are granted to PUBLIC globally by PostgreSQL.
-- Global revokes remove that built-in default and any legacy global grants;
-- schema revokes below also remove legacy per-schema grants.
ALTER DEFAULT PRIVILEGES
  REVOKE ALL PRIVILEGES ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES
  REVOKE ALL PRIVILEGES ON FUNCTIONS FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON FUNCTIONS FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private
  REVOKE ALL PRIVILEGES ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA private
  REVOKE ALL PRIVILEGES ON FUNCTIONS FROM authenticated;

DO $anon_function_privileges$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon'
  ) THEN
    EXECUTE
      'REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM anon';
    EXECUTE
      'REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA private FROM anon';
    EXECUTE
      'ALTER DEFAULT PRIVILEGES
         REVOKE ALL PRIVILEGES ON FUNCTIONS FROM anon';
    EXECUTE
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public
         REVOKE ALL PRIVILEGES ON FUNCTIONS FROM anon';
    EXECUTE
      'ALTER DEFAULT PRIVILEGES IN SCHEMA private
         REVOKE ALL PRIVILEGES ON FUNCTIONS FROM anon';
  END IF;
END
$anon_function_privileges$;

GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_team_member(uuid) TO authenticated;

DROP TRIGGER IF EXISTS users_on_team_serialize_changes
  ON public.users_on_team;

CREATE TRIGGER users_on_team_serialize_changes
BEFORE INSERT OR UPDATE OR DELETE
ON public.users_on_team
FOR EACH ROW
EXECUTE FUNCTION private.serialize_team_membership_change();

DROP TRIGGER IF EXISTS users_on_team_require_owner
  ON public.users_on_team;

CREATE CONSTRAINT TRIGGER users_on_team_require_owner
AFTER INSERT OR UPDATE OR DELETE
ON public.users_on_team
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION private.assert_team_has_owner();

DROP TRIGGER IF EXISTS teams_require_owner
  ON public.teams;

CREATE CONSTRAINT TRIGGER teams_require_owner
AFTER INSERT
ON public.teams
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION private.assert_team_has_owner();

COMMIT;
