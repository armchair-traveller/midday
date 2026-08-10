-- Supabase-owned integration objects for Midday.
--
-- Ordering: apply this after the application schema and authorization
-- migration. Supabase itself must already own the auth and storage schemas;
-- public.users, public.teams, public.users_on_team, public.documents, and the
-- private membership helpers must already exist.

BEGIN;

-- Policy replacement needs one stable authorization boundary. Fail instead of
-- waiting indefinitely for uploads or policy DDL to release storage.objects.
SET LOCAL lock_timeout = '10s';

DO $preflight$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'Supabase Auth is not installed (auth.users is missing)';
  END IF;

  IF to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL
  THEN
    RAISE EXCEPTION 'Supabase Storage is not installed';
  END IF;

  IF to_regclass('public.users') IS NULL
     OR to_regclass('public.teams') IS NULL
     OR to_regclass('public.users_on_team') IS NULL
     OR to_regclass('public.documents') IS NULL
  THEN
    RAISE EXCEPTION 'Apply the Midday application schema before this migration';
  END IF;

  IF to_regprocedure('private.is_team_member(uuid)') IS NULL
     OR to_regprocedure('private.is_team_owner(uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'Apply the Midday authorization migration before this migration';
  END IF;

END
$preflight$;

-- Hold policy DDL and object writes stable from both audits through policy
-- replacement. The surrounding transaction releases this lock on either
-- success or preflight failure.
LOCK TABLE storage.objects IN ACCESS EXCLUSIVE MODE;

DO $storage_policy_preflight$
DECLARE
  unknown_policy_names text;
BEGIN
  SELECT pg_catalog.string_agg(
    pg_catalog.quote_ident(policyname::text),
    ', '
    ORDER BY policyname
  )
  INTO unknown_policy_names
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'storage'
    AND tablename = 'objects'
    AND policyname::text <> ALL (ARRAY[
      'midday vault members select',
      'midday vault members insert',
      'midday vault members update',
      'midday vault members delete',
      'midday avatar owners and members select',
      'midday avatar owners and members insert',
      'midday avatar owners and members update',
      'midday avatar owners and members delete',
      'midday app owners select',
      'midday app owners insert',
      'midday app owners update',
      'midday app owners delete'
    ]::text[]);

  IF unknown_policy_names IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = pg_catalog.format(
        'Storage policy audit required: unknown policies on storage.objects: %s. Review and remove or rename them before retrying; this migration never deletes unknown policies.',
        unknown_policy_names
      );
  END IF;
END
$storage_policy_preflight$;

-- A new GoTrue identity needs a matching application profile before the API
-- can resolve its session. Team creation remains an explicit API transaction;
-- do not restore the historical trigger that also auto-created a team.
CREATE OR REPLACE FUNCTION private.bootstrap_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  INSERT INTO public.users (id, full_name, avatar_url, email)
  VALUES (
    NEW.id,
    NULLIF(NEW.raw_user_meta_data ->> 'full_name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'avatar_url', ''),
    NEW.email
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.bootstrap_auth_user() FROM PUBLIC;

-- Remove the legacy external registration webhook and the old public trigger
-- implementation. They contained deployment-specific endpoints and are not
-- part of the self-hosted onboarding path.
DROP TRIGGER IF EXISTS user_registered ON auth.users;
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION private.bootstrap_auth_user();

DROP FUNCTION IF EXISTS public.handle_new_user();

-- Reject names that can be interpreted differently by a client, proxy, or
-- filesystem adapter. Literal percent signs and unambiguous encodings remain
-- valid. Encoded separators, controls, nested percent encodings, and encoded
-- dot segments are rejected without decoding the stored object name.
CREATE OR REPLACE FUNCTION private.is_safe_storage_object_name(object_name text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path = pg_catalog
AS $function$
DECLARE
  path_segment text;
BEGIN
  IF object_name = ''
     OR octet_length(object_name) > 4096
     OR position(E'\\' IN object_name) > 0
     OR object_name ~ '[[:cntrl:]]'
     OR object_name ~* '%(25|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)'
     OR object_name ~* '%c2%(8[0-9a-f]|9[0-9a-f])'
  THEN
    RETURN false;
  END IF;

  FOREACH path_segment IN ARRAY string_to_array(object_name, '/')
  LOOP
    IF path_segment = ''
       OR path_segment IN ('.', '..')
       OR pg_catalog.regexp_replace(path_segment, '%2e', '.', 'gi')
         IN ('.', '..')
       OR octet_length(path_segment) > 1024
    THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION private.is_safe_storage_object_name(text) FROM PUBLIC;

-- Do not install policies that would strand existing objects. Operators can
-- rename or remove the reported keys and retry the transaction deliberately.
DO $storage_object_preflight$
DECLARE
  unsafe_object_count bigint;
  unsafe_object_examples text;
BEGIN
  SELECT count(*)
  INTO unsafe_object_count
  FROM storage.objects
  WHERE bucket_id IN ('vault', 'avatars', 'apps')
    AND private.is_safe_storage_object_name(name) IS NOT TRUE;

  IF unsafe_object_count > 0 THEN
    SELECT pg_catalog.string_agg(
      pg_catalog.format('%s/%L', unsafe_object.bucket_id, unsafe_object.name),
      ', '
      ORDER BY unsafe_object.bucket_id, unsafe_object.name
    )
    INTO unsafe_object_examples
    FROM (
      SELECT object.bucket_id, object.name
      FROM storage.objects AS object
      WHERE object.bucket_id IN ('vault', 'avatars', 'apps')
        AND private.is_safe_storage_object_name(object.name) IS NOT TRUE
      ORDER BY object.bucket_id, object.name
      LIMIT 20
    ) AS unsafe_object;

    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = pg_catalog.format(
        'Storage object audit required: %s existing Midday object names are unsafe under the new policy. Rename or remove them before retrying. First examples: %s',
        unsafe_object_count,
        unsafe_object_examples
      );
  END IF;
END
$storage_object_preflight$;

-- Turn the first storage path segment into a team UUID without allowing a
-- malformed path to raise from a policy cast. Invalid paths return NULL and
-- therefore fail every team predicate below.
CREATE OR REPLACE FUNCTION private.storage_path_team_id(object_name text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path = pg_catalog
AS $function$
DECLARE
  first_segment text;
BEGIN
  IF NOT private.is_safe_storage_object_name(object_name) THEN
    RETURN NULL;
  END IF;

  first_segment := split_part(object_name, '/', 1);

  IF object_name NOT LIKE '%/%'
     OR first_segment !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  THEN
    RETURN NULL;
  END IF;

  RETURN first_segment::uuid;
END;
$function$;

REVOKE ALL ON FUNCTION private.storage_path_team_id(text) FROM PUBLIC;

-- The browser roles can execute only the predicates needed by Storage RLS.
-- The private schema is not exposed by PostgREST in supabase/config.toml.
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_safe_storage_object_name(text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION private.storage_path_team_id(text) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_team_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_team_owner(uuid) TO authenticated;

-- Keep the three bucket definitions reproducible. vault is private because
-- files are served through signed URLs/API authorization. avatars and apps
-- contain public display assets, but their writes remain RLS-protected.
INSERT INTO storage.buckets (
  id,
  name,
  "public",
  file_size_limit,
  allowed_mime_types
)
VALUES
  ('vault', 'vault', false, NULL, NULL),
  (
    'avatars',
    'avatars',
    true,
    5242880,
    ARRAY[
      'image/avif',
      'image/bmp',
      'image/gif',
      'image/heic',
      'image/heif',
      'image/jpeg',
      'image/png',
      'image/tiff',
      'image/webp',
      'image/x-ms-bmp'
    ]::text[]
  ),
  (
    'apps',
    'apps',
    true,
    3000000,
    ARRAY[
      'image/avif',
      'image/bmp',
      'image/gif',
      'image/heic',
      'image/heif',
      'image/jpeg',
      'image/png',
      'image/tiff',
      'image/webp',
      'image/x-ms-bmp'
    ]::text[]
  )
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    "public" = EXCLUDED."public",
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- An object upload is the durable source for the matching documents row.
-- Derive the path instead of depending on storage.objects.path_tokens so this
-- remains compatible across managed and self-hosted Storage schema versions.
CREATE OR REPLACE FUNCTION private.upsert_vault_document()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  path_tokens text[];
  path_team_id uuid;
  document_owner_id uuid;
  parent_id text;
BEGIN
  path_tokens := string_to_array(NEW.name, '/');
  path_team_id := private.storage_path_team_id(NEW.name);

  IF path_team_id IS NULL OR cardinality(path_tokens) < 2 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'Vault object path must start with a team UUID';
  END IF;

  IF path_tokens[cardinality(path_tokens)] IN (
    '.emptyFolderPlaceholder',
    '.folderPlaceholder'
  ) THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.teams AS team WHERE team.id = path_team_id
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23503',
      MESSAGE = 'Vault object path references an unknown team';
  END IF;

  document_owner_id := NULL;

  -- Keep the cast outside a reorderable SQL boolean expression. Storage can
  -- preserve a non-UUID owner_id for service uploads, and that must never make
  -- the trigger abort an otherwise valid upload.
  IF NEW.owner_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  THEN
    SELECT app_user.id
    INTO document_owner_id
    FROM public.users AS app_user
    WHERE app_user.id = NEW.owner_id::uuid;
  END IF;

  parent_id := CASE
    WHEN cardinality(path_tokens) > 2
      THEN path_tokens[cardinality(path_tokens) - 1]
    ELSE NULL
  END;

  INSERT INTO public.documents (
    id,
    name,
    created_at,
    metadata,
    path_tokens,
    team_id,
    parent_id,
    object_id,
    owner_id,
    processing_status
  )
  VALUES (
    NEW.id,
    NEW.name,
    COALESCE(NEW.created_at, now()),
    NEW.metadata,
    path_tokens,
    path_team_id,
    parent_id,
    NEW.id,
    document_owner_id,
    'pending'
  )
  ON CONFLICT (id) DO UPDATE
  SET name = EXCLUDED.name,
      metadata = EXCLUDED.metadata,
      path_tokens = EXCLUDED.path_tokens,
      team_id = EXCLUDED.team_id,
      parent_id = EXCLUDED.parent_id,
      object_id = EXCLUDED.object_id,
      owner_id = EXCLUDED.owner_id;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.upsert_vault_document() FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.delete_vault_document()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  DELETE FROM public.documents AS document
  WHERE document.object_id = OLD.id;

  RETURN OLD;
END;
$function$;

REVOKE ALL ON FUNCTION private.delete_vault_document() FROM PUBLIC;

-- Remove historical object triggers, including deployment-specific HTTP
-- callbacks. BullMQ jobs are now enqueued explicitly by the API and workers.
DROP TRIGGER IF EXISTS after_insert_objects ON storage.objects;
DROP TRIGGER IF EXISTS before_delete_objects ON storage.objects;
DROP TRIGGER IF EXISTS tr_lp225ozlnzx2 ON storage.objects;
DROP TRIGGER IF EXISTS vault_upload ON storage.objects;
DROP TRIGGER IF EXISTS midday_vault_document_upsert ON storage.objects;
DROP TRIGGER IF EXISTS midday_vault_document_delete ON storage.objects;

CREATE TRIGGER midday_vault_document_upsert
AFTER INSERT OR UPDATE OF name, metadata, owner_id
ON storage.objects
FOR EACH ROW
WHEN (NEW.bucket_id = 'vault')
EXECUTE FUNCTION private.upsert_vault_document();

CREATE TRIGGER midday_vault_document_delete
AFTER DELETE ON storage.objects
FOR EACH ROW
WHEN (OLD.bucket_id = 'vault')
EXECUTE FUNCTION private.delete_vault_document();

DROP FUNCTION IF EXISTS public.insert_into_documents();
DROP FUNCTION IF EXISTS public.delete_from_documents();

-- Supabase owns storage.objects and enables RLS as part of the platform schema.
-- Repeating ALTER TABLE here is both unnecessary and rejected by current
-- Supabase permission hardening; policy and trigger DDL below remains supported.

-- Storage policies are permissive and combine with OR. The preflight above
-- refuses unknown rules; remove only Midday's exact allowlist names so this
-- migration remains idempotent without altering another integration's policy.
DROP POLICY IF EXISTS "midday vault members select" ON storage.objects;
DROP POLICY IF EXISTS "midday vault members insert" ON storage.objects;
DROP POLICY IF EXISTS "midday vault members update" ON storage.objects;
DROP POLICY IF EXISTS "midday vault members delete" ON storage.objects;
DROP POLICY IF EXISTS "midday avatar owners and members select" ON storage.objects;
DROP POLICY IF EXISTS "midday avatar owners and members insert" ON storage.objects;
DROP POLICY IF EXISTS "midday avatar owners and members update" ON storage.objects;
DROP POLICY IF EXISTS "midday avatar owners and members delete" ON storage.objects;
DROP POLICY IF EXISTS "midday app owners select" ON storage.objects;
DROP POLICY IF EXISTS "midday app owners insert" ON storage.objects;
DROP POLICY IF EXISTS "midday app owners update" ON storage.objects;
DROP POLICY IF EXISTS "midday app owners delete" ON storage.objects;

CREATE POLICY "midday vault members select"
ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'vault'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_member(private.storage_path_team_id(name))
);

CREATE POLICY "midday vault members insert"
ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'vault'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_member(private.storage_path_team_id(name))
);

CREATE POLICY "midday vault members update"
ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'vault'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_member(private.storage_path_team_id(name))
)
WITH CHECK (
  bucket_id = 'vault'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_member(private.storage_path_team_id(name))
);

CREATE POLICY "midday vault members delete"
ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'vault'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_member(private.storage_path_team_id(name))
);

CREATE POLICY "midday avatar owners and members select"
ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'avatars'
  AND private.is_safe_storage_object_name(name)
  AND (
    split_part(name, '/', 1) = (SELECT auth.uid())::text
    OR private.is_team_member(private.storage_path_team_id(name))
  )
);

CREATE POLICY "midday avatar owners and members insert"
ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'avatars'
  AND private.is_safe_storage_object_name(name)
  AND (
    split_part(name, '/', 1) = (SELECT auth.uid())::text
    OR private.is_team_owner(private.storage_path_team_id(name))
  )
);

