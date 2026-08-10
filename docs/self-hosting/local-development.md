# Narrow local runtime

This runbook starts only the personal-edition path from issue #4: local
Supabase/Postgres, one Redis instance, the API, the BullMQ worker, and the
dashboard. Banking, AI processing, accounting, inbox providers, messaging
bots, recurring automation, notifications, insights, automatic matching, and
billing remain disabled. Optional provider features require an operator to
deliberately change their runtime flags and supply the corresponding
credentials; subscription billing is unsupported in this fork and cannot be
enabled by configuration.

Do not use this workflow with production data. The generated configuration
sets `MIDDAY_BIND_HOST=127.0.0.1` for the API and worker, and the dashboard's
development command is also loopback-bound. Do not alter those bindings or
forward their ports from a router or public host.

The Supabase CLI stack is different: Docker may publish its development ports
on `0.0.0.0` even though the connection URLs below use `127.0.0.1`. Its local
keys are shared defaults, and Studio has no login. Before starting it on an
untrusted network, confirm that the host firewall blocks inbound access to
ports `54321` through `54327`; otherwise stop and use a trusted network. The
[Supabase local-development guidance](https://supabase.com/docs/guides/local-development/cli-workflows)
explicitly treats this stack as development-only and says it must not receive
external traffic.

## Prerequisites and fixed local ports

- Bun 1.3.11 (the version in the root `packageManager` field);
- Docker Engine with Compose support;
- Supabase CLI 2.84.6 (matching the current lockfile resolution). Bun installs
  the trusted, checksummed repository-local binary;
- OpenSSL, Bash, Git, `awk`, `grep`, `stat`, and `curl`.

The applications connect to these local endpoints:

| Component | Local endpoint |
| --- | --- |
| Dashboard | `http://localhost:3001` |
| API | `http://localhost:3003` |
| Worker / Workbench | `http://localhost:8080` / `http://localhost:8080/admin` |
| Redis | `redis://127.0.0.1:6379` |
| Supabase API | `http://127.0.0.1:54321` |
| Supabase Postgres | `127.0.0.1:54322` |
| Supabase Studio | `http://127.0.0.1:54323` |
| Supabase local mail | `http://127.0.0.1:54324` |

Install repository dependencies without changing the lockfile:

```bash
bun install --frozen-lockfile
bun run supabase --version
docker version
```

Stop if the expected ports are already in use. Do not work around a collision
by editing generated env files independently; every component must agree on
the same endpoints.

## Environment loading contract

The three generated files are intentionally separate:

| Runtime | File | How it is loaded |
| --- | --- | --- |
| Next.js dashboard | `apps/dashboard/.env.local` | Next.js loads env files from the Next project root. Shell values and `.env.development.local` have higher precedence than `.env.local`. |
| Bun API | `apps/api/.env.local` | Bun automatically loads `.env`, the `NODE_ENV`-specific file, then `.env.local` from the process working directory, in increasing precedence. |
| Bun worker | `apps/worker/.env.local` | Same Bun behavior; `bun run --cwd apps/worker ...` and Turborepo both make the worker workspace its working directory. |

The same feature and bind variables are listed in Turborepo's global
pass-through contract, so strict-env tasks do not remove operator-supplied
runtime values before Next.js or Bun can resolve their app-local files.

The committed `.env.local.example` files contain only non-secret localhost
defaults, exact-false feature flags, and unusable placeholders. They are a
reviewable contract, not files to copy. `scripts/local-env.sh init` captures
`supabase status -o env` without echoing it, maps the generated local URL,
database URL, JWT, publishable/anon key, and secret/service-role key, and
creates fresh local application keys. It writes only gitignored mode-0600
files and refuses every overwrite.

This follows the official [Bun env-file precedence](https://bun.sh/docs/runtime/environment-variables),
[Next.js env load order](https://nextjs.org/docs/app/guides/environment-variables),
and [Supabase CLI status output](https://supabase.com/docs/reference/cli/supabase-status)
contracts. Do not run `supabase status -o env` into a terminal transcript or a
tracked file; its output contains credentials.

The environment-script regression test uses a temporary repository and a fake
Supabase status command; it does not start Docker, Redis, Supabase, or an app:

```bash
bash scripts/local-env.test.sh
```

## Clean bootstrap

Run these commands from the repository root. The Redis image version is pinned,
and its unauthenticated port is published on loopback only:

```bash
docker run --detach \
  --name midday-redis \
  --publish 127.0.0.1:6379:6379 \
  redis:7.4.10-alpine3.21 \
  redis-server --appendonly yes

docker exec midday-redis redis-cli ping
bun run supabase start
bun run supabase db reset
bash scripts/local-env.sh init
```

Expected Redis output is `PONG`. `supabase db reset` is destructive: use it
only for this repository's disposable local stack. It applies the ordered root
migrations after the Supabase platform schemas exist.

If the named Redis container already exists from an earlier run, use this in
place of `docker run`:

```bash
docker start midday-redis
docker exec midday-redis redis-cli ping
```

The env initializer is deliberately one-shot. If any target already exists it
creates nothing and reports the path. Inspect and securely remove or archive
all three local files yourself before intentionally rotating them; there is no
`--force` option.

Validate at any time while local Supabase is running:

```bash
bash scripts/local-env.sh validate
```

Validation checks required keys, exact local endpoints, file modes, Git ignore
coverage, matching cross-service secrets, equality with the live Supabase
status, and every optional feature flag. It reports key names and paths only,
never values. It also refuses a dashboard `.env.development.local` or inherited
shell values that would shadow the generated files.

## Start the three Bun applications

Open three terminals at the repository root after Redis and Supabase are ready.
Do not run the root `dev` script; it also starts unrelated workspaces.

Terminal 1 — API:

```bash
bun run dev:api
```

Terminal 2 — worker:

```bash
bun run --cwd apps/worker dev
```

Terminal 3 — dashboard:

```bash
bun run dev:dashboard
```

Check only the core readiness paths:

```bash
curl --fail --silent --show-error http://localhost:3003/health/ready
curl --fail --silent --show-error http://localhost:8080/health/ready
curl --fail --silent --show-error http://localhost:3001/api/health
```

The generated files set every optional integration to an exact false value:

```text
MIDDAY_BANKING_ENABLED
MIDDAY_AI_ENABLED
MIDDAY_ACCOUNTING_ENABLED
MIDDAY_INBOX_PROVIDERS_ENABLED
MIDDAY_BOTS_ENABLED
MIDDAY_RECURRING_INVOICES_ENABLED
MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED
MIDDAY_BILLING_ENABLED
INSIGHTS_ENABLED
INSIGHTS_NOTIFICATIONS_ENABLED
MATCH_AUTO_ENABLED
```

The API and worker treat only the literal value `true` as opt-in for supported
optional features. `MIDDAY_BILLING_ENABLED` is retained as a compatibility
setting but billing remains hard-disabled even if it is set to `true`.
Provider credentials are intentionally absent from the generated local files.

## Milestone check

1. Open `http://localhost:3001` and sign up with an address you can identify.
2. Open local mail at `http://127.0.0.1:54324` and follow the confirmation link.
3. Complete team creation and reach the dashboard.
4. Import a transaction file manually; do not connect a bank.
5. Upload a document to the vault. With AI disabled, no external model call is
   permitted.
6. Request a background transaction or team-data export and confirm completion
   in the UI or the local Workbench at `http://localhost:8080/admin`.
7. Re-run `bash scripts/local-env.sh validate` and retain only non-secret test
   notes. Never paste env-file contents into an issue or log.

## Stop and resume

Stop the three foreground Bun commands with Ctrl-C, then preserve local data
while stopping infrastructure:

```bash
bun run supabase stop
docker stop midday-redis
```

Resume later with `docker start midday-redis`, `bun run supabase start`, env
validation, and the same three Bun commands. Avoid
`bun run supabase stop --no-backup` unless you explicitly intend to discard the
disposable local database.

## Troubleshooting without exposing credentials

- `local Supabase status is unavailable`: run `bun run supabase start`, then
  retry.
- `would override the app-local environment`: unset the named shell variable;
  its value is deliberately not displayed.
- `refusing to overwrite`: keep the existing files or securely move/remove all
  three after confirming that rotation is intended.
- readiness fails: use the named health endpoint and service logs. Do not run
  env-dump commands such as `bun --print process.env`.
- Supabase credentials changed after rebuilding the stack: rotate all three
  generated files together; never hand-edit only one service.
