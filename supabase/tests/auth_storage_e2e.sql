-- Destructive only inside its transaction, which is always rolled back.
-- Run this solely against a disposable database after the minimal Supabase
-- platform fixture and all three ordered root migrations have succeeded.

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  (
    '11111111-1111-4111-8111-111111111111',
    'owner@example.test',
    '{"full_name":"Owner","avatar_url":"https://example.test/owner.png"}'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'member@example.test',
    '{}'
  ),
  (
    '33333333-3333-4333-8333-333333333333',
    'outsider@example.test',
    '{}'
  );

DO $auth_assertions$
BEGIN
  IF (
    SELECT count(*) FROM public.users
    WHERE id IN (
      '11111111-1111-4111-8111-111111111111'::uuid,
      '22222222-2222-4222-8222-222222222222'::uuid,
      '33333333-3333-4333-8333-333333333333'::uuid
    )
  ) <> 3 THEN
    RAISE EXCEPTION 'Auth trigger did not create all application users';
  END IF;

  IF EXISTS (SELECT 1 FROM public.teams)
     OR EXISTS (SELECT 1 FROM public.users_on_team)
  THEN
    RAISE EXCEPTION 'Auth trigger must not create teams or memberships';
  END IF;
END
$auth_assertions$;

INSERT INTO public.teams (id)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.users_on_team (user_id, team_id, role)
VALUES
  (
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'owner'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'member'
  );

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '11111111-1111-4111-8111-111111111111',
  true
);

INSERT INTO storage.objects (id, bucket_id, name, owner_id, metadata)
VALUES
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'vault',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/document.pdf',
    '11111111-1111-4111-8111-111111111111',
    '{"mimetype":"application/pdf"}'
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'vault',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/Q3 100%.pdf',
    '11111111-1111-4111-8111-111111111111',
    '{"mimetype":"application/pdf"}'
  );

INSERT INTO storage.objects (bucket_id, name, owner_id)
VALUES
  (
    'apps',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/logos/logo.png',
    '11111111-1111-4111-8111-111111111111'
  ),
  (
    'avatars',
    '11111111-1111-4111-8111-111111111111/avatar.png',
    '11111111-1111-4111-8111-111111111111'
  ),
  (
    'avatars',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/invoice/logo.png',
    '11111111-1111-4111-8111-111111111111'
  );

DO $owner_denials$
DECLARE
  unsafe_name text;
BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES (
      'vault',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/forbidden.pdf'
    );
    RAISE EXCEPTION 'Cross-team vault insert unexpectedly succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES ('apps', 'logos/unscoped.png');
    RAISE EXCEPTION 'Unscoped apps insert unexpectedly succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  FOREACH unsafe_name IN ARRAY ARRAY[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa//empty.pdf',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/./dot.pdf',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/../parent.pdf',
    E'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/bad\\name.pdf',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/%2e%2e/document.pdf',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/encoded%2fslash.pdf',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/encoded%5cbackslash.pdf',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/encoded%00control.pdf',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/encoded%c2%85control.pdf',
    E'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/inbox/bad\nname.pdf'
  ]
  LOOP
    BEGIN
      INSERT INTO storage.objects (bucket_id, name)
      VALUES ('vault', unsafe_name);
      RAISE EXCEPTION 'Unsafe vault name unexpectedly succeeded: %', unsafe_name;
    EXCEPTION
      WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES (
      'apps',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/logos/%252e%252e.png'
    );
    RAISE EXCEPTION 'Encoded apps traversal unexpectedly succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES (
      'avatars',
      '11111111-1111-4111-8111-111111111111//avatar.png'
    );
    RAISE EXCEPTION 'Empty avatar path segment unexpectedly succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;
END
$owner_denials$;

SELECT set_config(
  'request.jwt.claim.sub',
  '22222222-2222-4222-8222-222222222222',
  true
);

INSERT INTO storage.objects (bucket_id, name, owner_id)
VALUES (
  'avatars',
  '22222222-2222-4222-8222-222222222222/avatar.png',
  '22222222-2222-4222-8222-222222222222'
);

DO $member_denials$
BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES (
      'avatars',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/invoice/member-logo.png'
    );
    RAISE EXCEPTION 'Non-owner team avatar insert unexpectedly succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES (
      'apps',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/logos/member.png'
    );
    RAISE EXCEPTION 'Non-owner apps insert unexpectedly succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;
END
$member_denials$;

RESET ROLE;

DO $document_assertions$
DECLARE
  document_row public.documents%ROWTYPE;
BEGIN
  SELECT * INTO STRICT document_row
  FROM public.documents
  WHERE object_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  IF document_row.team_id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
     OR document_row.parent_id <> 'inbox'
     OR document_row.owner_id <> '11111111-1111-4111-8111-111111111111'
     OR document_row.processing_status <> 'pending'
  THEN
    RAISE EXCEPTION 'Vault document projection is incorrect';
  END IF;
END
$document_assertions$;

UPDATE public.documents
SET processing_status = 'completed'
WHERE object_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '11111111-1111-4111-8111-111111111111',
  true
);
UPDATE storage.objects
SET metadata = '{"mimetype":"application/pdf","updated":true}'
WHERE id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
RESET ROLE;

DO $status_assertion$
BEGIN
  IF (
    SELECT processing_status
    FROM public.documents
    WHERE object_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  ) <> 'completed' THEN
    RAISE EXCEPTION 'Vault metadata update reset document processing status';
  END IF;
END
$status_assertion$;

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '11111111-1111-4111-8111-111111111111',
  true
);
-- Current Supabase Storage protects against orphaning blobs by allowing object
-- table deletes only when the Storage API marks its transaction explicitly.
-- Mirror that production deletion context while retaining authenticated RLS.
SELECT set_config('storage.allow_delete_query', 'true', true);
DELETE FROM storage.objects
WHERE id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
RESET ROLE;

DO $delete_assertion$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.documents
    WHERE object_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  ) THEN
    RAISE EXCEPTION 'Vault delete did not remove the document projection';
  END IF;
END
$delete_assertion$;

ROLLBACK;
