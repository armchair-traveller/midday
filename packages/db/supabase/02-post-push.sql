-- ============================================================================
-- Personal Midday — Hosted Supabase Bootstrap (Step 2: Run AFTER drizzle-kit push)
-- ============================================================================
-- Safe and idempotent to run multiple times on a Hosted Supabase project.
-- Run this after `bun run --cwd packages/db db:push` completes.
-- ============================================================================

-- ============================================================================
-- 1. Private RLS & Search Helper Functions
-- ============================================================================

CREATE OR REPLACE FUNCTION private.get_teams_for_authenticated_user()
  RETURNS SETOF uuid
  LANGUAGE sql
  SECURITY DEFINER
  STABLE
  SET search_path = public
AS $$
  SELECT team_id
  FROM public.users_on_team
  WHERE user_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION private.get_invites_for_authenticated_user()
  RETURNS SETOF uuid
  LANGUAGE sql
  SECURITY DEFINER
  STABLE
  SET search_path = public
AS $$
  SELECT team_id
  FROM public.user_invites
  WHERE email IS NOT NULL
    AND email = (auth.jwt() ->> 'email');
$$;

CREATE OR REPLACE FUNCTION private.resolve_search_config(p_lang text)
  RETURNS regconfig
  LANGUAGE plpgsql
  STABLE
  SET search_path = public, pg_catalog
AS $$
DECLARE
  v_norm text := lower(btrim(COALESCE(p_lang, 'english')));
  v_cfg  text;
BEGIN
  v_cfg := CASE v_norm
    WHEN 'en' THEN 'english'
    WHEN 'sv' THEN 'swedish'
    WHEN 'de' THEN 'german'
    WHEN 'fr' THEN 'french'
    WHEN 'es' THEN 'spanish'
    WHEN 'it' THEN 'italian'
    WHEN 'nl' THEN 'dutch'
    WHEN 'pt' THEN 'portuguese'
    WHEN 'da' THEN 'danish'
    WHEN 'no' THEN 'norwegian'
    WHEN 'nb' THEN 'norwegian'
    WHEN 'fi' THEN 'finnish'
    WHEN 'ru' THEN 'russian'
    WHEN 'tr' THEN 'turkish'
    ELSE v_norm
  END;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_ts_config
    WHERE cfgname = v_cfg
  ) THEN
    RETURN v_cfg::regconfig;
  END IF;

  RETURN 'english'::regconfig;
END;
$$;

CREATE OR REPLACE FUNCTION private.build_prefix_tsquery(
  p_lang regconfig,
  p_term text
)
  RETURNS tsquery
  LANGUAGE plpgsql
  IMMUTABLE
  SET search_path = public, pg_catalog
AS $$
DECLARE
  v_expr text;
BEGIN
  SELECT string_agg(tok || ':*', ' & ')
  INTO v_expr
  FROM (
    SELECT tok
    FROM unnest(regexp_split_to_array(btrim(COALESCE(p_term, '')), '[^[:alnum:]]+')) AS tok
    WHERE tok <> ''
  ) t;

  IF v_expr IS NULL OR v_expr = '' THEN
    RETURN NULL;
  END IF;

  BEGIN
    RETURN to_tsquery(p_lang, v_expr);
  EXCEPTION WHEN OTHERS THEN
    RETURN plainto_tsquery(p_lang, p_term);
  END;
END;
$$;

