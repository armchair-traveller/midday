#!/usr/bin/env bash

set -Eeuo pipefail

usage() {
  cat <<'EOF'
Usage: PGSERVICE=midday-backup scripts/db-backup.sh ARCHIVE.dump

Alternatively set PGHOST, PGPORT, PGUSER, PGDATABASE, and a secure password
source supported by libpq. A connection URI is intentionally not accepted.

Create a PostgreSQL custom-format logical backup and ARCHIVE.dump.sha256.
The destination must not already exist.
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

for command_name in pg_dump pg_restore sha256sum; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command not found: $command_name" >&2
    exit 69
  fi
done

archive_path=$1
checksum_path="${archive_path}.sha256"

if [[ -e $archive_path || -e $checksum_path ]]; then
  echo "Refusing to overwrite an existing backup: $archive_path" >&2
  exit 73
fi

archive_dir=$(dirname -- "$archive_path")
archive_name=$(basename -- "$archive_path")
umask 077
mkdir -p -- "$archive_dir"

temporary_archive=$(mktemp "$archive_dir/.${archive_name}.partial.XXXXXX")
temporary_checksum="${temporary_archive}.sha256"

cleanup() {
  rm -f -- "$temporary_archive" "$temporary_checksum"
}
trap cleanup EXIT

pg_dump \
  --format=custom \
  --compress=9 \
  --no-owner \
  --file="$temporary_archive"

# Fail before publishing the archive if its table of contents is unreadable.
pg_restore --list "$temporary_archive" >/dev/null

archive_hash=$(sha256sum "$temporary_archive" | awk '{print $1}')
printf '%s  %s\n' "$archive_hash" "$archive_name" >"$temporary_checksum"

mv -- "$temporary_archive" "$archive_path"
mv -- "$temporary_checksum" "$checksum_path"
trap - EXIT

echo "Database backup written to $archive_path"
echo "Checksum written to $checksum_path"
