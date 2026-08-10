-- Destructive only inside its transaction, which is always rolled back.
-- Run after the minimal Supabase platform fixture and all ordered root
-- migrations have succeeded.

BEGIN;

-- This file is invoked by a separate psql process after migrations. Force the
-- same minimal path a fresh direct application connection can have so no
-- assertion accidentally inherits the migration session's `extensions` path.
SET LOCAL search_path = public, pg_catalog;

DO $pg_trgm_runtime_contract$
BEGIN
  IF extensions.word_similarity('Trigrm', 'Runtime Trigram Bank') <= 0.3 THEN
    RAISE EXCEPTION 'Qualified pg_trgm word similarity is unavailable';
  END IF;

  IF extensions.similarity('invoice', 'invoices') <= 0 THEN
    RAISE EXCEPTION 'Qualified pg_trgm similarity is unavailable';
  END IF;

  IF NOT (
    'Runtime Trigram Bank'
      OPERATOR(extensions.%>)
    'Runtime Trigram Bank'
  ) THEN
    RAISE EXCEPTION 'Qualified pg_trgm word-similarity operator is unavailable';
  END IF;
END
$pg_trgm_runtime_contract$;

DO $function_inventory$
DECLARE
  required_signature text;
BEGIN
  FOREACH required_signature IN ARRAY ARRAY[
    'public.nanoid(integer,text,double precision)',
    'public.generate_inbox(integer)',
    'public.extract_product_names(json)',
    'public.generate_inbox_fts(text,text)',
    'public.get_bank_account_currencies(uuid)',
    'public.get_team_bank_accounts_balances(uuid)',
    'public.match_similar_documents_by_title(uuid,uuid,double precision,integer)',
    'public.total_duration(public.tracker_projects)',
    'public.get_project_total_amount(public.tracker_projects)',
    'public.get_assigned_users_for_project(public.tracker_projects)',
    'public.midday_search_candidates(uuid,text)',
    'public.global_search(text,uuid,text,integer,integer,double precision)',
    'public.global_semantic_search(uuid,text,text,text,text[],numeric,numeric,numeric,text,text,text,text,text,integer,integer)',
    'private.get_teams_for_authenticated_user()'
  ]
  LOOP
    IF to_regprocedure(required_signature) IS NULL THEN
      RAISE EXCEPTION 'Missing required function: %', required_signature;
    END IF;
  END LOOP;
END
$function_inventory$;

DO $nanoid_validation$
BEGIN
  BEGIN
    PERFORM public.nanoid(NULL, 'ab', 1.6);
    RAISE EXCEPTION 'nanoid accepted a NULL size';
  EXCEPTION
    WHEN SQLSTATE '22023' THEN NULL;
  END;

  BEGIN
    PERFORM public.nanoid(8, NULL, 1.6);
    RAISE EXCEPTION 'nanoid accepted a NULL alphabet';
  EXCEPTION
    WHEN SQLSTATE '22023' THEN NULL;
  END;

  BEGIN
    PERFORM public.nanoid(8, 'ab', NULL);
    RAISE EXCEPTION 'nanoid accepted a NULL additional-bytes factor';
  EXCEPTION
    WHEN SQLSTATE '22023' THEN NULL;
  END;
END
$nanoid_validation$;

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  (
    '41000000-0000-4000-8000-000000000001',
    'schema-owner-a@example.test',
    '{"full_name":"Schema owner A"}'
  ),
  (
    '41000000-0000-4000-8000-000000000002',
    'schema-owner-b@example.test',
    '{"full_name":"Schema owner B"}'
  );

INSERT INTO public.teams (id, name)
VALUES
  ('42000000-0000-4000-8000-000000000001', 'Schema team A'),
  ('42000000-0000-4000-8000-000000000002', 'Schema team B');

