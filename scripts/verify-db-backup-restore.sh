#!/usr/bin/env bash

set -Eeuo pipefail

if [[ -n ${PGSERVICE:-} ]]; then
  echo "The CI verifier requires discrete PG* variables, not PGSERVICE" >&2
  exit 64
fi

if [[ -z ${PGDATABASE:-} ]]; then
  echo "PGDATABASE is required" >&2
  exit 64
fi

if [[ ${PGDATABASE:-} =~ ^postgres(ql)?:// ]]; then
  echo "PGDATABASE must be a database name, not a connection URI" >&2
  exit 64
fi

if [[ -z ${SOURCE_TEST_DATABASE_NAME:-} ]]; then
  echo "SOURCE_TEST_DATABASE_NAME is required" >&2
  exit 64
fi

if [[ ! $SOURCE_TEST_DATABASE_NAME =~ ^midday_[a-z0-9_]*test$ ]]; then
  echo "SOURCE_TEST_DATABASE_NAME must be a dedicated midday_*test database" >&2
  exit 64
fi

if [[ -z ${RESTORE_TEST_DATABASE_NAME:-} ]]; then
  echo "RESTORE_TEST_DATABASE_NAME is required" >&2
  exit 64
fi

if [[ ! $RESTORE_TEST_DATABASE_NAME =~ ^midday_[a-z0-9_]*restore_test$ ]]; then
  echo "RESTORE_TEST_DATABASE_NAME must be a dedicated midday_*restore_test database" >&2
  exit 64
fi

for command_name in diff pg_dump psql sed; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command not found: $command_name" >&2
    exit 69
  fi
done

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/midday-backup-restore.XXXXXX")
archive_path="$work_dir/midday.dump"
source_schema="$work_dir/source-schema.sql"
restored_schema="$work_dir/restored-schema.sql"

cleanup() {
  rm -rf -- "$work_dir"
}
trap cleanup EXIT

# A service name must never make a URI-shaped PGDATABASE acceptable: libpq can
# merge environment and service settings, which could put a password at risk.
set +e
PGSERVICE=uri_guard \
PGDATABASE='postgresql://user:password@example.invalid/database' \
  bash "$script_dir/db-backup.sh" "$work_dir/uri-guard.dump" \
  >/dev/null 2>&1
backup_uri_guard_status=$?
PGSERVICE=uri_guard \
PGDATABASE='postgres://user:password@example.invalid/database' \
RESTORE_CONFIRM=database \
  bash "$script_dir/db-restore.sh" "$work_dir/uri-guard.dump" \
  >/dev/null 2>&1
restore_uri_guard_status=$?
set -e

if [[ $backup_uri_guard_status -ne 64 || $restore_uri_guard_status -ne 64 ]]; then
  echo "Database tools accepted a URI-shaped PGDATABASE" >&2
  exit 1
fi

source_database=$(psql --no-psqlrc --tuples-only --no-align \
  --command='SELECT current_database()')

if [[ $source_database != "$SOURCE_TEST_DATABASE_NAME" ]]; then
  echo "Source PG* settings resolved to unexpected database '$source_database'" >&2
  exit 64
fi

if [[ $source_database == "$RESTORE_TEST_DATABASE_NAME" ]]; then
  echo "Source and restore-test databases must be different" >&2
  exit 64
fi

# Add a deterministic data marker so the drill verifies rows as well as schema.
psql --no-psqlrc --set=ON_ERROR_STOP=1 <<'SQL'
CREATE SCHEMA IF NOT EXISTS backup_verification;
CREATE TABLE IF NOT EXISTS backup_verification.marker (
  id integer PRIMARY KEY,
  value text NOT NULL
);
TRUNCATE backup_verification.marker;
INSERT INTO backup_verification.marker (id, value)
VALUES (1, 'midday-backup-restore-ok');
SQL

bash "$script_dir/db-backup.sh" "$archive_path"

# This verifier is intentionally limited to a predictably named disposable DB.
# It is used only inside the ephemeral CI PostgreSQL service.
psql --no-psqlrc --set=ON_ERROR_STOP=1 \
  --set=restore_database="$RESTORE_TEST_DATABASE_NAME" <<'SQL'
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = :'restore_database'
  AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS :"restore_database";
CREATE DATABASE :"restore_database" TEMPLATE template0;
SQL

restored_database=$(PGDATABASE=$RESTORE_TEST_DATABASE_NAME psql --no-psqlrc \
  --tuples-only --no-align --command='SELECT current_database()')
if [[ $restored_database != "$RESTORE_TEST_DATABASE_NAME" ]]; then
  echo "Restore PG* settings resolved to unexpected database '$restored_database'" >&2
  exit 64
fi

PGDATABASE=$RESTORE_TEST_DATABASE_NAME \
  RESTORE_CONFIRM=$RESTORE_TEST_DATABASE_NAME \
  bash "$script_dir/db-restore.sh" "$archive_path"

marker_value=$(PGDATABASE=$RESTORE_TEST_DATABASE_NAME psql --no-psqlrc \
  --tuples-only --no-align \
  --command='SELECT value FROM backup_verification.marker WHERE id = 1')
if [[ $marker_value != "midday-backup-restore-ok" ]]; then
  echo "Restored data marker did not match" >&2
  exit 1
fi

# PostgreSQL emits a random psql \restrict key in plain-text dumps. Remove only
# those wrapper lines so otherwise byte-identical schemas compare deterministically.
pg_dump --schema-only --no-owner \
  | sed '/^\\restrict /d; /^\\unrestrict /d' >"$source_schema"
PGDATABASE=$RESTORE_TEST_DATABASE_NAME pg_dump --schema-only --no-owner \
  | sed '/^\\restrict /d; /^\\unrestrict /d' >"$restored_schema"

diff --unified "$source_schema" "$restored_schema"

echo "Backup/restore verification passed for $RESTORE_TEST_DATABASE_NAME"
