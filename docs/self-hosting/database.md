# Self-hosted database backup and recovery

This runbook covers the PostgreSQL part of a Midday deployment and the
separate handling required for Supabase Auth and Storage. Test the complete
procedure against a disposable environment before relying on it for production
recovery.

## What is versioned and what is backed up

The repository's database schema, migrations, authorization policies, Auth
hooks, and storage configuration are the reproducible definition of a clean
deployment. A logical database backup preserves the deployment's PostgreSQL
schema and data at a point in time. It is not a replacement for the versioned
bootstrap artifacts.

`scripts/db-backup.sh` creates a PostgreSQL custom-format archive. It omits
object ownership so that a compatible deployment role can restore it, but it
retains grants and policies. The companion SHA-256 file detects incomplete or
accidentally altered archives; protect the checksum independently if tamper
evidence is required.

The database archive includes:

- application schemas and rows;
- Supabase Auth and Storage **database rows**, if the database role can read
  those schemas;
- functions, triggers, row-level policies, and grants visible to `pg_dump`.

It does not include:

- file bytes stored by Supabase Storage or another object store;
- environment secrets, JWT signing material, or provider credentials;
- Redis queues, transient worker state, or third-party provider data;
- database-level roles and role passwords.

Keep an encrypted, access-controlled copy of deployment configuration alongside
the recovery plan. In particular, rotating `MIDDAY_ENCRYPTION_KEY` without a
data migration makes encrypted database values unreadable. JWT and Supabase
secrets also need an intentional rotation or preservation plan.

## Bootstrap a fresh Supabase database

The root [`supabase/`](../../supabase) directory is the clean-install contract.
Its migrations run in this order:

1. `20260810000000_application_schema.sql` creates the application baseline;
2. `20260810010000_authorization_boundary.sql` applies the hardened grants and
   row-level policies mirrored from `packages/db/migrations/0039_*`;
3. `20260810020000_auth_storage.sql` installs the Auth profile trigger, Storage
   buckets and policies, vault-to-document triggers, and optional Realtime
   publication members.

These migrations expect a Supabase platform database. Auth, Storage, their
schemas, and Supabase roles must exist first; a bare PostgreSQL server is only a
test substrate. For a disposable local stack, run:

```bash
bun run supabase start
bun run supabase db reset
export PGSERVICE='midday-local'
psql -v ON_ERROR_STOP=1 --file=supabase/tests/application_schema.sql
psql -v ON_ERROR_STOP=1 --file=supabase/tests/auth_storage.sql
```

`bun run supabase db reset` destroys and rebuilds the local database. Never
point it at a database containing data. Configure `midday-local` as a
restrictive libpq service using the pattern below. The SQL tests also insert
fixture rows inside transactions and are intended only for a disposable target.

For a new managed Supabase project, link the project, review the target, and use
`bun run supabase db push`. For a new fully self-hosted stack, start the
platform first, then run `bun run supabase migration up` using the deployment's
supported direct connection configuration. Do not use a transaction-pooler URL
for migrations.
If the installed CLI requires `--db-url`, remember that an embedded password can
be visible in process arguments; use a short-lived credential and run from a
trusted host. Record the repository commit and successful migration versions in
either case.

The root baseline is **fresh-target only**. On an existing Midday database, do
not run `20260810000000_application_schema.sql` and do not let `db push` infer
that it is pending. Apply `packages/db/migrations/0039_harden_team_authorization.sql`
through the existing application migration process, then apply only
`20260810020000_auth_storage.sql` after review. Reconcile the Supabase migration
history before returning to `db push`; never mark a migration applied merely to
silence a failed deployment.

Before applying `20260810020000_auth_storage.sql` to an existing project, audit
`storage.objects` policies. The migration owns exactly the 12 policies whose
names start with the three Midday prefixes shown below; it refuses to continue
when any other policy exists and reports every unknown name. It never deletes an
unknown policy. Pause uploads for the migration window: the audit and replacement
hold an access-exclusive lock on `storage.objects` and fail after 10 seconds
rather than waiting indefinitely. Review each returned rule and either preserve
the integration by moving it to a separate deployment or deliberately
remove/rename it before retrying:

```sql
WITH expected(policyname) AS (
  VALUES
    ('midday vault members select'),
    ('midday vault members insert'),
    ('midday vault members update'),
    ('midday vault members delete'),
    ('midday avatar owners and members select'),
    ('midday avatar owners and members insert'),
    ('midday avatar owners and members update'),
    ('midday avatar owners and members delete'),
    ('midday app owners select'),
    ('midday app owners insert'),
    ('midday app owners update'),
    ('midday app owners delete')
)
SELECT policy.policyname, policy.cmd, policy.roles,
       policy.qual, policy.with_check
FROM pg_catalog.pg_policies AS policy
LEFT JOIN expected USING (policyname)
WHERE policy.schemaname = 'storage'
  AND policy.tablename = 'objects'
  AND expected.policyname IS NULL
ORDER BY policy.policyname;
```