INSERT INTO public.users_on_team (user_id, team_id, role)
VALUES
  (
    '41000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001',
    'owner'
  ),
  (
    '41000000-0000-4000-8000-000000000002',
    '42000000-0000-4000-8000-000000000002',
    'owner'
  );

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

INSERT INTO public.user_invites (id, team_id, email, role, invited_by)
VALUES
  (
    '43000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001',
    'invite-a@example.test',
    'member',
    '41000000-0000-4000-8000-000000000001'
  ),
  (
    '43000000-0000-4000-8000-000000000002',
    '42000000-0000-4000-8000-000000000001',
    'invite-b@example.test',
    'member',
    '41000000-0000-4000-8000-000000000001'
  );

DO $random_default_assertions$
DECLARE
  first_inbox_id text;
  second_inbox_id text;
  first_invite_code text;
  second_invite_code text;
BEGIN
  SELECT inbox_id INTO STRICT first_inbox_id
  FROM public.teams
  WHERE id = '42000000-0000-4000-8000-000000000001';

  SELECT inbox_id INTO STRICT second_inbox_id
  FROM public.teams
  WHERE id = '42000000-0000-4000-8000-000000000002';

  IF first_inbox_id = second_inbox_id
     OR first_inbox_id !~ '^[0-9a-z]{10}$'
     OR second_inbox_id !~ '^[0-9a-z]{10}$'
  THEN
    RAISE EXCEPTION 'Team inbox IDs are not distinct random 10-character values';
  END IF;

  SELECT code INTO STRICT first_invite_code
  FROM public.user_invites
  WHERE id = '43000000-0000-4000-8000-000000000001';

  SELECT code INTO STRICT second_invite_code
  FROM public.user_invites
  WHERE id = '43000000-0000-4000-8000-000000000002';

  IF first_invite_code = second_invite_code
     OR char_length(first_invite_code) <> 24
     OR char_length(second_invite_code) <> 24
  THEN
    RAISE EXCEPTION 'Invite codes are not distinct random 24-character values';
  END IF;
END
$random_default_assertions$;

INSERT INTO public.inbox (id, team_id, display_name, meta)
VALUES (
  '44000000-0000-4000-8000-000000000001',
  '42000000-0000-4000-8000-000000000001',
  'Quarterly invoice',
  '{"products":["Acme Widget","Priority Support"]}'
);

DO $inbox_fts_assertion$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.inbox
    WHERE id = '44000000-0000-4000-8000-000000000001'
      AND fts @@ plainto_tsquery(
        'english',
        'quarterly Acme Widget Priority Support'
      )
  ) THEN
    RAISE EXCEPTION 'Inbox FTS omitted display or product names';
  END IF;
END
$inbox_fts_assertion$;

INSERT INTO public.documents (id, name, team_id, title, body)
VALUES
  (
    '45000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001/null-fields.pdf',
    '42000000-0000-4000-8000-000000000001',
    NULL,
    NULL
  ),
  (
    '45000000-0000-4000-8000-000000000002',
    '42000000-0000-4000-8000-000000000001/source.pdf',
    '42000000-0000-4000-8000-000000000001',
    'Acme annual invoice',
    NULL
  ),
  (
    '45000000-0000-4000-8000-000000000003',
    '42000000-0000-4000-8000-000000000001/match.pdf',
    '42000000-0000-4000-8000-000000000001',
    'Acme annual invoices',
    NULL
  ),
  (
    '45000000-0000-4000-8000-000000000004',
    '42000000-0000-4000-8000-000000000002/cross-team.pdf',
    '42000000-0000-4000-8000-000000000002',
    'Acme annual invoice',
    NULL
  );

