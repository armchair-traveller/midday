# Deploying Personal Midday v1

Personal Midday v1 is a lean, single-owner adaptation of `midday-ai/midday` built to run without Docker, Redis, or external worker infrastructure.

## Architecture Overview

The deployment runs on a **4-service footprint**:

| Service                      | Role in Personal Midday v1                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel**                   | Hosts the Next.js `16.5` / React `19.3` dashboard (`apps/dashboard`, Tailwind CSS v4, TypeScript `7`), mounts the Hono v5 API (`@midday/api`, `hono@5.x` + `@hono/vercel`) at `apps/dashboard/src/app/api/[[...route]]/route.ts` (`nodejs` runtime, `maxDuration = 60`), serves same-origin `/api` requests and in-process SSR tRPC (`apps/dashboard/src/trpc/server.tsx`), and triggers scheduled invoice sweeps via Vercel Cron (`apps/dashboard/vercel.json`). |
| **Hosted Supabase**          | Provides PostgreSQL (`pgvector` + `pg_trgm`), Supabase Auth (single-owner allowlisted login), and Supabase Storage (`vault` private bucket for invoices/documents and `avatars` public bucket for avatars/logos).                                                                                                                                                                                                                        |
| **Resend**                   | Sends outbound transactional emails rendered with React Email v6 (`@midday/email`: invoices with optional PDF attachments, payment reminders, overdue alerts, and upcoming recurring notices) via a lazily initialized client in `@midday/notifications`.                                                                                                                                                                                |
| **BYOK LLMs (`@midday/ai`)** | Unified Vercel AI SDK v7 (`ai@7.x`) provider layer supporting Google Gemini (`@ai-sdk/google`) and OpenAI (`@ai-sdk/openai`), with graceful fallback when no API key is set.                                                                                                                                                                                                                                                              |

### What Was Kept vs. Stripped

- **Kept:** End-to-end invoicing (create, PDF rendering via `@react-pdf/renderer`, Supabase `vault` upload, Resend email delivery, one-time scheduled & recurring series, overdue detection, public `/i/[token]` links & `/p/[portalId]` portal), customers, transactions with inline CSV import/export, manual bank accounts, vault file storage, manual inbox receipt uploads, time tracker, reports, personal API keys, optional Stripe Connect invoice payments, and optional BYOK AI features. Workspace units: `apps/dashboard`, `apps/api`, and 17 packages (`ai`, `cache`, `categories`, `db`, `documents`, `email`, `encryption`, `events`, `import`, `invoice`, `location`, `logger`, `notifications`, `supabase`, `tsconfig`, `ui`, `utils`). Caching uses a bounded in-memory TTL cache (`@midday/cache`), and async jobs execute inline or via `/api/cron/invoices`.
- **Stripped:** Docker, Redis, BullMQ / `apps/worker`, Trigger.dev (`packages/jobs`, `packages/job-client`), `apps/website`, `apps/desktop`, Polar billing & plan caps, upstream sunset/waitlist lockouts, Sentry, OpenPanel (replaced by zero-dependency no-op `@midday/events`), Plain support/feedback, third-party bank-feed/accounting/OAuth/MCP/chat-bot integrations, and upstream Railway/desktop GitHub Actions workflows.

---

## Environment Variables

Every variable below matches the actual runtime code and [`.env.example`](./.env.example). Never commit populated secrets or use weak placeholder values.

### 1. Required Core

| Variable                               | Required           | Description                                                                                                                                                                                                                                                                            |
| -------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_URL`                      | Yes                | Canonical public origin of your deployment (e.g. `https://finance.yourdomain.com`, or `http://localhost:3000` locally). Used for auth redirects, email links, and invoice QR/PDF URLs. Falls back to `VERCEL_PROJECT_PRODUCTION_URL`, then `VERCEL_URL`, then `http://localhost:3000`. |
| `NEXT_PUBLIC_SUPABASE_URL`             | Yes                | Hosted Supabase project URL (`https://<project-ref>.supabase.co`).                                                                                                                                                                                                                     |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes                | Supabase anon / publishable key (browser-safe).                                                                                                                                                                                                                                        |
| `SUPABASE_SECRET_KEY`                  | Yes                | Supabase service role / secret key (server-only; never expose to the browser).                                                                                                                                                                                                         |
| `DATABASE_URL`                         | Yes                | Supabase **Transaction Pooler** connection string (port `6543`) used by serverless runtime queries. (`DATABASE_PRIMARY_URL` is also recognized if set.)                                                                                                                                |
| `DATABASE_SESSION_POOLER`              | Setup / Migrations | Supabase **Session Pooler** connection string (port `5432`) used by `drizzle-kit push`.                                                                                                                                                                                                |