GRANT USAGE ON SCHEMA private TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.get_teams_for_authenticated_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.get_teams_for_authenticated_user() TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.get_invites_for_authenticated_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.get_invites_for_authenticated_user() TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.resolve_search_config(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.resolve_search_config(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.build_prefix_tsquery(regconfig, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.build_prefix_tsquery(regconfig, text) TO authenticated, service_role;

-- ============================================================================
-- 2. Auth Signup Trigger (`auth.users` -> `public.users`)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
AS $$
BEGIN
  INSERT INTO public.users (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'name'
    ),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(EXCLUDED.email, public.users.email),
    full_name = COALESCE(public.users.full_name, EXCLUDED.full_name),
    avatar_url = COALESCE(public.users.avatar_url, EXCLUDED.avatar_url);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- 3. Column Defaults, Corrupted Default Backfill & Generated Column Fixes
-- ============================================================================

ALTER TABLE public.teams
  ALTER COLUMN inbox_id SET DEFAULT public.generate_inbox(10);

ALTER TABLE public.user_invites
  ALTER COLUMN code SET DEFAULT public.nanoid(24);

UPDATE public.teams
SET inbox_id = public.generate_inbox(10)
WHERE inbox_id = 'generate_inbox(10)';

-- `documents.fts` evaluates to NULL before `title` and `body` are populated
-- (e.g. immediately upon Vault storage upload via `insert_into_documents`).
ALTER TABLE public.documents
  ALTER COLUMN fts DROP NOT NULL;

-- Widen `exchange_rates.rate` from `numeric(10, 2)` to `numeric(20, 8)` so
-- cross-currency rates (e.g. USD->EUR, JPY->USD, VND->KWD) keep 8 decimals
-- instead of rounding small rates to 0.00. Idempotent when already numeric(20, 8).
ALTER TABLE public.exchange_rates
  ALTER COLUMN rate TYPE numeric(20, 8);

-- ============================================================================
-- 4. Bank Account RPCs (`packages/db/src/queries/bank-accounts.ts`)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_team_bank_accounts_balances(p_team_id uuid)
  RETURNS TABLE (
    id uuid,
    currency text,
    balance double precision,
    name text,
    logo_url text
  )
  LANGUAGE sql
  STABLE
  SET search_path = public
AS $$
  SELECT
    ba.id,
    ba.currency,
    COALESCE(ba.balance, 0)::double precision AS balance,
    ba.name,
    bc.logo_url
  FROM public.bank_accounts ba
  LEFT JOIN public.bank_connections bc ON bc.id = ba.bank_connection_id
  WHERE ba.team_id = p_team_id
    AND ba.enabled = true;
$$;

CREATE OR REPLACE FUNCTION public.get_bank_account_currencies(p_team_id uuid)
  RETURNS TABLE (currency text)
  LANGUAGE sql
  STABLE
  SET search_path = public
AS $$
  SELECT DISTINCT ba.currency
  FROM public.bank_accounts ba
  WHERE ba.team_id = p_team_id
    AND ba.enabled = true
    AND ba.currency IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_team_bank_accounts_balances(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_team_bank_accounts_balances(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_bank_account_currencies(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_bank_account_currencies(uuid) TO authenticated, service_role;

-- ============================================================================
-- 5. Global Search & Semantic Search RPCs (`packages/db/src/queries/search.ts`)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.global_search(
  p_search_term text,
  p_team_id uuid,
  p_search_lang text DEFAULT 'english',
  p_limit integer DEFAULT 30,
  p_items_per_table_limit integer DEFAULT 5,
  p_relevance_threshold double precision DEFAULT 0.01
)
  RETURNS TABLE (
    id uuid,
    type text,
    relevance double precision,
    created_at text,
    data jsonb
  )
  LANGUAGE plpgsql
  STABLE
  SET search_path = public
AS $$
DECLARE
  v_term      text := NULLIF(btrim(COALESCE(p_search_term, '')), '');
  v_lang      regconfig := private.resolve_search_config(p_search_lang);
  v_tsq       tsquery;
  v_limit     integer := GREATEST(COALESCE(p_limit, 30), 1);
  v_per_table integer := GREATEST(COALESCE(p_items_per_table_limit, 5), 1);
  v_threshold double precision := COALESCE(p_relevance_threshold, 0.01);
BEGIN
  IF p_team_id IS NULL THEN
    RETURN;
  END IF;

  IF v_term IS NOT NULL THEN
    v_tsq := private.build_prefix_tsquery(v_lang, v_term);
  END IF;

  RETURN QUERY
  WITH
  vault_results AS (
    SELECT *
    FROM (
      SELECT
        d.id AS res_id,
        'vault'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND d.fts_english IS NOT NULL AND d.fts_english @@ v_tsq THEN ts_rank(d.fts_english, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN v_tsq IS NOT NULL AND d.fts_simple IS NOT NULL AND d.fts_simple @@ v_tsq THEN ts_rank(d.fts_simple, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN v_tsq IS NOT NULL AND d.fts IS NOT NULL AND d.fts @@ v_tsq THEN ts_rank(d.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN d.title ILIKE '%' || v_term || '%' OR d.name ILIKE '%' || v_term || '%' OR d.summary ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(d.title, d.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(d.title, d.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        COALESCE(d.created_at, now()) AS sort_at,
        jsonb_build_object(
          'title', d.title,
          'name', d.name,
          'path_tokens', d.path_tokens,
          'metadata', d.metadata,
          'summary', d.summary,
          'tag', d.tag,
          'date', d.date
        ) AS res_data
      FROM public.documents d
      WHERE d.team_id = p_team_id
        AND (d.name IS NULL OR d.name NOT LIKE '%.folderPlaceholder')
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance >= v_threshold
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  customer_results AS (
    SELECT *
    FROM (
      SELECT
        c.id AS res_id,
        'customer'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND c.fts IS NOT NULL AND c.fts @@ v_tsq THEN ts_rank(c.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN c.name ILIKE '%' || v_term || '%' OR c.email ILIKE '%' || v_term || '%' OR c.contact ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(c.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(c.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        c.created_at AS sort_at,
        jsonb_build_object(
          'name', c.name,
          'email', c.email,
          'website', c.website,
          'contact', c.contact
        ) AS res_data
      FROM public.customers c
      WHERE c.team_id = p_team_id
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance >= v_threshold
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  invoice_results AS (
    SELECT *
    FROM (
      SELECT
        i.id AS res_id,
        'invoice'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND i.fts IS NOT NULL AND i.fts @@ v_tsq THEN ts_rank(i.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN i.invoice_number ILIKE '%' || v_term || '%' OR i.customer_name ILIKE '%' || v_term || '%' OR i.note ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(i.invoice_number, i.customer_name, ''), v_term) >= 0.3 THEN similarity(COALESCE(i.invoice_number, i.customer_name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        i.created_at AS sort_at,
        jsonb_build_object(
          'invoice_number', i.invoice_number,
          'status', i.status,
          'amount', i.amount,
          'currency', i.currency,
          'customer_name', i.customer_name,
          'due_date', i.due_date,
          'template', i.template
        ) AS res_data
      FROM public.invoices i
      WHERE i.team_id = p_team_id
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance >= v_threshold
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  inbox_results AS (
    SELECT *
    FROM (
      SELECT
        ib.id AS res_id,
        'inbox'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND ib.fts IS NOT NULL AND ib.fts @@ v_tsq THEN ts_rank(ib.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN ib.display_name ILIKE '%' || v_term || '%' OR ib.file_name ILIKE '%' || v_term || '%' OR ib.description ILIKE '%' || v_term || '%' OR ib.sender_email ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(ib.display_name, ib.file_name, ''), v_term) >= 0.3 THEN similarity(COALESCE(ib.display_name, ib.file_name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        ib.created_at AS sort_at,
        jsonb_build_object(
          'display_name', ib.display_name,
          'file_name', ib.file_name,
          'file_path', ib.file_path,
          'amount', ib.amount,
          'currency', ib.currency,
          'date', ib.date,
          'status', ib.status
        ) AS res_data
      FROM public.inbox ib
      WHERE ib.team_id = p_team_id
        AND ib.status IS DISTINCT FROM 'deleted'::public.inbox_status
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance >= v_threshold
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  project_results AS (
    SELECT *
    FROM (
      SELECT
        tp.id AS res_id,
        'tracker_project'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND tp.fts IS NOT NULL AND tp.fts @@ v_tsq THEN ts_rank(tp.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN tp.name ILIKE '%' || v_term || '%' OR tp.description ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(tp.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(tp.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        tp.created_at AS sort_at,
        jsonb_build_object(
          'name', tp.name,
          'description', tp.description,
          'status', tp.status,
          'currency', tp.currency,
          'rate', tp.rate
        ) AS res_data
      FROM public.tracker_projects tp
      WHERE tp.team_id = p_team_id
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance >= v_threshold
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  transaction_results AS (
    SELECT *
    FROM (
      SELECT
        t.id AS res_id,
        'transaction'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND t.fts_vector IS NOT NULL AND t.fts_vector @@ v_tsq THEN ts_rank(t.fts_vector, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN t.name ILIKE '%' || v_term || '%' OR t.description ILIKE '%' || v_term || '%' OR t.merchant_name ILIKE '%' || v_term || '%' OR t.counterparty_name ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(t.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(t.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        t.created_at AS sort_at,
        jsonb_build_object(
          'name', t.name,
          'amount', t.amount,
          'currency', t.currency,
          'date', t.date,
          'status', t.status,
          'description', t.description,
          'merchant_name', t.merchant_name,
          'url', '/transactions?transactionId=' || t.id::text
        ) AS res_data
      FROM public.transactions t
      WHERE t.team_id = p_team_id
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance >= v_threshold
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  combined AS (
    SELECT * FROM vault_results
    UNION ALL
    SELECT * FROM customer_results
    UNION ALL
    SELECT * FROM invoice_results
    UNION ALL
    SELECT * FROM inbox_results
    UNION ALL
    SELECT * FROM project_results
    UNION ALL
    SELECT * FROM transaction_results
  )
  SELECT
    c.res_id AS id,
    c.res_type AS type,
    c.res_relevance AS relevance,
    to_char(c.sort_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
    c.res_data AS data
  FROM combined c
  ORDER BY c.res_relevance DESC, c.sort_at DESC
  LIMIT v_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.global_semantic_search(
  team_id uuid,
  search_term text DEFAULT NULL,
  start_date text DEFAULT NULL,
  end_date text DEFAULT NULL,
  types text[] DEFAULT NULL,
  amount numeric DEFAULT NULL,
  amount_min numeric DEFAULT NULL,
  amount_max numeric DEFAULT NULL,
  status text DEFAULT NULL,
  currency text DEFAULT NULL,
  language text DEFAULT 'english',
  due_date_start text DEFAULT NULL,
  due_date_end text DEFAULT NULL,
  max_results integer DEFAULT 20,
  items_per_table_limit integer DEFAULT 5
)
  RETURNS TABLE (
    id uuid,
    type text,
    relevance double precision,
    created_at text,
    data jsonb
  )
  LANGUAGE plpgsql
  STABLE
  SET search_path = public
AS $$
DECLARE
  v_team_id        uuid := global_semantic_search.team_id;
  v_term           text := NULLIF(btrim(COALESCE(global_semantic_search.search_term, '')), '');
  v_types          text[] := global_semantic_search.types;
  v_all_types      boolean := (v_types IS NULL OR COALESCE(array_length(v_types, 1), 0) = 0);
  v_amount         numeric := global_semantic_search.amount;
  v_amount_min     numeric := global_semantic_search.amount_min;
  v_amount_max     numeric := global_semantic_search.amount_max;
  v_status         text := NULLIF(lower(btrim(COALESCE(global_semantic_search.status, ''))), '');
  v_currency       text := NULLIF(upper(btrim(COALESCE(global_semantic_search.currency, ''))), '');
  v_lang           regconfig := private.resolve_search_config(global_semantic_search.language);
  v_tsq            tsquery;
  v_start_date     date;
  v_end_date       date;
  v_due_start      date;
  v_due_end        date;
  v_max_results    integer := GREATEST(COALESCE(global_semantic_search.max_results, 20), 1);
  v_per_table      integer := GREATEST(COALESCE(global_semantic_search.items_per_table_limit, 5), 1);
BEGIN
  IF v_team_id IS NULL THEN
    RETURN;
  END IF;

  IF v_term IS NOT NULL THEN
    v_tsq := private.build_prefix_tsquery(v_lang, v_term);
  END IF;

  BEGIN
    IF NULLIF(btrim(COALESCE(global_semantic_search.start_date, '')), '') IS NOT NULL THEN
      v_start_date := (global_semantic_search.start_date)::date;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_start_date := NULL;
  END;

  BEGIN
    IF NULLIF(btrim(COALESCE(global_semantic_search.end_date, '')), '') IS NOT NULL THEN
      v_end_date := (global_semantic_search.end_date)::date;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_end_date := NULL;
  END;

  BEGIN
    IF NULLIF(btrim(COALESCE(global_semantic_search.due_date_start, '')), '') IS NOT NULL THEN
      v_due_start := (global_semantic_search.due_date_start)::date;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_due_start := NULL;
  END;

  BEGIN
    IF NULLIF(btrim(COALESCE(global_semantic_search.due_date_end, '')), '') IS NOT NULL THEN
      v_due_end := (global_semantic_search.due_date_end)::date;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_due_end := NULL;
  END;

  RETURN QUERY
  WITH
  vault_results AS (
    SELECT *
    FROM (
      SELECT
        d.id AS res_id,
        'vault'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND d.fts_english IS NOT NULL AND d.fts_english @@ v_tsq THEN ts_rank(d.fts_english, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN v_tsq IS NOT NULL AND d.fts_simple IS NOT NULL AND d.fts_simple @@ v_tsq THEN ts_rank(d.fts_simple, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN v_tsq IS NOT NULL AND d.fts IS NOT NULL AND d.fts @@ v_tsq THEN ts_rank(d.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN d.title ILIKE '%' || v_term || '%' OR d.name ILIKE '%' || v_term || '%' OR d.summary ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(d.title, d.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(d.title, d.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        COALESCE(d.created_at, now()) AS sort_at,
        jsonb_build_object(
          'title', d.title,
          'name', d.name,
          'path_tokens', d.path_tokens,
          'metadata', d.metadata,
          'summary', d.summary,
          'tag', d.tag,
          'date', d.date
        ) AS res_data
      FROM public.documents d
      WHERE (v_all_types OR 'documents' = ANY(v_types) OR 'vault' = ANY(v_types))
        AND d.team_id = v_team_id
        AND (d.name IS NULL OR d.name NOT LIKE '%.folderPlaceholder')
        AND (v_start_date IS NULL OR COALESCE(d.date, d.created_at::date) >= v_start_date)
        AND (v_end_date IS NULL OR COALESCE(d.date, d.created_at::date) <= v_end_date)
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance > 0
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  customer_results AS (
    SELECT *
    FROM (
      SELECT
        c.id AS res_id,
        'customer'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND c.fts IS NOT NULL AND c.fts @@ v_tsq THEN ts_rank(c.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN c.name ILIKE '%' || v_term || '%' OR c.email ILIKE '%' || v_term || '%' OR c.contact ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(c.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(c.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        c.created_at AS sort_at,
        jsonb_build_object(
          'name', c.name,
          'email', c.email,
          'website', c.website,
          'contact', c.contact
        ) AS res_data
      FROM public.customers c
      WHERE (v_all_types OR 'customers' = ANY(v_types) OR 'customer' = ANY(v_types))
        AND c.team_id = v_team_id
        AND (v_start_date IS NULL OR c.created_at::date >= v_start_date)
        AND (v_end_date IS NULL OR c.created_at::date <= v_end_date)
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance > 0
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  invoice_results AS (
    SELECT *
    FROM (
      SELECT
        i.id AS res_id,
        'invoice'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND i.fts IS NOT NULL AND i.fts @@ v_tsq THEN ts_rank(i.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN i.invoice_number ILIKE '%' || v_term || '%' OR i.customer_name ILIKE '%' || v_term || '%' OR i.note ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(i.invoice_number, i.customer_name, ''), v_term) >= 0.3 THEN similarity(COALESCE(i.invoice_number, i.customer_name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        i.created_at AS sort_at,
        jsonb_build_object(
          'invoice_number', i.invoice_number,
          'status', i.status,
          'amount', i.amount,
          'currency', i.currency,
          'customer_name', i.customer_name,
          'due_date', i.due_date,
          'template', i.template
        ) AS res_data
      FROM public.invoices i
      WHERE (v_all_types OR 'invoices' = ANY(v_types) OR 'invoice' = ANY(v_types))
        AND i.team_id = v_team_id
        AND (v_start_date IS NULL OR COALESCE(i.issue_date::date, i.created_at::date) >= v_start_date)
        AND (v_end_date IS NULL OR COALESCE(i.issue_date::date, i.created_at::date) <= v_end_date)
        AND (v_due_start IS NULL OR i.due_date::date >= v_due_start)
        AND (v_due_end IS NULL OR i.due_date::date <= v_due_end)
        AND (v_amount IS NULL OR i.amount = v_amount)
        AND (v_amount_min IS NULL OR i.amount >= v_amount_min)
        AND (v_amount_max IS NULL OR i.amount <= v_amount_max)
        AND (v_status IS NULL OR lower(i.status::text) = v_status)
        AND (v_currency IS NULL OR upper(COALESCE(i.currency, '')) = v_currency)
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance > 0
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  inbox_results AS (
    SELECT *
    FROM (
      SELECT
        ib.id AS res_id,
        'inbox'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND ib.fts IS NOT NULL AND ib.fts @@ v_tsq THEN ts_rank(ib.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN ib.display_name ILIKE '%' || v_term || '%' OR ib.file_name ILIKE '%' || v_term || '%' OR ib.description ILIKE '%' || v_term || '%' OR ib.sender_email ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(ib.display_name, ib.file_name, ''), v_term) >= 0.3 THEN similarity(COALESCE(ib.display_name, ib.file_name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        ib.created_at AS sort_at,
        jsonb_build_object(
          'display_name', ib.display_name,
          'file_name', ib.file_name,
          'file_path', ib.file_path,
          'amount', ib.amount,
          'currency', ib.currency,
          'date', ib.date,
          'status', ib.status
        ) AS res_data
      FROM public.inbox ib
      WHERE (v_all_types OR 'inbox' = ANY(v_types))
        AND ib.team_id = v_team_id
        AND ib.status IS DISTINCT FROM 'deleted'::public.inbox_status
        AND (v_start_date IS NULL OR COALESCE(ib.date, ib.created_at::date) >= v_start_date)
        AND (v_end_date IS NULL OR COALESCE(ib.date, ib.created_at::date) <= v_end_date)
        AND (v_amount IS NULL OR ib.amount = v_amount OR abs(ib.amount) = abs(v_amount))
        AND (v_amount_min IS NULL OR abs(ib.amount) >= v_amount_min)
        AND (v_amount_max IS NULL OR abs(ib.amount) <= v_amount_max)
        AND (v_currency IS NULL OR upper(COALESCE(ib.currency, '')) = v_currency)
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance > 0
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  project_results AS (
    SELECT *
    FROM (
      SELECT
        tp.id AS res_id,
        'tracker_project'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND tp.fts IS NOT NULL AND tp.fts @@ v_tsq THEN ts_rank(tp.fts, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN tp.name ILIKE '%' || v_term || '%' OR tp.description ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(tp.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(tp.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        tp.created_at AS sort_at,
        jsonb_build_object(
          'name', tp.name,
          'description', tp.description,
          'status', tp.status,
          'currency', tp.currency,
          'rate', tp.rate
        ) AS res_data
      FROM public.tracker_projects tp
      WHERE (v_all_types OR 'tracker_projects' = ANY(v_types) OR 'tracker_project' = ANY(v_types))
        AND tp.team_id = v_team_id
        AND (v_start_date IS NULL OR tp.created_at::date >= v_start_date)
        AND (v_end_date IS NULL OR tp.created_at::date <= v_end_date)
        AND (v_status IS NULL OR lower(tp.status::text) = v_status)
        AND (v_currency IS NULL OR upper(COALESCE(tp.currency, '')) = v_currency)
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance > 0
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  transaction_results AS (
    SELECT *
    FROM (
      SELECT
        t.id AS res_id,
        'transaction'::text AS res_type,
        CASE
          WHEN v_term IS NULL THEN 1.0::double precision
          ELSE GREATEST(
            CASE WHEN v_tsq IS NOT NULL AND t.fts_vector IS NOT NULL AND t.fts_vector @@ v_tsq THEN ts_rank(t.fts_vector, v_tsq)::double precision ELSE 0.0::double precision END,
            CASE WHEN t.name ILIKE '%' || v_term || '%' OR t.description ILIKE '%' || v_term || '%' OR t.merchant_name ILIKE '%' || v_term || '%' OR t.counterparty_name ILIKE '%' || v_term || '%' THEN 0.5::double precision ELSE 0.0::double precision END,
            CASE WHEN similarity(COALESCE(t.name, ''), v_term) >= 0.3 THEN similarity(COALESCE(t.name, ''), v_term)::double precision ELSE 0.0::double precision END
          )
        END AS res_relevance,
        t.created_at AS sort_at,
        jsonb_build_object(
          'name', t.name,
          'amount', t.amount,
          'currency', t.currency,
          'date', t.date,
          'status', t.status,
          'description', t.description,
          'merchant_name', t.merchant_name,
          'url', '/transactions?transactionId=' || t.id::text
        ) AS res_data
      FROM public.transactions t
      WHERE (v_all_types OR 'transactions' = ANY(v_types) OR 'transaction' = ANY(v_types))
        AND t.team_id = v_team_id
        AND (v_start_date IS NULL OR t.date >= v_start_date)
        AND (v_end_date IS NULL OR t.date <= v_end_date)
        AND (v_amount IS NULL OR t.amount = v_amount OR abs(t.amount) = abs(v_amount))
        AND (v_amount_min IS NULL OR abs(t.amount) >= v_amount_min)
        AND (v_amount_max IS NULL OR abs(t.amount) <= v_amount_max)
        AND (v_currency IS NULL OR upper(COALESCE(t.currency, '')) = v_currency)
    ) sub
    WHERE v_term IS NULL OR sub.res_relevance > 0
    ORDER BY sub.res_relevance DESC, sub.sort_at DESC
    LIMIT v_per_table
  ),
  combined AS (
    SELECT * FROM vault_results
    UNION ALL
    SELECT * FROM customer_results
    UNION ALL
    SELECT * FROM invoice_results
    UNION ALL
    SELECT * FROM inbox_results
    UNION ALL
    SELECT * FROM project_results
    UNION ALL
    SELECT * FROM transaction_results
  )
  SELECT
    c.res_id AS id,
    c.res_type AS type,
    c.res_relevance AS relevance,
    to_char(c.sort_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
    c.res_data AS data
  FROM combined c
  ORDER BY c.res_relevance DESC, c.sort_at DESC
  LIMIT v_max_results;
END;
$$;

REVOKE ALL ON FUNCTION public.global_search(text, uuid, text, integer, integer, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_search(text, uuid, text, integer, integer, double precision) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.global_semantic_search(uuid, text, text, text, text[], numeric, numeric, numeric, text, text, text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_semantic_search(uuid, text, text, text, text[], numeric, numeric, numeric, text, text, text, text, text, integer, integer) TO authenticated, service_role;

-- ============================================================================
-- 6. Tracker Project Computed RPCs (`packages/db/src/queries/tracker-projects.ts`)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.total_duration(public.tracker_projects)
  RETURNS integer
  LANGUAGE sql
  STABLE
  SET search_path = public
AS $$
  SELECT COALESCE(SUM(te.duration), 0)::integer
  FROM public.tracker_entries te
  WHERE te.project_id = $1.id;
$$;

CREATE OR REPLACE FUNCTION public.get_project_total_amount(public.tracker_projects)
  RETURNS numeric
  LANGUAGE sql
  STABLE
  SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT
        CASE
          WHEN $1.rate IS NOT NULL THEN
            ROUND(SUM(te.duration) * $1.rate / 3600, 2)
          ELSE
            0
        END
      FROM public.tracker_entries te
      WHERE te.project_id = $1.id
    ),
    0
  );
$$;

CREATE OR REPLACE FUNCTION public.get_assigned_users_for_project(public.tracker_projects)
  RETURNS json
  LANGUAGE sql
  STABLE
  SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT json_agg(
        json_build_object(
          'user_id', u.id,
          'full_name', u.full_name,
          'avatar_url', u.avatar_url
        )
      )
      FROM (
        SELECT DISTINCT u.id, u.full_name, u.avatar_url
        FROM public.users u
        JOIN public.tracker_entries te ON u.id = te.assigned_id
        WHERE te.project_id = $1.id
      ) u
    ),
    '[]'::json
  );
$$;

REVOKE ALL ON FUNCTION public.total_duration(public.tracker_projects) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.total_duration(public.tracker_projects) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_project_total_amount(public.tracker_projects) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_project_total_amount(public.tracker_projects) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_assigned_users_for_project(public.tracker_projects) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_assigned_users_for_project(public.tracker_projects) TO authenticated, service_role;

-- ============================================================================
-- 7. Related Documents Similarity RPC (`packages/db/src/queries/documents.ts`)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.match_similar_documents_by_title(
  source_document_id uuid,
  p_team_id uuid,
  match_threshold double precision DEFAULT 0.3,
  match_count integer DEFAULT 5
)
  RETURNS TABLE (
    id uuid,
    name text,
    metadata jsonb,
    path_tokens text[],
    tag text,
    title text,
    summary text,
    title_similarity double precision
  )
  LANGUAGE sql
  STABLE
  SET search_path = public
AS $$
  WITH source_doc AS (
    SELECT d.title
    FROM public.documents d
    WHERE d.id = source_document_id
      AND d.team_id = p_team_id
    LIMIT 1
  )
  SELECT
    d.id,
    d.name,
    d.metadata,
    d.path_tokens,
    d.tag,
    d.title,
    d.summary,
    similarity(d.title, sd.title)::double precision AS title_similarity
  FROM public.documents d
  CROSS JOIN source_doc sd
  WHERE d.team_id = p_team_id
    AND d.id <> source_document_id
    AND sd.title IS NOT NULL
    AND d.title IS NOT NULL
    AND (d.name IS NULL OR d.name NOT LIKE '%.folderPlaceholder')
    AND similarity(d.title, sd.title) >= match_threshold
  ORDER BY title_similarity DESC, d.created_at DESC
  LIMIT GREATEST(COALESCE(match_count, 5), 0);
$$;

REVOKE ALL ON FUNCTION public.match_similar_documents_by_title(uuid, uuid, double precision, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_similar_documents_by_title(uuid, uuid, double precision, integer) TO authenticated, service_role;

-- ============================================================================
-- 8. Triggers: Categories, Vault Storage Sync, Document FTS & Base Currency
-- ============================================================================

-- 8a. Transaction category slugification (`generate_category_slug`)
CREATE OR REPLACE FUNCTION public.slugify(value text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  STRICT
  SET search_path = public
AS $$
  WITH unaccented AS (
    SELECT public.unaccent(value) AS value
  ),
  lowercase AS (
    SELECT lower(value) AS value
    FROM unaccented
  ),
  removed_quotes AS (
    SELECT regexp_replace(value, '[''"]+', '', 'gi') AS value
    FROM lowercase
  ),
  hyphenated AS (
    SELECT regexp_replace(value, '[^a-z0-9_-]+', '-', 'gi') AS value
    FROM removed_quotes
  ),
  trimmed AS (
    SELECT regexp_replace(regexp_replace(value, '-+$', ''), '^-', '') AS value
    FROM hyphenated
  )
  SELECT value FROM trimmed;
$$;

CREATE OR REPLACE FUNCTION public.generate_slug_from_name()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
BEGIN
  IF NEW.system IS TRUE THEN
    RETURN NEW;
  END IF;

  IF NEW.slug IS NULL OR btrim(NEW.slug) = '' THEN
    NEW.slug := COALESCE(NULLIF(public.slugify(NEW.name), ''), lower(public.nanoid(8)));
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS generate_category_slug ON public.transaction_categories;
CREATE TRIGGER generate_category_slug
  BEFORE INSERT ON public.transaction_categories
  FOR EACH ROW
  EXECUTE FUNCTION public.generate_slug_from_name();

-- 8b. Clear `transactions.category_slug` before deleting a category
CREATE OR REPLACE FUNCTION public.update_transactions_on_category_delete()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
AS $$
BEGIN
  UPDATE public.transactions
  SET category_slug = NULL
  WHERE category_slug = OLD.slug
    AND team_id = OLD.team_id;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trigger_update_transactions_category ON public.transaction_categories;
CREATE TRIGGER trigger_update_transactions_category
  BEFORE DELETE ON public.transaction_categories
  FOR EACH ROW
  EXECUTE FUNCTION public.update_transactions_on_category_delete();

-- 8c. Vault storage sync triggers (`storage.objects` <-> `public.documents`)
CREATE OR REPLACE FUNCTION public.insert_into_documents()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
AS $$
DECLARE
  v_tokens        text[];
  v_len           integer;
  v_team_id       uuid;
  v_parent_id     text;
  v_owner_id      uuid := NULL;
  v_modified_name text;
BEGIN
  IF NEW.bucket_id <> 'vault' THEN
    RETURN NEW;
  END IF;

  v_tokens := COALESCE(NEW.path_tokens, string_to_array(NEW.name, '/'));
  v_len := COALESCE(array_length(v_tokens, 1), 0);

  IF v_len < 1 THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_team_id := v_tokens[1]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN NEW;
  END;

  IF NOT EXISTS (SELECT 1 FROM public.teams WHERE id = v_team_id) THEN
    RETURN NEW;
  END IF;

  IF v_len > 1 THEN
    IF v_tokens[v_len] = '.emptyFolderPlaceholder' THEN
      v_parent_id := CASE WHEN v_len > 2 THEN v_tokens[v_len - 2] ELSE NULL END;
    ELSE
      v_parent_id := v_tokens[v_len - 1];
    END IF;
  ELSE
    v_parent_id := NULL;
  END IF;

  IF NEW.owner_id IS NOT NULL AND btrim(NEW.owner_id) <> '' THEN
    BEGIN
      v_owner_id := NEW.owner_id::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_owner_id) THEN
        v_owner_id := NULL;
      END IF;
    EXCEPTION WHEN invalid_text_representation THEN
      v_owner_id := NULL;
    END;
  END IF;

  IF NEW.name NOT LIKE '%.emptyFolderPlaceholder' THEN
    INSERT INTO public.documents (
      id,
      name,
      created_at,
      metadata,
      path_tokens,
      team_id,
      parent_id,
      object_id,
      owner_id
    )
    VALUES (
      NEW.id,
      NEW.name,
      NEW.created_at,
      NEW.metadata,
      v_tokens,
      v_team_id,
      v_parent_id,
      NEW.id,
      v_owner_id
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      metadata = EXCLUDED.metadata,
      path_tokens = EXCLUDED.path_tokens,
      parent_id = EXCLUDED.parent_id,
      object_id = EXCLUDED.object_id,
      owner_id = COALESCE(EXCLUDED.owner_id, public.documents.owner_id);
  END IF;

  IF v_len > 2 AND v_parent_id IS NOT NULL AND v_parent_id NOT IN ('inbox', 'transactions', 'exports', 'imports') THEN
    v_modified_name := regexp_replace(NEW.name, '([^/]+)$', '.folderPlaceholder');

    IF NOT EXISTS (
      SELECT 1
      FROM public.documents
      WHERE name = v_modified_name
        AND team_id = v_team_id
    ) THEN
      INSERT INTO public.documents (
        name,
        team_id,
        path_tokens,
        parent_id,
        object_id
      )
      VALUES (
        v_modified_name,
        v_team_id,
        string_to_array(v_modified_name, '/'),
        v_parent_id,
        NEW.id
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_from_documents()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
AS $$
BEGIN
  DELETE FROM public.documents
  WHERE object_id = OLD.id;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS insert_into_documents_trigger ON storage.objects;
CREATE TRIGGER insert_into_documents_trigger
  AFTER INSERT ON storage.objects
  FOR EACH ROW
  WHEN (NEW.bucket_id = 'vault')
  EXECUTE FUNCTION public.insert_into_documents();

DROP TRIGGER IF EXISTS delete_from_documents_trigger ON storage.objects;
CREATE TRIGGER delete_from_documents_trigger
  AFTER DELETE ON storage.objects
  FOR EACH ROW
  WHEN (OLD.bucket_id = 'vault')
  EXECUTE FUNCTION public.delete_from_documents();

-- 8d. Keep `documents.fts_english`, `fts_simple`, `fts_language` populated
CREATE OR REPLACE FUNCTION public.update_documents_fts()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
DECLARE
  v_text text;
  v_cfg  regconfig;
BEGIN
  v_text := concat_ws(' ', NEW.title, NEW.summary, NEW.body, NEW.content, NEW.name);
  v_cfg := private.resolve_search_config(NEW.language);

  NEW.fts_english := to_tsvector('english', v_text);
  NEW.fts_simple := to_tsvector('simple', v_text);
  NEW.fts_language := to_tsvector(v_cfg, v_text);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_update_documents_fts ON public.documents;
CREATE TRIGGER trigger_update_documents_fts
  BEFORE INSERT OR UPDATE OF title, summary, body, content, name, language ON public.documents
  FOR EACH ROW
  EXECUTE FUNCTION public.update_documents_fts();

-- 8e. Base-currency conversion triggers (`bank_accounts`, `inbox`, `transactions`)
CREATE OR REPLACE FUNCTION public.calculate_bank_account_base_balance()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
DECLARE
  team_base_currency text;
  exchange_rate numeric;
BEGIN
  IF NEW.balance IS NULL OR NEW.currency IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT base_currency INTO team_base_currency
    FROM public.teams
    WHERE id = NEW.team_id;

    IF NEW.currency = team_base_currency OR team_base_currency IS NULL THEN
      NEW.base_balance := NEW.balance;
      NEW.base_currency := NEW.currency;
    ELSE
      SELECT rate INTO exchange_rate
      FROM public.exchange_rates
      WHERE base = NEW.currency
        AND target = team_base_currency
        AND rate > 0
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 1;

      IF exchange_rate IS NULL OR exchange_rate <= 0 THEN
        NEW.base_balance := NEW.balance;
        NEW.base_currency := NEW.currency;
      ELSE
        NEW.base_balance := round(NEW.balance * exchange_rate, 2);
        NEW.base_currency := team_base_currency;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE LOG 'Error in calculate_bank_account_base_balance: %', sqlerrm;
    NEW.base_balance := NEW.balance;
    NEW.base_currency := NEW.currency;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_calculate_bank_account_base_balance_before_insert ON public.bank_accounts;
CREATE TRIGGER trigger_calculate_bank_account_base_balance_before_insert
  BEFORE INSERT ON public.bank_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.calculate_bank_account_base_balance();

DROP TRIGGER IF EXISTS trigger_calculate_bank_account_base_balance_before_update ON public.bank_accounts;
CREATE TRIGGER trigger_calculate_bank_account_base_balance_before_update
  BEFORE UPDATE OF balance, currency ON public.bank_accounts
  FOR EACH ROW
  WHEN (OLD.balance IS DISTINCT FROM NEW.balance OR OLD.currency IS DISTINCT FROM NEW.currency)
  EXECUTE FUNCTION public.calculate_bank_account_base_balance();

CREATE OR REPLACE FUNCTION public.calculate_inbox_base_amount()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
DECLARE
  team_base_currency text;
  exchange_rate numeric;
BEGIN
  IF NEW.amount IS NULL OR NEW.currency IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT base_currency INTO team_base_currency
    FROM public.teams
    WHERE id = NEW.team_id;

    IF NEW.currency = team_base_currency OR team_base_currency IS NULL THEN
      NEW.base_amount := NEW.amount;
      NEW.base_currency := NEW.currency;
    ELSE
      SELECT rate INTO exchange_rate
      FROM public.exchange_rates
      WHERE base = NEW.currency
        AND target = team_base_currency
        AND rate > 0
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 1;

      IF exchange_rate IS NULL OR exchange_rate <= 0 THEN
        NEW.base_amount := NEW.amount;
        NEW.base_currency := NEW.currency;
      ELSE
        NEW.base_amount := round(NEW.amount * exchange_rate, 2);
        NEW.base_currency := team_base_currency;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE LOG 'Error in calculate_inbox_base_amount: %', sqlerrm;
    NEW.base_amount := NEW.amount;
    NEW.base_currency := NEW.currency;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_calculate_inbox_base_amount_before_insert ON public.inbox;
CREATE TRIGGER trigger_calculate_inbox_base_amount_before_insert
  BEFORE INSERT ON public.inbox
  FOR EACH ROW
  EXECUTE FUNCTION public.calculate_inbox_base_amount();

DROP TRIGGER IF EXISTS trigger_calculate_inbox_base_amount_before_update ON public.inbox;
CREATE TRIGGER trigger_calculate_inbox_base_amount_before_update
  BEFORE UPDATE OF amount, currency ON public.inbox
  FOR EACH ROW
  WHEN (OLD.amount IS DISTINCT FROM NEW.amount OR OLD.currency IS DISTINCT FROM NEW.currency)
  EXECUTE FUNCTION public.calculate_inbox_base_amount();

CREATE OR REPLACE FUNCTION public.calculate_transaction_base_amount()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
DECLARE
  team_base_currency text;
  exchange_rate numeric;
BEGIN
  IF NEW.amount IS NULL OR NEW.currency IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT base_currency INTO team_base_currency
    FROM public.teams
    WHERE id = NEW.team_id;

    IF NEW.currency = team_base_currency OR team_base_currency IS NULL THEN
      NEW.base_amount := NEW.amount;
      NEW.base_currency := NEW.currency;
    ELSE
      SELECT rate INTO exchange_rate
      FROM public.exchange_rates
      WHERE base = NEW.currency
        AND target = team_base_currency
        AND rate > 0
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 1;

      IF exchange_rate IS NULL OR exchange_rate <= 0 THEN
        NEW.base_amount := NEW.amount;
        NEW.base_currency := NEW.currency;
      ELSE
        NEW.base_amount := round(NEW.amount * exchange_rate, 2);
        NEW.base_currency := team_base_currency;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE LOG 'Error in calculate_transaction_base_amount: %', sqlerrm;
    NEW.base_amount := NEW.amount;
    NEW.base_currency := NEW.currency;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_calculate_transaction_base_amount_before_insert ON public.transactions;
CREATE TRIGGER trigger_calculate_transaction_base_amount_before_insert
  BEFORE INSERT ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.calculate_transaction_base_amount();

DROP TRIGGER IF EXISTS trigger_calculate_transaction_base_amount_before_update ON public.transactions;
CREATE TRIGGER trigger_calculate_transaction_base_amount_before_update
  BEFORE UPDATE OF amount, currency ON public.transactions
  FOR EACH ROW
  WHEN (OLD.amount IS DISTINCT FROM NEW.amount OR OLD.currency IS DISTINCT FROM NEW.currency)
  EXECUTE FUNCTION public.calculate_transaction_base_amount();

-- ============================================================================
-- 9. Missing Indexes from `packages/db/migrations/`
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS customers_portal_id_idx
  ON public.customers (portal_id)
  WHERE portal_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_name_trgm
  ON public.transactions USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS invoices_payment_intent_id_idx
  ON public.invoices (payment_intent_id);

CREATE INDEX IF NOT EXISTS teams_stripe_account_id_idx
  ON public.teams (stripe_account_id)
  WHERE stripe_account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS invoice_recurring_upcoming_notification_idx
  ON public.invoice_recurring (next_scheduled_at, upcoming_notification_sent_at)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS insights_status_idx
  ON public.insights (status);

CREATE INDEX IF NOT EXISTS insight_user_status_unread_idx
  ON public.insight_user_status (user_id, insight_id)
  WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS insight_user_status_user_dismissed_idx
  ON public.insight_user_status (user_id, dismissed_at)
  WHERE dismissed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS bank_accounts_iban_idx
  ON public.bank_accounts (iban)
  WHERE iban IS NOT NULL;

-- ============================================================================
-- 10. Fail-Closed Row Level Security across all `public.*` tables
-- ============================================================================
-- `drizzle-kit push` creates RLS policies with NULL `qual` / `with_check`
-- (causing DENY ALL even for authorized team members) and leaves some tables
-- with RLS disabled. Normalize all `public.*` tables to strictly tenant- or
-- user-scoped fail-closed policies (`TO authenticated` only; `anon` denied;
-- server-only/secret tables denied to all PostgREST roles).

DO $$
DECLARE
  v_rec record;
BEGIN
  -- Enable RLS on every table in `public`
  FOR v_rec IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_rec.tablename);
  END LOOP;

  -- Drop any broken NULL-predicate policies left by `drizzle-kit push`
  FOR v_rec IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND qual IS NULL
      AND with_check IS NULL
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_rec.policyname, v_rec.tablename);
  END LOOP;
END;
$$;

-- Standard team-scoped CRUD tables (`team_id IN (SELECT private.get_teams_for_authenticated_user())`)
DO $$
DECLARE
  v_table text;
  v_team_tables text[] := ARRAY[
    'accounting_sync_records',
    'apps',
    'bank_accounts',
    'bank_connections',
    'customer_tags',
    'customers',
    'document_tag_assignments',
    'document_tags',
    'documents',
    'inbox',
    'inbox_accounts',
    'inbox_blocklist',
    'invoice_products',
    'invoice_recurring',
    'invoice_templates',
    'invoices',
    'oauth_applications',
    'platform_identities',
    'platform_link_tokens',
    'provider_notification_batches',
    'reports',
    'short_links',
    'tags',
    'tracker_entries',
    'tracker_project_tags',
    'tracker_projects',
    'tracker_reports',
    'transaction_attachments',
    'transaction_categories',
    'transaction_enrichments',
    'transaction_match_suggestions',
    'transaction_tags',
    'transactions'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_team_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Team members can manage rows" ON public.%I', v_table);
    EXECUTE format(
      'CREATE POLICY "Team members can manage rows" ON public.%I FOR ALL TO authenticated USING (team_id IN (SELECT private.get_teams_for_authenticated_user())) WITH CHECK (team_id IN (SELECT private.get_teams_for_authenticated_user()))',
      v_table
    );
  END LOOP;
END;
$$;

-- `insights`: read-only for authenticated team members (written by server/service_role)
DROP POLICY IF EXISTS "Team members can view their insights" ON public.insights;
CREATE POLICY "Team members can view their insights"
  ON public.insights
  FOR SELECT
  TO authenticated
  USING (team_id IN (SELECT private.get_teams_for_authenticated_user()));

-- `activities`: read-only for authenticated team members scoped to own/shared notifications
DROP POLICY IF EXISTS "Team members can view their activities" ON public.activities;
CREATE POLICY "Team members can view their activities"
  ON public.activities
  FOR SELECT
  TO authenticated
  USING (
    team_id IN (SELECT private.get_teams_for_authenticated_user())
    AND (user_id IS NULL OR user_id = auth.uid())
  );

-- `insight_user_status`: strictly user-scoped
DROP POLICY IF EXISTS "Users can manage their own insight status" ON public.insight_user_status;
CREATE POLICY "Users can manage their own insight status"
  ON public.insight_user_status
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- `notification_settings`: strictly user + team scoped
DROP POLICY IF EXISTS "Users can manage their own notification settings" ON public.notification_settings;
CREATE POLICY "Users can manage their own notification settings"
  ON public.notification_settings
  FOR ALL
  TO authenticated
  USING (
    user_id = auth.uid()
    AND team_id IN (SELECT private.get_teams_for_authenticated_user())
  )
  WITH CHECK (
    user_id = auth.uid()
    AND team_id IN (SELECT private.get_teams_for_authenticated_user())
  );

-- `users`: own profile + teammates
DROP POLICY IF EXISTS "Users can select their own profile." ON public.users;
CREATE POLICY "Users can select their own profile."
  ON public.users
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can select users if they are in the same team" ON public.users;
CREATE POLICY "Users can select users if they are in the same team"
  ON public.users
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.users_on_team uot
      WHERE uot.user_id = public.users.id
        AND uot.team_id IN (SELECT private.get_teams_for_authenticated_user())
    )
  );

DROP POLICY IF EXISTS "Users can insert their own profile." ON public.users;
CREATE POLICY "Users can insert their own profile."
  ON public.users
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile." ON public.users;
CREATE POLICY "Users can update own profile."
  ON public.users
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- `teams`: team members + invited users (team creation handled server-side)
DROP POLICY IF EXISTS "Teams can be selected by a member of the team" ON public.teams;
CREATE POLICY "Teams can be selected by a member of the team"
  ON public.teams
  FOR SELECT
  TO authenticated
  USING (id IN (SELECT private.get_teams_for_authenticated_user()));

DROP POLICY IF EXISTS "Invited users can select team if they are invited." ON public.teams;
CREATE POLICY "Invited users can select team if they are invited."
  ON public.teams
  FOR SELECT
  TO authenticated
  USING (id IN (SELECT private.get_invites_for_authenticated_user()));

DROP POLICY IF EXISTS "Teams can be updated by a member of the team" ON public.teams;
CREATE POLICY "Teams can be updated by a member of the team"
  ON public.teams
  FOR UPDATE
  TO authenticated
  USING (id IN (SELECT private.get_teams_for_authenticated_user()))
  WITH CHECK (id IN (SELECT private.get_teams_for_authenticated_user()));

DROP POLICY IF EXISTS "Teams can be deleted by a member of the team" ON public.teams;
CREATE POLICY "Teams can be deleted by a member of the team"
  ON public.teams
  FOR DELETE
  TO authenticated
  USING (id IN (SELECT private.get_teams_for_authenticated_user()));

-- `users_on_team`: strictly member-scoped (membership inserts handled server-side)
DROP POLICY IF EXISTS "Select for current user teams" ON public.users_on_team;
CREATE POLICY "Select for current user teams"
  ON public.users_on_team
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR team_id IN (SELECT private.get_teams_for_authenticated_user())
  );

DROP POLICY IF EXISTS "Enable updates for users on team" ON public.users_on_team;
CREATE POLICY "Enable updates for users on team"
  ON public.users_on_team
  FOR UPDATE
  TO authenticated
  USING (team_id IN (SELECT private.get_teams_for_authenticated_user()))
  WITH CHECK (team_id IN (SELECT private.get_teams_for_authenticated_user()));

DROP POLICY IF EXISTS "Users on team can be deleted by a member of the team" ON public.users_on_team;
CREATE POLICY "Users on team can be deleted by a member of the team"
  ON public.users_on_team
  FOR DELETE
  TO authenticated
  USING (team_id IN (SELECT private.get_teams_for_authenticated_user()));

-- `user_invites`: team members + invited email
DROP POLICY IF EXISTS "User Invites can be selected by a member of the team" ON public.user_invites;
CREATE POLICY "User Invites can be selected by a member of the team"
  ON public.user_invites
  FOR SELECT
  TO authenticated
  USING (team_id IN (SELECT private.get_teams_for_authenticated_user()));

DROP POLICY IF EXISTS "Enable select for users based on email" ON public.user_invites;
CREATE POLICY "Enable select for users based on email"
  ON public.user_invites
  FOR SELECT
  TO authenticated
  USING (email IS NOT NULL AND email = (auth.jwt() ->> 'email'));

DROP POLICY IF EXISTS "User Invites can be created by a member of the team" ON public.user_invites;
CREATE POLICY "User Invites can be created by a member of the team"
  ON public.user_invites
  FOR INSERT
  TO authenticated
  WITH CHECK (team_id IN (SELECT private.get_teams_for_authenticated_user()));

DROP POLICY IF EXISTS "User Invites can be updated by a member of the team" ON public.user_invites;
CREATE POLICY "User Invites can be updated by a member of the team"
  ON public.user_invites
  FOR UPDATE
  TO authenticated
  USING (team_id IN (SELECT private.get_teams_for_authenticated_user()))
  WITH CHECK (team_id IN (SELECT private.get_teams_for_authenticated_user()));

DROP POLICY IF EXISTS "User Invites can be deleted by a member of the team" ON public.user_invites;
CREATE POLICY "User Invites can be deleted by a member of the team"
  ON public.user_invites
  FOR DELETE
  TO authenticated
  USING (team_id IN (SELECT private.get_teams_for_authenticated_user()));

DROP POLICY IF EXISTS "User Invites can be deleted by invited email" ON public.user_invites;
CREATE POLICY "User Invites can be deleted by invited email"
  ON public.user_invites
  FOR DELETE
  TO authenticated
  USING (email IS NOT NULL AND email = (auth.jwt() ->> 'email'));

-- Server-only tables (RLS enabled above, intentionally zero PostgREST policies):
-- `api_keys`, `oauth_access_tokens`, `oauth_authorization_codes`,
-- `invoice_comments`, `institutions`, `exchange_rates`,
-- `document_tag_embeddings`, `transaction_category_embeddings`.

-- ============================================================================
-- 11. Supabase Realtime Publication (`useRealtime()` tables)
-- ============================================================================

DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'customers',
    'inbox',
    'transactions',
    'documents',
    'activities',
    'insights'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY v_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END;
$$;

-- ============================================================================
-- 12. Storage Buckets & RLS Policies (`vault` = private, `avatars` = public)
-- ============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('vault', 'vault', false)
ON CONFLICT (id) DO UPDATE SET public = false;

INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- `vault` bucket (private): only team members can access `<team_id>/*`
DROP POLICY IF EXISTS "Vault team members can select" ON storage.objects;
CREATE POLICY "Vault team members can select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'vault'
    AND split_part(name, '/', 1) IN (
      SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
    )
  );

DROP POLICY IF EXISTS "Vault team members can insert" ON storage.objects;
CREATE POLICY "Vault team members can insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'vault'
    AND split_part(name, '/', 1) IN (
      SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
    )
  );

DROP POLICY IF EXISTS "Vault team members can update" ON storage.objects;
CREATE POLICY "Vault team members can update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'vault'
    AND split_part(name, '/', 1) IN (
      SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
    )
  )
  WITH CHECK (
    bucket_id = 'vault'
    AND split_part(name, '/', 1) IN (
      SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
    )
  );

DROP POLICY IF EXISTS "Vault team members can delete" ON storage.objects;
CREATE POLICY "Vault team members can delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'vault'
    AND split_part(name, '/', 1) IN (
      SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
    )
  );

-- `avatars` bucket (public read; authenticated write scoped to `<user_id>/*` or `<team_id>/*`)
DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;
CREATE POLICY "Avatars are publicly readable"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Authenticated users can upload avatars or team logos" ON storage.objects;
CREATE POLICY "Authenticated users can upload avatars or team logos"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (
      split_part(name, '/', 1) = auth.uid()::text
      OR split_part(name, '/', 1) IN (
        SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users can update avatars or team logos" ON storage.objects;
CREATE POLICY "Authenticated users can update avatars or team logos"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      split_part(name, '/', 1) = auth.uid()::text
      OR split_part(name, '/', 1) IN (
        SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users can delete avatars or team logos" ON storage.objects;
CREATE POLICY "Authenticated users can delete avatars or team logos"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      split_part(name, '/', 1) = auth.uid()::text
      OR split_part(name, '/', 1) IN (
        SELECT team_id::text FROM private.get_teams_for_authenticated_user() AS team_id
      )
    )
  );
