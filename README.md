# Personal Midday v1

A lean, self-contained **personal-use** financial workspace adapted from [`midday-ai/midday`](https://github.com/midday-ai/midday)—built for single-owner access with **zero Docker**, **zero Redis**, and **zero external worker services**.

## Stack (4 Core Services)

1. **Vercel** — Next.js `16.5` / React `19.3` dashboard (`apps/dashboard`, Tailwind CSS v4, TypeScript `7`) with the Hono v5 (`hono@5.x` + `@hono/vercel`) API (`@midday/api`) mounted at `/api/[[...route]]` and daily Vercel Cron for invoice sweeps.
2. **Hosted Supabase** — PostgreSQL (`pgvector` + `pg_trgm`), single-owner allowlisted Auth, and Storage (`vault` + `avatars` buckets).
3. **Resend** — Outbound email rendered with React Email v6 (`@midday/email`) for invoice delivery, reminders, and overdue alerts.
4. **BYOK LLMs (`@midday/ai`)** — Unified Vercel AI SDK v7 (`ai@7.x`) layer supporting Google Gemini and OpenAI, with graceful degradation when no API key is configured.

## Key Features

- **Invoicing (End-to-End):** Create invoices, render PDFs, store in Supabase `vault`, send via Resend, automate scheduled/recurring/overdue sweeps via `/api/cron/invoices`, and share public `/i/[token]` links & `/p/[portalId]` client portals.
- **Financial Workspace:** Customers, transactions with inline CSV import/export, manual accounts, vault document storage, manual inbox receipt uploads, time tracker, and financial reports.
- **Single-Owner Security:** Fail-closed owner email allowlist (`ALLOWED_OWNER_EMAILS` / `OWNER_EMAIL`) with no public signups, no plan limits, and no upstream sunset/waitlist lockouts.
- **Optional AI:** Bring your own Google Gemini or OpenAI key for the financial assistant, smart search filters, tax-rate suggestions, CSV column mapping, and semantic embeddings—or run completely without AI keys.

## Quick Start (Local, No Docker)

Requires [Bun](https://bun.sh) (`1.4.5+`), Node.js `>= 22.13` (recommended `24+`), and a Hosted Supabase project initialized with the SQL scripts in `packages/db/supabase/`.

```bash
bun install
cp .env.example .env
# Populate .env (see DEPLOYMENT.md), then expose it to Next.js:
ln -sf ../../.env apps/dashboard/.env.local

# Bootstrap Hosted Supabase schema (after running 01-pre-push.sql in SQL Editor)
DATABASE_SESSION_POOLER="postgresql://..." bun run --filter @midday/db db:push
# Then run packages/db/supabase/02-post-push.sql in Supabase SQL Editor

# Start dashboard + mounted API on http://localhost:3000
bun run dev
```

## Documentation

- **[DEPLOYMENT.md](./DEPLOYMENT.md)** — Full architecture overview, environment variables reference, Hosted Supabase setup, Resend setup, Vercel deployment, Cron configuration, and local development commands.

## License

Licensed under **[AGPL-3.0](./LICENSE)** (inherited from upstream `midday-ai/midday`).
