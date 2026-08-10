# One-region deployment runbook

This runbook is the provider-neutral production plan for one Midday dashboard,
one API, one BullMQ worker, one Redis deployment, and a Supabase-compatible
platform containing PostgreSQL, Auth, and Storage in a single region. It is a
small-deployment baseline, not a high-availability design.

Do not deploy until the operator worksheet below is complete. Repository
defaults, example domains, local credentials, and existing provider-specific
configuration are not production decisions.

## Decisions still required from the operator

Record these decisions in the private deployment record. Values marked
"required" block a production rollout.

| Decision | Required operator input |
| --- | --- |
| Compute provider | Provider/project/account for the dashboard, API, worker, private networking, load balancer, and container registry. |
| Supabase platform | Managed Supabase project or a supported self-hosted Supabase stack; name its provider/project and owner. A bare PostgreSQL server is insufficient. |
| Redis | Managed or self-operated Redis provider, plan, persistence mode, and owner. |
| Region | One exact provider region for compute, Redis, PostgreSQL, Auth, Storage, and object bytes; document any unavoidable cross-region dependency and data-residency impact. |
| Domains | Canonical dashboard origin, API origin, and, for self-hosted Supabase, its public API origin. Also name the DNS/TLS owner. |
| Auth URLs | Supabase Auth site URL, allowed redirect URLs, email-confirmation callback, and any future OAuth callback URLs. |
| Budget | Monthly hard limit and alert thresholds, with allocations for compute, database, object storage, Redis, backups/PITR, logs, network egress, and DNS/TLS. |
| Availability | Accepted maintenance window and explicit acceptance that this plan has single-region and single-replica failure modes. |
| Recovery | PostgreSQL, Storage, and Redis RPO/RTO; backup frequency, retention, independent backup location, and restore-drill owner. |
| Credentials | Production Supabase, database, Redis, application, registry, DNS/TLS, email, monitoring, and optional-provider credentials; identify the secret-store path and rotation owner for each. Never put values in this document. |

The deployment remains a proposal until the operator supplies the provider,
region, domains, budget, and production credentials. Those values cannot be
inferred safely from this repository.

## Topology and trust boundaries

Keep all stateful and application services in the selected region. The browser
needs public HTTPS access to the dashboard, API, and Supabase gateway. It never
needs direct access to the worker, Redis, PostgreSQL, or the object store.

```mermaid
flowchart LR
  browser["Browser"]
  ingress["Public TLS ingress"]
  dashboard["Dashboard :3000"]
  api["API :8080"]
  worker["Worker :8080"]
  redis["Redis cache + BullMQ"]
  gateway["Supabase HTTPS gateway"]
  auth["Supabase Auth"]
  storage["Supabase Storage"]
  postgres["PostgreSQL"]
  objects["Object storage"]

  browser --> ingress
  ingress --> dashboard
  ingress --> api
  browser --> gateway
  dashboard --> api
  dashboard --> gateway
  api --> postgres
  api --> redis
  api --> gateway
  worker --> postgres
  worker --> redis
  worker --> gateway
  gateway --> auth
  gateway --> storage
  auth --> postgres
  storage --> postgres
  storage --> objects
```

### Public boundary

- Publish only HTTPS 443 for the dashboard, API, and Supabase gateway. Redirect
  HTTP to HTTPS at the edge. Do not publish container ports directly.
- The dashboard origin is the only normal browser origin in
  `ALLOWED_API_ORIGINS`. Add another origin only for a reviewed client.
- `NEXT_PUBLIC_API_URL` must be the public API origin because browser code uses
  it. `API_INTERNAL_URL` may use private service discovery for dashboard
  server-side calls, but it must address the same API release.
- The Supabase gateway is public because browser Auth and Storage clients use
  it with the publishable key. Authorization depends on Supabase Auth and row-
  level/Storage policies; a publishable key is not a secret.
- Expose API webhook or OAuth routes only when the associated feature is
  enabled and its signature/state secret is configured.