Audit existing Midday object names too. Literal percent signs such as
`Q3 100%.pdf` and unambiguous encodings such as `%20` remain valid. Encoded
slashes/backslashes/control characters, nested `%25` encoding, encoded `.` or
`..` segments, direct traversal/control characters, and the byte limits below
are rejected. The migration performs the same check transactionally and aborts
with the first 20 unsafe examples rather than stranding them behind new RLS:

```sql
WITH object_segments AS (
  SELECT object.bucket_id, object.name, path.segment
  FROM storage.objects AS object
  CROSS JOIN LATERAL unnest(string_to_array(object.name, '/')) AS path(segment)
  WHERE object.bucket_id IN ('vault', 'avatars', 'apps')
)
SELECT DISTINCT bucket_id, name
FROM object_segments
WHERE name = ''
   OR octet_length(name) > 4096
   OR position(E'\\' IN name) > 0
   OR name ~ '[[:cntrl:]]'
   OR name ~* '%(25|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)'
   OR name ~* '%c2%(8[0-9a-f]|9[0-9a-f])'
   OR segment = ''
   OR segment IN ('.', '..')
   OR regexp_replace(segment, '%2e', '.', 'gi') IN ('.', '..')
   OR octet_length(segment) > 1024
ORDER BY bucket_id, name;
```

The migration creates a private `vault` bucket and public-read `avatars` and
`apps` buckets. Browser writes remain protected by team-scoped Storage RLS, and
object keys must begin with the authorized user or team UUID as appropriate.
The Auth trigger creates only `public.users`; team creation stays in the API's
transactional onboarding path.

At minimum, the dashboard deployment needs these values with origins matching
the deployed services:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://supabase.example.com
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
SUPABASE_SECRET_KEY=...
NEXT_PUBLIC_URL=https://app.example.com
NEXT_PUBLIC_API_URL=https://api.example.com
```

Keep secret keys server-only. Configure Auth site and redirect URLs for the
dashboard origin before testing email or OAuth login. Database migrations and
logical backups preserve Storage metadata, not object bytes; replicate or back
up the underlying object store separately.

## Deployment assumptions

### Managed Supabase

Use the provider's physical/PITR backup as the primary database recovery
mechanism when the selected plan supports it. The logical backup below remains
useful as a portable, independently tested copy. Confirm that the connection
role can dump `auth` and `storage`; a restricted pooler connection may not be
sufficient.

Back up every required Storage bucket through the provider API or an object
store replication/export mechanism. Restoring only the `storage` schema
restores metadata, not the objects it describes.

### Fully self-hosted Supabase-compatible stack

Back up PostgreSQL and the object-storage volume or bucket separately. Preserve
the Supabase service configuration and role definitions outside the database.
For a cross-system consistent recovery point, stop dashboard/API/worker writes,
wait for active uploads and jobs to finish, take the database backup, and then
snapshot or synchronize the object store before accepting writes again.

The restore target must have compatible PostgreSQL roles and extensions. Create
those prerequisites from the versioned bootstrap artifacts before restoring.
Use the same PostgreSQL major version for a drill; upgrades should follow a
separately tested PostgreSQL upgrade procedure.

## Create a database backup

Requirements:

- `pg_dump`, `pg_restore`, and `sha256sum` are installed;
- the PostgreSQL client major version is the same as or newer than the server;
- a libpq service or discrete `PG*` variables select a direct/session connection
  with sufficient read access, not a transaction-pooler endpoint;
- the destination directory is on encrypted storage with restricted access.

Do not pass a connection URI containing a password. Command arguments can be
visible to other processes on the host. Prefer a restrictive libpq service and
password file. The operator scripts intentionally use `PGSERVICE`/`PG*` rather
than the application's `DATABASE_URL`. For example:

```ini
# ~/.pg_service.conf (chmod 600)
[midday-backup]
host=db.example
port=5432
dbname=midday
user=backup_user
sslmode=verify-full
passfile=/secure/config/midday.pgpass