DO $document_assertions$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.documents
    WHERE id = '45000000-0000-4000-8000-000000000001'
      AND fts = ''::tsvector
  ) THEN
    RAISE EXCEPTION 'Document NULL title/body did not produce an empty FTS value';
  END IF;

  IF (
    SELECT count(*)
    FROM public.match_similar_documents_by_title(
      '45000000-0000-4000-8000-000000000002',
      '42000000-0000-4000-8000-000000000001',
      0,
      10
    )
  ) <> 1 THEN
    RAISE EXCEPTION 'Document title matching did not stay inside its team';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.match_similar_documents_by_title(
      '45000000-0000-4000-8000-000000000002',
      '42000000-0000-4000-8000-000000000001',
      0,
      10
    ) AS match
    WHERE match.id <> '45000000-0000-4000-8000-000000000003'
  ) THEN
    RAISE EXCEPTION 'Document title matching leaked a cross-team row';
  END IF;
END
$document_assertions$;

INSERT INTO public.bank_connections (
  id,
  institution_id,
  team_id,
  name,
  logo_url,
  provider
)
VALUES
  (
    '46000000-0000-4000-8000-000000000001',
    'schema-bank-a',
    '42000000-0000-4000-8000-000000000001',
    'Schema bank A',
    'https://example.test/a.png',
    'gocardless'
  ),
  (
    '46000000-0000-4000-8000-000000000002',
    'schema-bank-b',
    '42000000-0000-4000-8000-000000000002',
    'Schema bank B',
    'https://example.test/b.png',
    'gocardless'
  );

INSERT INTO public.bank_accounts (
  id,
  created_by,
  team_id,
  name,
  currency,
  bank_connection_id,
  enabled,
  account_id,
  balance
)
VALUES
  (
    '47000000-0000-4000-8000-000000000001',
    '41000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001',
    'Enabled A',
    'USD',
    '46000000-0000-4000-8000-000000000001',
    true,
    'schema-account-a',
    125.50
  ),
  (
    '47000000-0000-4000-8000-000000000002',
    '41000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001',
    'Disabled A',
    'GBP',
    '46000000-0000-4000-8000-000000000001',
    false,
    'schema-account-disabled',
    999.00
  ),
  (
    '47000000-0000-4000-8000-000000000003',
    '41000000-0000-4000-8000-000000000002',
    '42000000-0000-4000-8000-000000000002',
    'Enabled B',
    'EUR',
    '46000000-0000-4000-8000-000000000002',
    true,
    'schema-account-b',
    800.00
  );

DO $bank_assertions$
BEGIN
  IF (
    SELECT array_agg(currency ORDER BY currency)
    FROM public.get_bank_account_currencies(
      '42000000-0000-4000-8000-000000000001'
    )
  ) IS DISTINCT FROM ARRAY['USD']::text[] THEN
    RAISE EXCEPTION 'Bank-account currencies were not team/enabled scoped';
  END IF;

  IF (
    SELECT count(*)
    FROM public.get_team_bank_accounts_balances(
      '42000000-0000-4000-8000-000000000001'
    )
  ) <> 1 THEN
    RAISE EXCEPTION 'Bank-account balances were not team/enabled scoped';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.get_team_bank_accounts_balances(
      '42000000-0000-4000-8000-000000000001'
    ) AS account
    WHERE account.id = '47000000-0000-4000-8000-000000000001'
      AND account.logo_url = 'https://example.test/a.png'
  ) THEN
    RAISE EXCEPTION 'Bank-account balance projection is incomplete';
  END IF;
END
$bank_assertions$;

INSERT INTO public.tracker_projects (id, team_id, name, rate, currency)
VALUES (
  '48000000-0000-4000-8000-000000000001',
  '42000000-0000-4000-8000-000000000001',
  'Acme implementation',
  120,
  'USD'
);

INSERT INTO public.tracker_entries (
  id,
  project_id,
  assigned_id,
  team_id,
  duration
)
VALUES
  (
    '49000000-0000-4000-8000-000000000001',
    '48000000-0000-4000-8000-000000000001',
    '41000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001',
    1800
  ),
  (
    '49000000-0000-4000-8000-000000000002',
    '48000000-0000-4000-8000-000000000001',
    '41000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001',
    900
  ),
  (
    '49000000-0000-4000-8000-000000000003',
    '48000000-0000-4000-8000-000000000001',
    '41000000-0000-4000-8000-000000000002',
    '42000000-0000-4000-8000-000000000002',
    3600
  );