### Private boundary

- Give API and worker private access to PostgreSQL, Redis, and the Supabase
  gateway. Prefer private provider endpoints where the SDK supports them.
- Do not assign a public route to the worker. Its `/admin` Workbench contains
  operational queue data and is unauthenticated when `BOARD_USERNAME` and
  `BOARD_PASSWORD` are absent. Keep it private even when credentials are set.
- Deny public ingress to Redis and PostgreSQL. Require authentication and TLS
  when traffic can leave a host or trusted private network.
- Keep the object store private behind Supabase Storage. Repository migrations
  intentionally make `avatars` and `apps` public-read while `vault` remains
  private; writes still rely on Storage policies and object-key conventions.
- Permit only required egress. Optional provider traffic must remain disabled
  until its exact-`true` feature flag and credentials are deliberately added.

Use separate service identities where the provider permits it. The dashboard
does not need database or Redis credentials. A migration job needs a direct
database credential that application containers do not need.

## Capacity and known single-region limits

The following is only a conservative starting envelope for a personal or
low-traffic deployment. Validate it with real queue depth, request latency,
memory, connection, and storage metrics before changing load.

| Component | Initial envelope | Important constraint |
| --- | --- | --- |
| Dashboard | 1 vCPU, 1 GiB RAM, one replica | A restart or rollout can interrupt active requests. Keep one stable Server Actions key across builds and runtime. |
| API | 1 vCPU, 1-2 GiB RAM, one replica | No replica remains during a host failure. The API uses its own PostgreSQL pool and both Redis URLs. |
| Worker | 1-2 vCPU, 2 GiB RAM, one replica | Document/PDF work can be memory-heavy. A restart pauses processing; graceful shutdown can take up to 30 seconds. |
| Redis | 1 vCPU, 1 GiB RAM, persistent disk, `noeviction` | One instance is both a cache and BullMQ state when both URLs point to it. Failure stops readiness and jobs. Never evict queue keys. |
| Supabase/PostgreSQL | At least 2 vCPU, 4 GiB RAM, 20 GiB storage to start | Database, Auth, and Storage metadata share a regional failure domain. Size connection limits for the API and worker pools. |
| Object storage | Workload-based | File bytes can grow independently of PostgreSQL and require their own backup. |

Provider units differ, so treat these numbers as an observation point, not a
capacity guarantee. Alert on sustained CPU above 70%, memory above 80%, disk
above 75%, PostgreSQL connection saturation, API p95 latency, HTTP 5xx rate,
Redis memory/persistence errors, failed jobs, and oldest-job age.

This plan has no automatic failover, no second-region copy, and no guaranteed
zero-downtime deployment. The application, Redis, database, or regional
control-plane failure can take the whole service offline. A provider's rolling
deployment may briefly run old and new containers together, but that is not
high availability. Choose a multi-replica or multi-region design separately if
the accepted availability or recovery targets require one.

## Images and build inputs

Build all three images from the repository root so Turborepo can prune the
workspace. The Dockerfiles use Bun 1.3.11, Turbo 2.9.3, and
`bun install --frozen-lockfile`. Build an immutable tag and record the resulting
image digest. `GIT_COMMIT_SHA` is optional, non-secret release metadata; pass
the same full source commit to every image when Git metadata is available:

```bash
release_sha=$(git rev-parse --verify HEAD)

docker build --file apps/api/Dockerfile \
  --build-arg "GIT_COMMIT_SHA=$release_sha" \
  --tag "REGISTRY/midday-api:$release_sha" .

docker build --file apps/worker/Dockerfile \
  --build-arg "GIT_COMMIT_SHA=$release_sha" \
  --tag "REGISTRY/midday-worker:$release_sha" .

docker build --file apps/dashboard/Dockerfile \
  --build-arg "GIT_COMMIT_SHA=$release_sha" \
  --build-arg "NEXT_PUBLIC_URL=https://APP_DOMAIN" \
  --build-arg "NEXT_PUBLIC_API_URL=https://API_DOMAIN" \
  --build-arg "NEXT_PUBLIC_SUPABASE_URL=https://SUPABASE_DOMAIN" \
  --build-arg "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=PUBLIC_KEY" \
  --tag "REGISTRY/midday-dashboard:$release_sha" .
```

