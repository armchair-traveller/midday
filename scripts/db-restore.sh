#!/usr/bin/env bash

set -Eeuo pipefail

usage() {
  cat <<'EOF'
Usage:
  PGSERVICE=midday-restore RESTORE_CONFIRM=database_name \
    scripts/db-restore.sh ARCHIVE.dump

Alternatively set PGHOST, PGPORT, PGUSER, PGDATABASE, and a secure password
source supported by libpq. A connection URI is intentionally not accepted.

The target database must already exist and should be empty. The adjacent
ARCHIVE.dump.sha256 file is required. Archived objects are restored in a single
transaction. RESTORE_CONFIRM must exactly match current_database().
EOF
}

if [[ ${1:-} == "-h" || ${1:-} == "--help" ]]; then
  usage
  exit 0
fi

if [[ $# -ne 1 ]]; then
  usage >&2
  exit 64
fi

if [[ -z ${PGSERVICE:-} && -z ${PGDATABASE:-} ]]; then
  echo "PGSERVICE or PGDATABASE is required" >&2
  exit 64
fi

if [[ ${PGDATABASE:-} =~ ^postgres(ql)?:// ]]; then
  echo "Use a libpq service or discrete PG* variables, not a URI in PGDATABASE" >&2
  exit 64
fi

if [[ -z ${RESTORE_CONFIRM:-} ]]; then
  echo "RESTORE_CONFIRM is required" >&2
  exit 64
fi

for command_name in pg_restore psql sha256sum; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command not found: $command_name" >&2
    exit 69
  fi
done

archive_path=$1
checksum_path="${archive_path}.sha256"

if [[ ! -r $archive_path ]]; then
  echo "Backup archive is not readable: $archive_path" >&2
  exit 66
fi

if [[ ! -r $checksum_path ]]; then
  echo "Backup checksum is required: $checksum_path" >&2
  exit 66
fi

expected_hash=$(awk 'NR == 1 { print $1 }' "$checksum_path")
if [[ ! $expected_hash =~ ^[[:xdigit:]]{64}$ ]]; then
  echo "Invalid checksum file: $checksum_path" >&2
  exit 65
fi

actual_hash=$(sha256sum "$archive_path" | awk '{print $1}')
if [[ $actual_hash != "$expected_hash" ]]; then
  echo "Backup checksum verification failed: $archive_path" >&2
  exit 65
fi

pg_restore --list "$archive_path" >/dev/null

target_database=$(psql --no-psqlrc --tuples-only \
  --no-align --command='SELECT current_database()')

case $target_database in
  postgres | template0 | template1)
    echo "Refusing to restore over maintenance database: $target_database" >&2
    exit 77
    ;;
esac

if [[ $RESTORE_CONFIRM != "$target_database" ]]; then
  echo "RESTORE_CONFIRM does not match target database '$target_database'" >&2
  exit 77
fi

echo "Replacing database objects in '$target_database' from $archive_path"
# pg_restore needs --dbname to enter restore mode. An empty value makes libpq
# resolve the connection exclusively from PGSERVICE or PG* environment values,
# keeping credentials out of the process argument list.
pg_restore \
  --clean \
  --if-exists \
  --no-owner \
  --exit-on-error \
  --single-transaction \
  --dbname='' \
  "$archive_path"

echo "Database restore completed: $target_database"
