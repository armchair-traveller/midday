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
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;

-- 2. Private helper schema used by Row Level Security policies
CREATE SCHEMA IF NOT EXISTS private;

-- 3. Stub RLS helper functions so `drizzle-kit push` can create RLS policies
--    referencing `private.get_teams_for_authenticated_user()` or
--    `private.get_invites_for_authenticated_user()` before tables exist.
--    Only created if absent so re-running `01-pre-push.sql` on a live DB
--    never overwrites the real implementations installed by `02-post-push.sql`.
DO $$
BEGIN
  IF to_regprocedure('private.get_teams_for_authenticated_user()') IS NULL THEN
    CREATE FUNCTION private.get_teams_for_authenticated_user()
      RETURNS SETOF uuid
      LANGUAGE sql
      SECURITY DEFINER
      STABLE
      SET search_path = public
    AS $fn$
      SELECT '00000000-0000-0000-0000-000000000000'::uuid LIMIT 0;
    $fn$;
  END IF;

  IF to_regprocedure('private.get_invites_for_authenticated_user()') IS NULL THEN
    CREATE FUNCTION private.get_invites_for_authenticated_user()
      RETURNS SETOF uuid
      LANGUAGE sql
      SECURITY DEFINER
      STABLE
      SET search_path = public
    AS $fn$
      SELECT '00000000-0000-0000-0000-000000000000'::uuid LIMIT 0;
    $fn$;
  END IF;
END;
$$;

-- 4. ID generator functions required by column defaults on `public.teams.inbox_id`
--    (`generate_inbox(10)`) and `public.user_invites.code` (`nanoid(24)`).
CREATE OR REPLACE FUNCTION public.nanoid_optimized(
  size integer,
  alphabet text,
  mask integer,
  step integer
)
  RETURNS text
  LANGUAGE plpgsql
  PARALLEL SAFE
  SET search_path = public, extensions
AS $$
DECLARE
  idBuilder      text := '';
  counter        int  := 0;
  bytes          bytea;
  alphabetIndex  int;
  alphabetArray  text[];
  alphabetLength int  := 64;
BEGIN
  alphabetArray := regexp_split_to_array(alphabet, '');
  alphabetLength := array_length(alphabetArray, 1);

  LOOP
    bytes := extensions.gen_random_bytes(step);
    FOR counter IN 0..step - 1 LOOP
      alphabetIndex := (get_byte(bytes, counter) & mask) + 1;
      IF alphabetIndex <= alphabetLength THEN
        idBuilder := idBuilder || alphabetArray[alphabetIndex];
        IF length(idBuilder) = size THEN
          RETURN idBuilder;
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.nanoid(
  size integer DEFAULT 21,
  alphabet text DEFAULT '_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'::text,
  additionalbytesfactor double precision DEFAULT 1.6
)
  RETURNS text
  LANGUAGE plpgsql
  PARALLEL SAFE
  SET search_path = public, extensions
AS $$
DECLARE
  alphabetArray  text[];
  alphabetLength int := 64;
  mask           int := 63;
  step           int := 34;
BEGIN
  IF size IS NULL OR size < 1 THEN
    RAISE EXCEPTION 'The size must be defined and greater than 0!';
  END IF;

  IF alphabet IS NULL OR length(alphabet) = 0 OR length(alphabet) > 255 THEN
    RAISE EXCEPTION 'The alphabet can''t be undefined, zero or bigger than 255 symbols!';
  END IF;

  IF additionalbytesfactor IS NULL OR additionalbytesfactor < 1 THEN
    RAISE EXCEPTION 'The additional bytes factor can''t be less than 1!';
  END IF;

  alphabetArray := regexp_split_to_array(alphabet, '');
  alphabetLength := array_length(alphabetArray, 1);
  mask := (2 << cast(floor(log(alphabetLength - 1) / log(2)) AS int)) - 1;
  step := cast(ceil(additionalbytesfactor * mask * size / alphabetLength) AS int);

  IF step > 1024 THEN
    step := 1024;
  END IF;

  RETURN public.nanoid_optimized(size, alphabet, mask, step);
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_inbox(size integer)
  RETURNS text
  LANGUAGE plpgsql
  SET search_path = public, extensions
AS $$
DECLARE
  characters TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  bytes BYTEA := extensions.gen_random_bytes(size);
  l INT := length(characters);
  i INT := 0;
  output TEXT := '';
BEGIN
  WHILE i < size LOOP
    output := output || substr(characters, get_byte(bytes, i) % l + 1, 1);
    i := i + 1;
  END LOOP;
  RETURN lower(output);
END;
$$;

-- 5. IMMUTABLE helper functions required by generated tsvector column `public.inbox.fts`
--    Handles both JSON string arrays (`["Item A"]`) and object arrays (`[{"name": "Item A"}]`).
CREATE OR REPLACE FUNCTION public.extract_product_names(data json)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
AS $$
  SELECT COALESCE(
    (
      SELECT string_agg(
        CASE
          WHEN json_typeof(elem) = 'string' THEN elem #>> '{}'
          WHEN json_typeof(elem) = 'object' THEN elem->>'name'
          ELSE NULL
        END,
        ' '
      )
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