CREATE POLICY "midday avatar owners and members update"
ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'avatars'
  AND private.is_safe_storage_object_name(name)
  AND (
    split_part(name, '/', 1) = (SELECT auth.uid())::text
    OR private.is_team_owner(private.storage_path_team_id(name))
  )
)
WITH CHECK (
  bucket_id = 'avatars'
  AND private.is_safe_storage_object_name(name)
  AND (
    split_part(name, '/', 1) = (SELECT auth.uid())::text
    OR private.is_team_owner(private.storage_path_team_id(name))
  )
);

CREATE POLICY "midday avatar owners and members delete"
ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'avatars'
  AND private.is_safe_storage_object_name(name)
  AND (
    split_part(name, '/', 1) = (SELECT auth.uid())::text
    OR private.is_team_owner(private.storage_path_team_id(name))
  )
);

CREATE POLICY "midday app owners select"
ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'apps'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_owner(private.storage_path_team_id(name))
);

CREATE POLICY "midday app owners insert"
ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'apps'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_owner(private.storage_path_team_id(name))
);

CREATE POLICY "midday app owners update"
ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'apps'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_owner(private.storage_path_team_id(name))
)
WITH CHECK (
  bucket_id = 'apps'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_owner(private.storage_path_team_id(name))
);

CREATE POLICY "midday app owners delete"
ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'apps'
  AND private.is_safe_storage_object_name(name)
  AND private.is_team_owner(private.storage_path_team_id(name))
);

-- Realtime is optional in some self-hosted profiles. If its publication is
-- installed, keep the dashboard's five subscriptions reproducible without
-- failing when a table is already a member or the publication covers all
-- tables.
DO $realtime$
DECLARE
  realtime_table record;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    FOR realtime_table IN
      SELECT *
      FROM (
        VALUES
          ('public', 'activities'),
          ('public', 'customers'),
          ('public', 'documents'),
          ('public', 'inbox'),
          ('public', 'transactions')
      ) AS required_table(schema_name, table_name)
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = realtime_table.schema_name
          AND tablename = realtime_table.table_name
      ) THEN
        EXECUTE format(
          'ALTER PUBLICATION %I ADD TABLE %I.%I',
          'supabase_realtime',
          realtime_table.schema_name,
          realtime_table.table_name
        );
      END IF;
    END LOOP;
  END IF;
END
$realtime$;

COMMIT;
