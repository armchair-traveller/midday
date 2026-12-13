-- ============================================================================
-- Personal Midday — Hosted Supabase Bootstrap (Step 1: Run BEFORE drizzle-kit push)
-- ============================================================================
-- Safe and idempotent to run multiple times on a Hosted Supabase project.
-- IMPORTANT: Does NOT touch or overwrite Supabase's built-in `auth.*` schema,
-- `auth.uid()`, or `auth.jwt()`.
-- ============================================================================

-- 1. Required PostgreSQL extensions
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. Private helper schema used by Row Level Security policies
CREATE SCHEMA IF NOT EXISTS private;

-- 3. Stub RLS helper function so `drizzle-kit push` can create RLS policies
--    referencing `private.get_teams_for_authenticated_user()` before
--    `public.users_on_team` exists. Replaced by the real implementation in
--    `02-post-push.sql`.
CREATE OR REPLACE FUNCTION private.get_teams_for_authenticated_user()
  RETURNS SETOF uuid
  LANGUAGE sql
  SECURITY DEFINER
  STABLE
  SET search_path = public
AS $$
  SELECT '00000000-0000-0000-0000-000000000000'::uuid LIMIT 0;
$$;

-- 4. IMMUTABLE helper functions required by generated tsvector column `public.inbox.fts`
CREATE OR REPLACE FUNCTION public.extract_product_names(data json)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
AS $$
  SELECT COALESCE(
    (
      SELECT string_agg(elem->>'name', ' ')
      FROM json_array_elements(
        CASE
          WHEN data IS NOT NULL AND json_typeof(data) = 'array' THEN data
          ELSE '[]'::json
        END
      ) AS elem
    ),
    ''
  );
$$;

CREATE OR REPLACE FUNCTION public.generate_inbox_fts(name text, products text)
  RETURNS tsvector
  LANGUAGE sql
  IMMUTABLE
AS $$
  SELECT to_tsvector('english', COALESCE(name, '') || ' ' || COALESCE(products, ''));
$$;