Replace every uppercase placeholder; do not run the example literally. A build
without `GIT_COMMIT_SHA` remains valid and records an empty release value.

Every `NEXT_PUBLIC_*` dashboard value is compiled into browser assets and is
public. Set optional public build arguments only for integrations the operator
has enabled. Rebuild the dashboard whenever a public origin or public key
changes; changing only its runtime environment will not rewrite compiled
assets.

The dashboard Dockerfile also has existing build-time inputs for Sentry and
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`. Those are sensitive even though Docker
calls them build arguments. Use only a trusted, access-controlled builder that
does not expose arguments in logs, provenance, or shared caches. Supply the
same Server Actions key to the running dashboard through the provider secret
store. If the selected builder cannot protect sensitive build inputs, stop and
move the build to trusted CI or convert that build path to secret mounts before
production. Never pass Supabase secret keys, database URLs, Redis URLs, or
provider tokens as ordinary build arguments.

The root `.dockerignore` excludes nested env files, common credential stores,
private keys, dependency trees, build output, Git metadata, and Terraform state
from every build context. The ignore file is a guardrail, not authorization to
keep production secrets inside the checkout; inject runtime secrets from the
provider secret store.

## Runtime configuration

Use separate production secrets and never copy the local `.env.local` files.
Set container `NODE_ENV=production`, bind the app to `0.0.0.0`, and let the
platform provide `PORT` or use the Dockerfile defaults (dashboard 3000, API and
worker 8080).

### Core variables by service

| Service | Required deployment contract |
| --- | --- |
| Dashboard | `NEXT_PUBLIC_URL`, `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` |
| API | `MIDDAY_DASHBOARD_URL`, `MIDDAY_API_URL`, `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL`, `ALLOWED_API_ORIGINS`, `DATABASE_PRIMARY_URL`, `REDIS_URL`, `REDIS_QUEUE_URL`, `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWT_SECRET`, `MIDDAY_ENCRYPTION_KEY`, `FILE_KEY_SECRET`, `INVOICE_JWT_SECRET`, `INTERNAL_API_KEY` |
| Worker | `WORKER_ENV=production`, `API_INTERNAL_URL`, `DATABASE_PRIMARY_POOLER_URL` (or the supported `DATABASE_PRIMARY_URL` fallback), `REDIS_URL`, `REDIS_QUEUE_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `MIDDAY_ENCRYPTION_KEY`, `FILE_KEY_SECRET`, `INVOICE_JWT_SECRET`, `INTERNAL_API_KEY` |

Use a database application role with only the grants installed by the
migrations. Give the API the connection selected as `DATABASE_PRIMARY_URL`.
Give the worker the compatible pooler/session endpoint selected as
`DATABASE_PRIMARY_POOLER_URL`. Confirm the chosen PostgreSQL pool mode works
with the repository's `pg` client and stays below the provider's client and
backend connection limits. Migrations and logical backups require a separate
direct/session connection with broader rights; never run them through a
transaction pooler.

`REDIS_URL` is cache traffic and `REDIS_QUEUE_URL` is BullMQ traffic. They may
point to one Redis deployment for this narrow topology, but use independent
credentials or instances when the provider and budget allow. BullMQ requires a
persistent Redis protocol connection, persistence, and a no-eviction policy.

Generate application secrets with a cryptographically secure generator:

- `MIDDAY_ENCRYPTION_KEY`: exactly 32 random bytes encoded as 64 hexadecimal
  characters. Preserve it across releases; rotation without a data migration
  makes encrypted database values unreadable.