> **TLS & JWT notes:** Remote Postgres hosts default to TLS automatically; set `DATABASE_SSL=false` only when connecting to a non-TLS local database. Supabase JWT verification uses your project's JWKS endpoint by default—only set `SUPABASE_JWT_SECRET` if you need legacy HS256 JWT verification.

### 2. Single-Owner Auth (Fail-Closed)

| Variable               | Required                     | Description                                                                                                                       |
| ---------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `ALLOWED_OWNER_EMAILS` | One of these two is required | Comma-separated allowlist of verified owner email addresses permitted to sign in and call authenticated endpoints. Checked first. |
| `OWNER_EMAIL`          | Fallback if above unset      | Single-owner shorthand used when `ALLOWED_OWNER_EMAILS` is empty or unset.                                                        |

> **Fail-closed behavior:** If neither `ALLOWED_OWNER_EMAILS` nor `OWNER_EMAIL` is set, **all** authenticated dashboard pages, OTP requests, and API requests are rejected (checked against the verified top-level JWT `email` claim, never user-editable `user_metadata.email`). Public invoice share links (`/i/[token]`), client portals (`/p/[portalId]`), public invoice PDF downloads (`/api/files/download/invoice?token=...`), `/api/health`, and `CRON_SECRET`-authenticated `/api/cron/invoices` remain accessible.

### 3. Security Secrets

Generate distinct random secrets for each variable:

```bash
openssl rand -hex 32
```

Run the command once per secret below (each produces a 64-character / 32-byte hex string):

| Variable                | Required | Description                                                                                                                                               |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVOICE_JWT_SECRET`    | Yes      | Signs and verifies public invoice tokens (`/i/[token]` and `/api/files/download/invoice?token=...`). Fails fast if missing or shorter than 16 characters. |
| `FILE_KEY_SECRET`       | Yes      | Signs and verifies authenticated `vault` file proxy and download tokens.                                                                                  |
| `MIDDAY_ENCRYPTION_KEY` | Yes      | **Must be a 64-character hex string (32 bytes)** generated with `openssl rand -hex 32`. Used for AES-256-GCM encryption in `@midday/encryption`.          |

### 4. Invoicing & Resend

| Variable            | Required                | Description                                                                                                                                       |
| ------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`    | Required to send emails | Resend API key. Initialized lazily—the app boots without it, but sending invoices, reminders, or notification emails will fail clearly until set. |
| `RESEND_FROM_EMAIL` | Required to send emails | Verified sender email on your Resend domain (e.g. `billing@yourdomain.com` or `Your Studio <billing@yourdomain.com>`).                            |

### 5. Cron