DO $tracker_assertions$
DECLARE
  project public.tracker_projects%ROWTYPE;
  assigned_users json;
BEGIN
  SELECT * INTO STRICT project
  FROM public.tracker_projects
  WHERE id = '48000000-0000-4000-8000-000000000001';

  IF public.total_duration(project) <> 2700 THEN
    RAISE EXCEPTION 'Tracker duration included a cross-team entry';
  END IF;

  IF public.get_project_total_amount(project) <> 90.00 THEN
    RAISE EXCEPTION 'Tracker amount is incorrect or cross-team contaminated';
  END IF;

  assigned_users := public.get_assigned_users_for_project(project);

  IF json_array_length(assigned_users) <> 1
     OR assigned_users -> 0 ->> 'user_id'
       <> '41000000-0000-4000-8000-000000000001'
  THEN
    RAISE EXCEPTION 'Assigned users were not project/team scoped';
  END IF;
END
$tracker_assertions$;

INSERT INTO public.customers (id, name, email, team_id)
VALUES
  (
    '50000000-0000-4000-8000-000000000001',
    'Acme search customer',
    'acme-a@example.test',
    '42000000-0000-4000-8000-000000000001'
  ),
  (
    '50000000-0000-4000-8000-000000000002',
    'Acme search customer',
    'acme-b@example.test',
    '42000000-0000-4000-8000-000000000002'
  );

INSERT INTO public.invoices (
  id,
  team_id,
  invoice_number,
  customer_name,
  amount,
  currency,
  status,
  issue_date,
  due_date
)
VALUES
  (
    '51000000-0000-4000-8000-000000000001',
    '42000000-0000-4000-8000-000000000001',
    'ACME-125',
    'Acme search customer',
    125,
    'USD',
    'unpaid',
    '2026-01-15T00:00:00Z',
    '2026-02-15T00:00:00Z'
  ),
  (
    '51000000-0000-4000-8000-000000000002',
    '42000000-0000-4000-8000-000000000002',
    'ACME-125',
    'Acme search customer',
    125,
    'USD',
    'unpaid',
    '2026-01-15T00:00:00Z',
    '2026-02-15T00:00:00Z'
  );

DO $search_assertions$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.global_search(
      'Acme',
      '42000000-0000-4000-8000-000000000001',
      'english',
      30,
      10,
      0.01
    ) AS result
    WHERE result.id = '50000000-0000-4000-8000-000000000001'
      AND result.type = 'customer'
      AND result.title = 'Acme search customer'
  ) THEN
    RAISE EXCEPTION 'Global search did not return the in-team customer';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.global_search(
      'Acme',
      '42000000-0000-4000-8000-000000000001',
      'english',
      30,
      10,
      0.01
    ) AS result
    WHERE result.id IN (
      '50000000-0000-4000-8000-000000000002',
      '51000000-0000-4000-8000-000000000002'
    )
  ) THEN
    RAISE EXCEPTION 'Global search leaked a cross-team result';
  END IF;

  IF (
    SELECT count(*)
    FROM public.global_semantic_search(
      '42000000-0000-4000-8000-000000000001',
      'Acme',
      '2026-01-01',
      '2026-01-31',
      ARRAY['invoices'],
      125,
      NULL,
      NULL,
      'unpaid',
      'USD',
      'english',
      '2026-02-01',
      '2026-02-28',
      10,
      10
    ) AS result
    WHERE result.id = '51000000-0000-4000-8000-000000000001'
      AND result.type = 'invoice'
  ) <> 1 THEN
    RAISE EXCEPTION 'Semantic search did not honor its documented filters';
  END IF;
END
$search_assertions$;

ROLLBACK;
