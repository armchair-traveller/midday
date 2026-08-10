-- Run with `psql -v ON_ERROR_STOP=1 -f supabase/tests/auth_storage.sql`
-- after a complete application + Supabase bootstrap.

BEGIN;

DO $assertions$
DECLARE
  bucket_count integer;
  policy_count integer;
  unexpected_policy_names text;
BEGIN
  SELECT count(*) INTO bucket_count
  FROM storage.buckets
  WHERE (id, "public") IN (
    ('vault', false),
    ('avatars', true),
    ('apps', true)
  );

  IF bucket_count <> 3 THEN
    RAISE EXCEPTION 'Expected all three Midday storage buckets';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'auth.users'::regclass
      AND tgname = 'on_auth_user_created'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Missing auth user bootstrap trigger';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'storage.objects'::regclass
      AND tgname = 'midday_vault_document_upsert'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Missing vault document upsert trigger';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'storage.objects'::regclass
      AND tgname = 'midday_vault_document_delete'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Missing vault document delete trigger';
  END IF;

  SELECT count(*) INTO policy_count
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'storage'
    AND tablename = 'objects'
    AND policyname LIKE 'midday %';

  IF policy_count <> 12 THEN
    RAISE EXCEPTION 'Expected 12 Midday storage policies, found %', policy_count;
  END IF;

  SELECT pg_catalog.string_agg(policyname::text, ', ' ORDER BY policyname)
  INTO unexpected_policy_names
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

  IF unexpected_policy_names IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected storage policies survived: %', unexpected_policy_names;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND roles <> ARRAY['authenticated']::name[]
  ) THEN
    RAISE EXCEPTION 'Storage object policy is granted beyond authenticated';
  END IF;

  IF private.storage_path_team_id(
    '00000000-0000-4000-8000-000000000001/document.pdf'
  ) <> '00000000-0000-4000-8000-000000000001'::uuid THEN
    RAISE EXCEPTION 'Valid team storage path did not parse';
  END IF;

  IF NOT private.is_safe_storage_object_name(
    '00000000-0000-4000-8000-000000000001/inbox/document.pdf'
  ) OR NOT private.is_safe_storage_object_name(
    '00000000-0000-4000-8000-000000000001/inbox/Q3 100%.pdf'
  ) OR NOT private.is_safe_storage_object_name(
    '00000000-0000-4000-8000-000000000001/inbox/receipt%20one.pdf'
  ) THEN
    RAISE EXCEPTION 'Valid storage object name was rejected';
  END IF;

  IF private.storage_path_team_id('../document.pdf') IS NOT NULL
     OR private.storage_path_team_id('logos/document.png') IS NOT NULL
     OR private.storage_path_team_id('00000000-0000-0000-0000-000000000001') IS NOT NULL
  THEN
    RAISE EXCEPTION 'Malformed storage path parsed as a team path';
  END IF;

  IF private.is_safe_storage_object_name('team//document.pdf')
     OR private.is_safe_storage_object_name('team/./document.pdf')
     OR private.is_safe_storage_object_name('team/../document.pdf')
     OR private.is_safe_storage_object_name(E'team/bad\\name.pdf')
     OR private.is_safe_storage_object_name('team/%2e%2e/document.pdf')
     OR private.is_safe_storage_object_name('team/%252e%252e/document.pdf')
     OR private.is_safe_storage_object_name('team/encoded%2fslash.pdf')
     OR private.is_safe_storage_object_name('team/encoded%5cbackslash.pdf')
     OR private.is_safe_storage_object_name('team/encoded%00control.pdf')
     OR private.is_safe_storage_object_name('team/encoded%c2%85control.pdf')
     OR private.is_safe_storage_object_name(E'team/bad\nname.pdf')
  THEN
    RAISE EXCEPTION 'Unsafe storage object name passed validation';
  END IF;

  IF NOT private.is_safe_storage_object_name(
    '00000000-0000-4000-8000-000000000001/' || repeat('a', 1024)
  ) OR private.is_safe_storage_object_name(
    '00000000-0000-4000-8000-000000000001/' || repeat('a', 1025)
  ) THEN
    RAISE EXCEPTION 'Storage path segment byte limit is not 1024';
  END IF;

  IF NOT private.is_safe_storage_object_name(
    '00000000-0000-4000-8000-000000000001/'
      || repeat('a', 1014) || '/'
      || repeat('b', 1014) || '/'
      || repeat('c', 1014) || '/'
      || repeat('d', 1014)
  ) OR private.is_safe_storage_object_name(
    '00000000-0000-4000-8000-000000000001/'
      || repeat('a', 1014) || '/'
      || repeat('b', 1014) || '/'
      || repeat('c', 1014) || '/'
      || repeat('d', 1015)
  ) THEN
    RAISE EXCEPTION 'Storage object-name byte limit is not 4096';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication
    WHERE pubname = 'supabase_realtime'
  ) AND EXISTS (
    SELECT required_table.table_name
    FROM (
      VALUES
        ('activities'),
        ('customers'),
        ('documents'),
        ('inbox'),
        ('transactions')
    ) AS required_table(table_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_publication_tables AS publication_table
      WHERE publication_table.pubname = 'supabase_realtime'
        AND publication_table.schemaname = 'public'
        AND publication_table.tablename = required_table.table_name
    )
  ) THEN
    RAISE EXCEPTION 'Supabase Realtime publication is missing a dashboard table';
  END IF;
END
$assertions$;

ROLLBACK;

\ir auth_storage_e2e.sql