[midday-restore]
host=restore-db.example
port=5432
dbname=midday_restore
user=restore_user
sslmode=verify-full
passfile=/secure/config/midday-restore.pgpass
```

The password file uses libpq's `host:port:database:user:password` format and
must also be readable only by its owner. Then run:

```bash
export PGSERVICE='midday-backup'
bash scripts/db-backup.sh /secure/backups/midday-2026-08-10.dump
```

The script refuses to overwrite an archive or checksum. Copy both files to
independent storage:

```text
midday-2026-08-10.dump
midday-2026-08-10.dump.sha256
```

Treat both the archive and its logs as sensitive. The archive contains customer
and authentication data even though the connection password is not embedded in
the file.

## Restore a database

Restore into a newly provisioned, isolated database first. Do not point running
applications or workers at it until verification is complete.

The restore script is destructive: it uses `pg_restore --clean` to replace
archived objects already present in the target. It does not remove unrelated
objects, which is another reason to restore into a newly provisioned database.
It refuses the `postgres`, `template0`, and `template1` maintenance databases,
and requires `RESTORE_CONFIRM` to equal the target's actual database name.

```bash
export PGSERVICE='midday-restore'
export RESTORE_CONFIRM='midday_restore'
bash scripts/db-restore.sh /secure/backups/midday-2026-08-10.dump
```

The restore runs in one transaction and stops on the first SQL error. The
archive's adjacent `.sha256` file is mandatory and is verified before any
database change.

After the archive is restored, apply any newer ordered repository migrations.
Do not run an older migration set over a newer backup. Record the deployed Git
commit with each backup so the matching bootstrap artifacts are unambiguous.

## Restore Storage and validate the application

Restore object bytes to the same bucket names and object keys referenced by the
database. Preserve content types where the backend requires them. Keep public
access disabled while validating.

At minimum, verify:

1. the expected migration/version marker and row counts;
2. an existing user can authenticate and is attached to the expected team;
3. a new user can sign up and create a team;
4. an existing document can be downloaded and a new document can be uploaded;
5. team isolation and row-level authorization checks still pass;
6. API and worker health checks succeed before background processing resumes.

If database and object-store snapshots were not taken under a write pause,
reconcile missing objects and orphaned metadata before enabling uploads.

## Automated clean-bootstrap and restore drill

The `database-bootstrap` CI job starts an empty, digest-pinned PG14+pgvector
service with no repository secrets. It then:

1. independently validates the Drizzle schema projection and database E2E
   suite against an empty database;
2. discards that database, creates another empty database, and applies the
   platform test fixture plus all root Supabase migrations in filename order;
3. runs application-schema contracts and adversarial Auth/Storage SQL
   assertions;
4. runs the database E2E suite against the actual ordered baseline;
5. creates and restores a custom-format backup into a second empty database;
6. compares schema dumps, verifies a known data marker, and runs the same E2E
   suite against the restored database.

The helper requires the resolved source to match an explicit dedicated
`midday_*test` name and accepts only a dedicated `midday_*restore_test` restore
name. It is intended for disposable CI databases, not an operator restore.
Likewise, `supabase/tests/minimal_platform.sql` is a test-only stand-in for
Supabase-owned objects and must never be applied to a deployment.

Run the same drill locally with the test Compose service:

```bash
docker compose -f docker-compose.test.yml up -d --wait
export TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5433/midday_test'
export RESTORE_TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5433/midday_restore_test'
export SOURCE_TEST_DATABASE_NAME='midday_test'
export RESTORE_TEST_DATABASE_NAME='midday_restore_test'
export PGHOST='localhost'
export PGPORT='5433'
export PGUSER='postgres'
export PGPASSWORD='postgres'
export PGDATABASE='midday_test'
bun run --cwd packages/db test:e2e:setup
bun run --cwd packages/db test:e2e

# Recreate the disposable DB, then test the real ordered migration artifacts.
PGDATABASE='postgres' dropdb --if-exists midday_test
PGDATABASE='postgres' createdb --template=template0 midday_test
psql --no-psqlrc --set=ON_ERROR_STOP=1 \
  --file=supabase/tests/minimal_platform.sql
for migration in supabase/migrations/*.sql; do
  psql --no-psqlrc --set=ON_ERROR_STOP=1 --file="$migration"
done
psql --no-psqlrc --set=ON_ERROR_STOP=1 \
  --file=supabase/tests/application_schema.sql
psql --no-psqlrc --set=ON_ERROR_STOP=1 \
  --file=supabase/tests/auth_storage.sql
bun run --cwd packages/db test:e2e

bash scripts/verify-db-backup-restore.sh
TEST_DATABASE_URL="$RESTORE_TEST_DATABASE_URL" bun run --cwd packages/db test:e2e
```

Run a recovery drill on a schedule and after material schema, Auth, Storage, or
PostgreSQL-version changes. A backup that has never been restored is unverified.
