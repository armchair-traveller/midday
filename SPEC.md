# Personal Midday — Direction & Guardrails

## Goal
Adapt this upstream `midday-ai/midday` repository (`51587319f`) into a lean, self-contained **personal-use** deployment. You have broad architectural freedom to simplify, consolidate, or replace parts of the stack—optimize for low operational overhead, clean maintainability, and a small service footprint rather than preserving upstream's multi-tenant SaaS infrastructure.

## Core Decisions (Locked)
- **No Docker:** Neither local development nor production should depend on Docker.
- **Target Hosting:** **Vercel** (Next.js Dashboard + API + scheduled/async work).
- **Lean Service Footprint (4 core services):**
  1. **Vercel** — hosting, routing, Cron / serverless background execution.
  2. **Hosted Supabase** — Postgres (`pgvector`), Auth, Vault file storage, and optionally Postgres-native queues/scheduling (`pgmq` / `pg_cron`) if durable queuing is needed.
  3. **Resend** — outbound email (especially invoice delivery and reminders).
  4. **BYOK LLMs via Vercel AI SDK** — unified, easily switchable provider setup on the latest Vercel AI SDK supporting **Gemini** and **OpenAI** at minimum (extensible to others), with graceful behavior when no AI key is configured.
- **Must-Keep Feature:** **Invoicing** end-to-end (creation, PDF generation, Resend delivery, recurring schedules, overdue handling, and public invoice share links `/i/...`).
- **Open Scope:** Everything else is at your discretion to keep lean, simplify, or cleanly strip. Removing unused multi-tenant SaaS bloat (Polar billing, Sentry, OpenPanel, Plain, `apps/website`, `apps/desktop`, chat bots, third-party accounting syncs, Redis/Trigger.dev/Railway infra) is strongly encouraged where it simplifies the system.
- **Single-Owner Access:** Restrict login to an owner allowlist (no public signups), remove upstream sunset/waitlist lockouts and plan limits, and keep public share links (`/i/...`) working.

## Repo Context & Landmines (Start Here)
- **Upstream wind-down lockouts:** `apps/dashboard/src/utils/new-user-gate.ts` and `apps/dashboard/src/app/[locale]/(app)/layout.tsx` sign out and redirect any user created on/after `2026-04-20` to `/login?waitlist=1`. There is also `apps/dashboard/src/components/app-sunset-banner.tsx`, disabled Polar billing, plan caps in `packages/plans/src/index.ts`, and hardcoded `midday.ai` / `api.midday.ai` / `cdn-engine.midday.ai` URLs.
- **Two legacy job systems + Redis:** The repo sits mid-migration between Trigger.dev (`packages/jobs` + `@trigger.dev/sdk` call sites in `apps/api` and `apps/dashboard`) and BullMQ + Redis (`packages/job-client`, `apps/worker`). `@midday/cache` also requires Redis (`REDIS_URL`) mainly for multi-tenant & read-replica caching. For a single user, decide the cleanest serverless/Supabase replacement for caching, async jobs, and schedules (e.g., in-memory/no-op cache + Vercel Cron / `after()` / `pgmq` / `pg_cron`, or Upstash QStash if genuinely warranted).
- **Bun-only imports:** `packages/cache/src/shared-redis.ts` (`RedisClient`) and `packages/banking/src/utils/storage.ts` (`S3Client`) import directly from `"bun"`, which breaks standard Node/Vercel runtimes if kept.
- **Scattered AI providers:** `@ai-sdk/openai`, `@ai-sdk/google`, `@ai-sdk/anthropic`, and `@ai-sdk/mistral` are currently hardcoded across `apps/api/src/chat/*`, `apps/api/src/utils/search-filters.ts`, `apps/dashboard/src/actions/ai/*`, `packages/documents/src/*` (including embeddings), and `packages/insights/src/*`. Watch vector embedding dimensions if switching embedding models.
- **Database bootstrap:** `packages/db/migrations/` has no `0000` baseline migration (and has duplicate numeric prefixes). See `packages/db/src/test/helpers/setup-test-db.sql` + `drizzle-kit push` for the schema prerequisites (`pgvector`, schemas/functions). Also note `packages/db/src/client.ts` forces TLS whenever `NODE_ENV !== "development"`.
- **CI/CD workflows:** `.github/workflows/` contains upstream Railway/Vercel/desktop release pipelines—disable or remove them so nothing fires unexpectedly.

## Non-Negotiable Guardrails
- **Research live docs freely:** Use web search to verify current official APIs, SDK versions, model IDs, and platform capabilities (Vercel AI SDK, Next.js 16, Supabase `pgmq`/`pg_cron`, Vercel Cron/`after()`, Resend, Gemini/OpenAI) before implementing.
- **Dependencies:** Feel free to install or upgrade to the latest version of any dependency or library you deem relevant to the work.
- **Fail-closed security:** Never add dev auth bypasses, weaken team/user authorization checks (`apps/api/src/trpc/middleware/team-permission.ts`, `protectedProcedure`), open wildcard CORS, or leave hardcoded default secrets (e.g., `FILE_KEY_SECRET=secret`, `INVOICE_JWT_SECRET=secret`). Fail fast on missing required secrets and provide a clean, minimal `.env.example`.
- **Git safety:** Work on a dedicated branch off `51587319f`. Do **not** run `git push`, force-reset `main`, or execute live operational scripts (such as `apps/api/scripts/cancel-all-polar-subscriptions.ts`).
- **No fake-green hacks:** Do not suppress type/lint errors (`@ts-ignore`, blanket `as any`) or delete tests to make checks pass.

## Verification & Done Criteria
- **Don't waste time re-testing untouched upstream code**—assume unmodified upstream behavior already works.
- **Verify everything you add, replace, or re-enable:**
  - Clean `typecheck`, `lint`, and production `build` for the kept apps/packages.
  - Targeted tests or smoke checks covering the new/changed paths (owner auth & waitlist/sunset removal, BYOK LLM switching, invoicing + recurring/email flow, replacement cache/queue/cron mechanism, and clean non-Docker local startup).
  - Concise setup/deployment doc explaining the final architecture, exact env vars needed, and how to deploy to Vercel + Supabase.
