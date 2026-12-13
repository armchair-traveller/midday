-- ============================================================================
-- Personal Midday — Hosted Supabase Bootstrap (Step 2: Run AFTER drizzle-kit push)
-- ============================================================================
-- Safe and idempotent to run multiple times on a Hosted Supabase project.
-- Run this after `bun run --cwd packages/db db:push` completes.
-- ============================================================================

-- 1. Replace stub with real RLS helper querying `public.users_on_team`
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

GRANT USAGE ON SCHEMA private TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.get_teams_for_authenticated_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.get_teams_for_authenticated_user() TO authenticated, service_role;

-- 2. Provision `public.users` row automatically when a Supabase Auth user signs up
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

-- 3. Helper RPCs queried by `packages/db/src/queries/bank-accounts.ts`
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

-- 4. Storage buckets (`vault` = private invoices/documents, `avatars` = public logos/avatars)
INSERT INTO storage.buckets (id, name, public)
VALUES ('vault', 'vault', false)
ON CONFLICT (id) DO UPDATE SET public = false;

INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- 5. Storage RLS policies (cast-safe folder prefix checks; service_role bypasses RLS)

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