| Variable                         | Required | Description                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CRON_SECRET`                    | Yes      | Shared Bearer secret for `GET /api/cron/invoices` (generate with `openssl rand -hex 32`). Fail-closed: returns `500` if unset and `401` on missing/mismatched `Authorization: Bearer <CRON_SECRET>` using timing-safe comparison. Vercel automatically sends this header when `CRON_SECRET` is configured in Project Settings. |
| `DISABLE_RECURRING_INVOICES`     | Optional | Set to `"true"` to pause recurring invoice generation during cron sweeps.                                                                                                                                                                                                                                                      |
| `DISABLE_UPCOMING_NOTIFICATIONS` | Optional | Set to `"true"` to suppress 24-hour upcoming recurring invoice alerts during cron sweeps.                                                                                                                                                                                                                                      |

### 6. Optional BYOK AI (`@midday/ai`)

All AI features run through `packages/ai` on Vercel AI SDK v7 (`ai@7.x`). Set **either** a Google or OpenAI key (or neither):

| Variable                       | Default / Auto-Detection                                          | Description                                                                       |
| ------------------------------ | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `AI_PROVIDER`                  | Auto-detected (`google` first, then `openai`)                     | Explicit provider override: `google` or `openai`.                                 |
| `GOOGLE_GENERATIVE_AI_API_KEY` | —                                                                 | Google Gemini API key (Google AI Studio).                                         |
| `OPENAI_API_KEY`               | —                                                                 | OpenAI API key.                                                                   |
| `AI_MODEL`                     | Google: `gemini-3-flash-preview` · OpenAI: `gpt-5.4-mini`         | Primary chat / reasoning model override.                                          |
| `AI_FAST_MODEL`                | Google: `gemini-3.1-flash-lite` · OpenAI: `gpt-5.4-mini`          | Fast structured-output model (titles, filters, tax rates, CSV mapping).           |
| `AI_EMBEDDING_MODEL`           | Google: `gemini-embedding-001` · OpenAI: `text-embedding-3-small` | Embedding model for categories, tags, and documents.                              |
| `AI_EMBEDDING_DIMENSIONS`      | `768`                                                             | Vector dimensionality; keep `768` to match `vector(768)` columns in `@midday/db`. |

> **Graceful no-key behavior:** No AI key is required to boot or operate Personal Midday. Without a key, `GET /api/health` returns `200` with `ai: { configured: false, provider: null }`, `POST /api/chat` returns `503` (`AI_NOT_CONFIGURED`) with a friendly inline notice in the UI, smart search falls back to Postgres full-text search, category/document embeddings safely skip vector writes without blocking saves, and tax-rate lookup returns `{ taxRate: null, disabled: true }`.

### 7. Optional Integrations & Hardening

| Variable                                                                                                               | Description                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALLOWED_API_ORIGINS`                                                                                                  | Comma-separated CORS allowlist for external REST API callers. Leave unset for same-origin-only access (CORS is fail-closed and never uses `*`). |
| `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_CONNECT_WEBHOOK_SECRET` | Optional Stripe Connect settings if you want clients to pay public invoices by card. Lazily initialized—leave unset if unused.                  |
| `NEXT_PUBLIC_GOOGLE_API_KEY`                                                                                           | Optional Google Maps Places API key for customer address autocomplete.                                                                          |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`                                                                                   | Optional persistent Next.js Server Actions encryption key (`openssl rand -hex 32`).                                                             |

---

## Hosted Supabase Setup

Create a new project in the [Supabase Dashboard](https://supabase.com/dashboard), then run these four steps in order:

### Step 1: Run Pre-Push Bootstrap SQL

Open the Supabase **SQL Editor**, paste the contents of [`packages/db/supabase/01-pre-push.sql`](./packages/db/supabase/01-pre-push.sql), and execute it.

This idempotently enables `vector` and `pg_trgm`, creates the `private` schema with a stub `private.get_teams_for_authenticated_user()` helper for RLS creation, and installs the immutable full-text search functions (`public.extract_product_names` and `public.generate_inbox_fts`) without modifying Supabase's built-in `auth.*` schema.

### Step 2: Push the Drizzle Schema

Copy the **Session Pooler** URI (port `5432`) from Supabase **Project Settings -> Database -> Connection string** and push the schema from the repository root:

```bash
DATABASE_SESSION_POOLER="postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres" \
  bun run --filter @midday/db db:push
```

_(Use the **Transaction Pooler** URI on port `6543` for `DATABASE_URL` in your app runtime / Vercel env vars.)_

### Step 3: Run Post-Push Bootstrap SQL

Open the Supabase **SQL Editor**, paste the contents of [`packages/db/supabase/02-post-push.sql`](./packages/db/supabase/02-post-push.sql), and execute it.

This idempotently:

- Replaces the RLS stub with the real `private.get_teams_for_authenticated_user()` function backed by `public.users_on_team`.
- Creates `public.handle_new_user()` and the `on_auth_user_created` trigger on `auth.users` to provision `public.users`.
- Creates the `public.get_team_bank_accounts_balances` and `public.get_bank_account_currencies` RPCs.
- Creates the `vault` (private) and `avatars` (public) Storage buckets with cast-safe RLS policies.

### Step 4: Configure Supabase Auth

1. Go to **Authentication -> URL Configuration**:
   - Set **Site URL** to your production origin (`${NEXT_PUBLIC_URL}`, e.g. `https://finance.yourdomain.com`).
   - Add `${NEXT_PUBLIC_URL}/api/auth/callback` to **Redirect URLs** (and add `http://localhost:3000/api/auth/callback` if developing locally).
2. Lock down signups to your owner account:
   - Either create your owner user manually under **Authentication -> Users** with the exact email configured in `OWNER_EMAIL` / `ALLOWED_OWNER_EMAILS` and turn **off** **Allow new users to sign up** in **Authentication -> Sign In / Providers**,
   - Or keep Email OTP / your chosen OAuth provider (Google, GitHub, Apple, or Microsoft) enabled while relying on Personal Midday's fail-closed `ALLOWED_OWNER_EMAILS` / `OWNER_EMAIL` check, and disable public signups once your owner user has signed in for the first time.
   - _(On allowlisted sign-in, `/api/auth/callback` and OTP verification also idempotently upsert `public.users`.)_

---

## Resend Setup