- `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: 32 random bytes encoded as base64,
  identical at dashboard build and runtime.
- `FILE_KEY_SECRET`, `INVOICE_JWT_SECRET`, and `INTERNAL_API_KEY`: independent,
  high-entropy values. Share a value between API and worker only where both
  services implement the same protocol.
- Supabase secret/service-role key, JWT material, database passwords, Redis
  credentials, and optional integration tokens: import from their owning
  systems and restrict them to the services that require them.

Keep all optional feature flags at the exact string `false` for the baseline:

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

For supported integrations, add one at a time with its callback domains,
least-privilege credentials, health check, data-flow review, and explicit
`true` flag. `MIDDAY_BILLING_ENABLED` is a compatibility setting only;
subscription billing remains hard-disabled in this fork regardless of its
value.

## Provisioning and rollout

1. Complete the operator worksheet. Create DNS zones, the private network,
   registry, secret store, monitoring, and an independent backup destination.
2. Provision the Supabase-compatible platform in the selected region. Set its
   Auth site URL and redirect allowlist to the final dashboard HTTPS origin.
   Configure email delivery before testing confirmation or password recovery.
3. Provision persistent Redis with authentication, TLS where required,
   persistence, and `noeviction`. Verify `PING` only from the private network.
4. Bootstrap a fresh Supabase target from the ordered `supabase/migrations/`
   artifacts, or follow the existing-database path in
   [the database runbook](database.md). Record the migration versions and
   source commit. Do not run the fresh baseline over an existing database.
5. Build, scan, push, and record the three image digests from the same commit.
   Confirm the dashboard's compiled public URLs before promotion.
6. Deploy API and worker with one replica each and no public worker route. Keep
   the external dashboard route closed until API and worker readiness succeeds.
7. Deploy the dashboard and open only the documented public routes. Run the
   acceptance checks below before directing normal traffic to it.
8. Capture a known-good deployment record: image digests, config revision,
   migration versions, non-secret feature flags, health evidence, backup ID,
   and rollback target.

For later releases, require backward-compatible database migrations and use
the order migration, API, worker, dashboard. Pause or drain the worker before a
release that changes queued job payloads. With one replica, schedule downtime
for any provider that cannot overlap old and new containers. Keep the Server
Actions key stable during overlap.

## Health checks and monitoring

Configure liveness and readiness as different signals:

| Component | Check | Meaning |
| --- | --- | --- |
| Dashboard | `GET /api/health` | Process/router liveness only; expect HTTP 200 and `{"status":"ok"}`. |
| API | `GET /health` | Process liveness only; expect HTTP 200. |
| API | `GET /health/ready` | Tier-1 PostgreSQL, cache Redis, queue Redis, and Supabase Auth readiness; expect HTTP 200. |
| API | `GET /health/dependencies` | Detailed enabled-dependency diagnostics. Restrict this route to operators because errors can reveal topology details. |
| Worker | `GET /health` | HTTP process liveness only; expect HTTP 200. |
| Worker | `GET /health/ready` | PostgreSQL, queue Redis, and Supabase Auth readiness; expect HTTP 200. |

Use the lightweight path for restart/liveness decisions. Use readiness to gate
traffic and promotion; restarting every container during a shared database or
Redis outage creates a restart storm. Start with a 10-second interval, a
3-second request timeout, and three consecutive failures, then tune from
observed startup behavior.

Also monitor PostgreSQL with `SELECT 1`, Redis with authenticated `PING`,
Supabase Auth through `/auth/v1/health`, and Storage with a scheduled upload,
download, and delete of a non-customer sentinel object. A successful worker
HTTP check does not prove job execution, so enqueue a harmless synthetic job or
monitor queue completion, failed counts, and oldest-job age.

## Backup and recovery

Backups must cover four different kinds of state:

1. **PostgreSQL, including Auth and Storage metadata.** Enable provider PITR or
   snapshots if the selected plan offers them. Also create an encrypted,
   portable logical archive with `scripts/db-backup.sh` using a direct/session
   libpq service and copy the archive plus checksum to independent storage.
2. **Storage object bytes.** Snapshot, replicate, or export the underlying
   buckets separately. A PostgreSQL dump includes object metadata, not bytes.
   Preserve bucket names, object keys, and content types.
3. **Redis queue state.** Enable AOF/snapshots according to the chosen RPO.
   Cache keys are disposable, but BullMQ jobs are not necessarily disposable
   when both URLs share the instance. Document whether recovery should replay,
   discard, or reconcile jobs to avoid duplicate external side effects.
4. **Configuration.** Preserve encrypted copies of Supabase configuration,
   Auth/JWT material, application secrets, DNS records, image digests,
   migration versions, and the deployed commit. Do not put secret values in
   Git or backup logs.

Coordinate PostgreSQL and Storage recovery points. For the strongest
consistency available in this single-region design, close public writes, pause
the worker, wait for active uploads/jobs, back up PostgreSQL, then snapshot the
object store before reopening writes. Follow
[the database backup and restore runbook](database.md), including a restore to
an isolated target and an application-level validation. A backup is not
accepted until a scheduled restore drill meets the operator's RPO/RTO.

## Rollback

Before every rollout, retain the previous image digests and config revision,
confirm a recent backup, and classify the database and queue changes as
backward-compatible or irreversible.

1. Close or limit public writes and pause the worker if data or job contracts
   may be incompatible.
2. Restore the previous dashboard, API, and worker image digests and their
   matching non-secret configuration. Keep shared cryptographic keys unchanged.
3. Re-run liveness, readiness, authentication, Storage, and queue checks before
   reopening traffic.
4. Do not automatically reverse a schema migration. Roll application images
   back only when the previous release supports the current schema. Otherwise
   execute a separately reviewed forward fix or the database/Storage recovery
   procedure with writes stopped.
5. Reconcile queued and in-flight jobs before resuming the worker. Retrying an
   email, payment, export, or webhook job can have an external side effect.

Restore PostgreSQL, Storage, or Redis only for a declared recovery event, not
as a routine application rollback. Record the incident timeline and the exact
recovery point used.

## Deployment acceptance

The operator should mark each item with evidence before declaring production
ready:

- [ ] Provider, exact region, domains, budget, availability, RPO/RTO, owners,
  and credential inventory are approved.
- [ ] Dashboard, API, and Supabase use valid HTTPS; only those endpoints are
  public. Worker, Workbench, Redis, PostgreSQL, and object storage have no
  public ingress.
- [ ] All three immutable image digests come from one reviewed commit; build
  logs and image provenance contain no secret values.
- [ ] Dashboard browser assets contain the intended production public origins
  and publishable key, not localhost, placeholders, or another environment.
- [ ] Runtime secrets come from the secret store, service access is least-
  privilege, and optional flags remain exact-false unless separately accepted.
- [ ] Dashboard, API, and worker liveness pass; both readiness endpoints pass;
  alerts and log retention are active.
- [ ] A user can sign up, confirm email, sign in/out, create a team, and cannot
  access a second team's rows or private Storage objects.
- [ ] A private vault object can be uploaded, downloaded, and deleted through
  the application; the object bytes and metadata agree.
- [ ] A manual transaction import and a background export complete through the
  worker; failed-job count and oldest-job age return to normal.
- [ ] With optional flags false, logs and egress monitoring show no attempted
  calls to disabled banking, AI, accounting, inbox, bot, or billing providers.
- [ ] PostgreSQL and Storage backups complete, Redis persistence is verified,
  backup copies exist outside the primary failure domain, and an isolated
  restore drill has succeeded.
- [ ] The previous image digests and configuration can be selected, and a
  rollback rehearsal has passed without reversing an incompatible migration.
- [ ] Resource, error-rate, queue, disk, backup, certificate-expiry, and budget
  alerts reach the named operator.

If any checkbox fails, keep the deployment private or in staging and record the
blocker rather than accepting it by assumption.
