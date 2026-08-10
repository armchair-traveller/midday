-- Prerequisites for drizzle-kit push on a bare Postgres instance.
-- Only creates extensions, schemas, and prerequisite functions that Supabase
-- provides in production but don't exist in a vanilla PG container.
-- All tables/enums/indexes are handled by drizzle-kit push.

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS private;
CREATE SCHEMA IF NOT EXISTS extensions;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

DO $$
BEGIN
  EXECUTE format(
    'ALTER DATABASE %I SET search_path TO public, extensions',
    current_database()
  );
END
$$;

CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY
);

DO $$
BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
  LANGUAGE sql AS $$
    SELECT COALESCE(
      NULLIF(current_setting('request.jwt.claim.sub', true), ''),
      '00000000-0000-0000-0000-000000000000'
    )::uuid
  $$;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
  LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;

CREATE OR REPLACE FUNCTION private.get_teams_for_authenticated_user()
  RETURNS SETOF uuid LANGUAGE sql
  AS $$ SELECT '00000000-0000-0000-0000-000000000000'::uuid LIMIT 0 $$;

CREATE OR REPLACE FUNCTION private.is_team_member(requested_team_id uuid)
  RETURNS boolean LANGUAGE sql
  AS $$ SELECT false $$;

CREATE OR REPLACE FUNCTION private.is_team_owner(requested_team_id uuid)
  RETURNS boolean LANGUAGE sql
  AS $$ SELECT false $$;

CREATE OR REPLACE FUNCTION public.nanoid(
  size integer DEFAULT 21,
  alphabet text DEFAULT '_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  additionalbytesfactor double precision DEFAULT 1.6
)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  alphabet_length integer;
  batch_size integer;
  bytes bytea;
  byte_offset integer;
  random_byte integer;
  rejection_limit integer;
  result text := '';
BEGIN
  IF size IS NULL OR size < 1 OR size > 128 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid size must be between 1 and 128';
  END IF;

  IF alphabet IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid alphabet must not be null';
  END IF;

  alphabet_length := pg_catalog.char_length(alphabet);
  IF alphabet_length < 2 OR alphabet_length > 256 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid alphabet must contain between 2 and 256 characters';
  END IF;

  IF additionalbytesfactor IS NULL
     OR additionalbytesfactor <= 0
     OR additionalbytesfactor > 10
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'nanoid additional bytes factor must be greater than 0 and at most 10';
  END IF;

  rejection_limit := 256 - (256 % alphabet_length);
  batch_size := LEAST(
    1024,
    GREATEST(
      16,
      pg_catalog.ceil(additionalbytesfactor * size)::integer
    )
  );

  WHILE pg_catalog.char_length(result) < size LOOP
    bytes := extensions.gen_random_bytes(batch_size);

    FOR byte_offset IN 0..pg_catalog.octet_length(bytes) - 1 LOOP
      random_byte := pg_catalog.get_byte(bytes, byte_offset);
      IF random_byte < rejection_limit THEN
        result := result || pg_catalog.substr(
          alphabet,
          (random_byte % alphabet_length) + 1,
          1
        );
        EXIT WHEN pg_catalog.char_length(result) = size;
      END IF;
    END LOOP;
  END LOOP;

  RETURN result;
END
$$;

CREATE OR REPLACE FUNCTION public.generate_inbox(requested_size integer)
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT public.nanoid(
    requested_size,
    '0123456789abcdefghijklmnopqrstuvwxyz',
    1.6
  )
$$;

CREATE OR REPLACE FUNCTION public.extract_product_names(products_json json)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT COALESCE(
    CASE json_typeof(products_json)
      WHEN 'array' THEN (
        SELECT string_agg(value, ',')
        FROM json_array_elements_text(products_json) AS product(value)
      )
      ELSE ''
    END,
    ''
  )
$$;

CREATE OR REPLACE FUNCTION public.generate_inbox_fts(
  display_name_text text,
  product_names text
)
RETURNS tsvector
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT to_tsvector(
    'pg_catalog.english'::regconfig,
    COALESCE(display_name_text, '') || ' ' || COALESCE(product_names, '')
  )
$$;