1. Create an account at [resend.com](https://resend.com) and add your sending domain under **Domains**.
2. Add the required SPF and DKIM DNS records and wait for the domain status to show **Verified**.
3. Create an API key under **API Keys** with sending permission and save it as `RESEND_API_KEY`.
4. Set `RESEND_FROM_EMAIL` to an address on that verified domain (for example, `billing@yourdomain.com` or `Acme Studio <billing@yourdomain.com>`).

When you send an invoice (`create_and_send`) or reminder, Personal Midday renders the PDF in memory, uploads it to the Supabase `vault` bucket, and sends the email through Resend (attaching the PDF buffer directly when enabled on the invoice template).

---

## Vercel Deployment

### 1. Import & Configure the Project

1. Import your repository in the [Vercel Dashboard](https://vercel.com/new).
2. Set **Root Directory** to `apps/dashboard`.
3. Verify build settings (Vercel detects Bun from root `bun.lock` and Next.js in `apps/dashboard`):
   - **Node.js Version:** `24.x` (minimum `>= 22.13`)
   - **Framework Preset:** Next.js
   - **Install Command:** `bun install` (runs at monorepo root; leave default or set explicitly if needed)
   - **Build Command:** `bun run build` (inside `apps/dashboard`, which runs `NODE_ENV=production next build`)
   - Ensure **Include source files outside of the Root Directory in the Build Step** stays enabled (Vercel default for monorepos).
4. Add all required environment variables from the tables above in **Project Settings -> Environment Variables** (including `CRON_SECRET`).
5. Deploy and verify health:

```bash
curl -s https://your-domain.com/api/health
# Expected: {"status":"ok","db":"ok","ai":{"configured":false,"provider":null}}
```

### 2. Scheduled, Recurring & Overdue Invoice Cron

[`apps/dashboard/vercel.json`](./apps/dashboard/vercel.json) configures a **Vercel Hobby-compatible daily cron** (08:00 UTC):

```json
{
  "crons": [
    {
      "path": "/api/cron/invoices",
      "schedule": "0 8 * * *"
    }
  ]
}
```

Vercel invokes `GET /api/cron/invoices` with `Authorization: Bearer ${CRON_SECRET}`. Each run executes four idempotent sweeps:

1. **Scheduled invoices:** claims due one-time invoices (`status = 'scheduled' AND scheduled_at <= NOW()`), generates PDFs, and sends them.
2. **Recurring series:** generates due recurring invoices transactionally with duplicate-prevention checks.
3. **Upcoming alerts:** sends 24-hour advance notifications for upcoming recurring invoices.
4. **Overdue check:** marks past-due `unpaid` invoices as `overdue` (respecting team timezone) and sends overdue notifications.

#### Optional Hourly Upgrade Path

If you want hourly precision for scheduled or recurring invoices:

- **Option A — Vercel Pro:** change `"schedule"` in [`apps/dashboard/vercel.json`](./apps/dashboard/vercel.json) from `"0 8 * * *"` to `"0 * * * *"` and redeploy.
- **Option B — Supabase `pg_cron` + `pg_net` (stays on Vercel Hobby):** enable the `pg_cron` and `pg_net` extensions in Supabase and schedule an hourly request to the exact same `CRON_SECRET`-authenticated endpoint:

```sql
-- Enable extensions once (Database -> Extensions or SQL Editor)
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Store secrets in Supabase Vault (recommended over hardcoding in cron SQL)
SELECT vault.create_secret('https://finance.yourdomain.com', 'midday_app_url');
SELECT vault.create_secret('<your-CRON_SECRET>', 'midday_cron_secret');

-- Trigger hourly invoice sweeps
SELECT cron.schedule(
  'midday-hourly-invoices',
  '0 * * * *',
  $$
  SELECT net.http_get(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'midday_app_url')
           || '/api/cron/invoices',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'midday_cron_secret')
    )
  );
  $$
);
```

---

## Non-Docker Local Development

**Prerequisites:** [Bun](https://bun.sh) (`1.4.5+`), Node.js `>= 22.13` (recommended `24+`), and a configured Hosted Supabase project. No Docker or local Redis is needed.

```bash
# 1. Install workspace dependencies
bun install

# 2. Configure environment variables
cp .env.example .env
# Edit .env with your Supabase, owner email, secrets, and optional Resend/AI keys.
# Link into apps/dashboard so Next.js loads the same file during `next dev`:
ln -sf ../../.env apps/dashboard/.env.local

# 3. Start dashboard + mounted Hono API on http://localhost:3000
bun run dev
```

### Verification & Utility Commands

```bash
bun run typecheck   # TypeScript checks across all kept apps & packages
bun run lint        # Biome lint & format checks across the monorepo
bun run build       # Full production build (Next.js + mounted Hono API)
bun run test        # Run workspace test suites via Turborepo
bun test            # Run Bun tests directly in the current directory or target path
```
