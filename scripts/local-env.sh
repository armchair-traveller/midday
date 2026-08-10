#!/usr/bin/env bash

# Never allow caller-provided xtrace settings to expose generated credentials.
set +x
set -Eeuo pipefail
IFS=$'\n\t'

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd -- "$script_dir/.." && pwd)

dashboard_template="apps/dashboard/.env.local.example"
api_template="apps/api/.env.local.example"
worker_template="apps/worker/.env.local.example"

dashboard_target="apps/dashboard/.env.local"
api_target="apps/api/.env.local"
worker_target="apps/worker/.env.local"

templates=("$dashboard_template" "$api_template" "$worker_template")
targets=("$dashboard_target" "$api_target" "$worker_target")

feature_flags=(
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
)

temporary_files=()
published_files=()
status_dir=""
status_file=""
publish_complete=false
status_loaded=false
supabase_cli=""

usage() {
  cat <<'EOF'
Usage: bash scripts/local-env.sh COMMAND

Commands:
  init       Create app-local .env.local files from the running local Supabase
             stack. Refuses to overwrite any existing file.
  validate   Validate required values, local-only endpoints, secure file modes,
             live Supabase values, and fail-closed optional integrations.
  help       Show this help.

The command never prints secret values. Run it from a clean shell after
`supabase start` and `supabase db reset`.
EOF
}

die() {
  echo "local-env: $*" >&2
  exit 1
}

cleanup() {
  local exit_status=$?
  local path

  if [[ $publish_complete != true ]]; then
    for path in "${published_files[@]:-}"; do
      if [[ -n $path ]]; then
        rm -f "$repo_root/$path"
      fi
    done
  fi

  for path in "${temporary_files[@]:-}"; do
    if [[ -n $path ]]; then
      rm -f "$path"
    fi
  done

  if [[ -n $status_dir && -d $status_dir ]]; then
    rm -rf "$status_dir"
  fi

  return "$exit_status"
}
trap cleanup EXIT

require_command() {
  local command_name=$1
  if ! command -v "$command_name" >/dev/null 2>&1; then
    die "required command not found: $command_name"
  fi
}

resolve_supabase_cli() {
  if command -v supabase >/dev/null 2>&1; then
    supabase_cli=$(command -v supabase)
    return
  fi

  if [[ -x "$repo_root/node_modules/.bin/supabase" ]]; then
    supabase_cli="$repo_root/node_modules/.bin/supabase"
    return
  fi

  die "required command not found: supabase (run bun install --frozen-lockfile)"
}

check_repository_contract() {
  local path

  [[ -d "$repo_root/.git" ]] || die "repository root could not be resolved"
  [[ -f "$repo_root/supabase/config.toml" ]] ||
    die "supabase/config.toml is missing"

  for path in "${templates[@]}"; do
    [[ -f "$repo_root/$path" && ! -L "$repo_root/$path" ]] ||
      die "required local template is missing or is a symlink: $path"
  done
}

check_conflicting_env_files() {
  # Next.js gives this file precedence over .env.local in development. Bun does
  # not load the compound name, so this conflict is dashboard-specific.
  if [[ -e "$repo_root/apps/dashboard/.env.development.local" ||
    -L "$repo_root/apps/dashboard/.env.development.local" ]]; then
    die "apps/dashboard/.env.development.local would override the generated dashboard environment"
  fi
}

check_shell_overrides() {
  local key
  local keys=(
    NEXT_PUBLIC_SUPABASE_URL
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    SUPABASE_URL
    SUPABASE_SECRET_KEY
    SUPABASE_JWT_SECRET
    DATABASE_PRIMARY_URL
    DATABASE_PRIMARY_POOLER_URL
    REDIS_URL
    REDIS_QUEUE_URL
    MIDDAY_ENCRYPTION_KEY
    FILE_KEY_SECRET
    INVOICE_JWT_SECRET
    INTERNAL_API_KEY
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
    MIDDAY_BIND_HOST
  )

  for key in "${feature_flags[@]}"; do
    keys+=("$key")
  done

  for key in "${keys[@]}"; do
    if printenv "$key" >/dev/null 2>&1; then
      die "shell variable $key would override the app-local environment; unset it and retry"
    fi
  done
}

# Read a dotenv assignment without evaluating shell syntax. On success the
# value is returned in ENV_VALUE; secret material is never written to stdout.
read_assignment() {
  local file=$1
  local key=$2
  local count
  local line
  local value

  count=$(awk -F= -v key="$key" '$1 == key { count++ } END { print count + 0 }' "$file")
  if [[ $count -eq 0 ]]; then
    return 1
  fi
  if [[ $count -ne 1 ]]; then
    die "duplicate assignment for $key in ${file#"$repo_root/"}"
  fi

  line=$(awk -F= -v key="$key" '$1 == key { print; exit }' "$file")
  value=${line#*=}

  case $value in
    \"*\")
      value=${value#\"}
      value=${value%\"}
      ;;
    \'*\')
      value=${value#\'}
      value=${value%\'}
      ;;
  esac

  ENV_VALUE=$value
}

status_value_any() {
  local label=$1
  shift
  local key

  for key in "$@"; do
    if read_assignment "$status_file" "$key" && [[ -n $ENV_VALUE ]]; then
      STATUS_VALUE=$ENV_VALUE
      return 0
    fi
  done

  die "Supabase status did not provide $label"
}

assert_safe_status_value() {
  local label=$1
  local value=$2

  if [[ -z $value || $value == *$'\n'* || $value == *$'\r'* ||
    $value == *$'\t'* || $value == *" "* || $value == *"'"* ||
    $value == *'"'* || $value == *'$'* || $value == *'`'* ||
    $value == *'\\'* || $value == *'#'* ]]; then
    die "Supabase status returned an unsafe $label value"
  fi
}

load_supabase_status() {
  local status_error

  if [[ $status_loaded == true ]]; then
    return
  fi

  resolve_supabase_cli
  status_dir=$(mktemp -d "${TMPDIR:-/tmp}/midday-local-env.XXXXXX")
  chmod 700 "$status_dir"
  status_file="$status_dir/status.env"
  status_error="$status_dir/status.stderr"
  : >"$status_file"
  : >"$status_error"
  chmod 600 "$status_file" "$status_error"

  if ! (cd "$repo_root" && "$supabase_cli" status -o env) \
    >"$status_file" 2>"$status_error"; then
    die "local Supabase status is unavailable; start the stack before retrying"
  fi

  status_value_any "API URL" API_URL SUPABASE_URL
  STATUS_API_URL=$STATUS_VALUE
  status_value_any "publishable/anon key" PUBLISHABLE_KEY ANON_KEY
  STATUS_PUBLISHABLE_KEY=$STATUS_VALUE
  status_value_any "secret/service-role key" SECRET_KEY SERVICE_ROLE_KEY
  STATUS_SECRET_KEY=$STATUS_VALUE
  status_value_any "JWT secret" JWT_SECRET
  STATUS_JWT_SECRET=$STATUS_VALUE
  status_value_any "database URL" DB_URL DATABASE_URL
  STATUS_DATABASE_URL=$STATUS_VALUE

  assert_safe_status_value "API URL" "$STATUS_API_URL"
  assert_safe_status_value "publishable key" "$STATUS_PUBLISHABLE_KEY"
  assert_safe_status_value "secret key" "$STATUS_SECRET_KEY"
  assert_safe_status_value "JWT secret" "$STATUS_JWT_SECRET"
  assert_safe_status_value "database URL" "$STATUS_DATABASE_URL"

  case $STATUS_API_URL in
    http://127.0.0.1:* | http://localhost:*) ;;
    *) die "Supabase API URL is not loopback-only" ;;
  esac

  case $STATUS_DATABASE_URL in
    postgres://*@127.0.0.1:* | postgresql://*@127.0.0.1:* | \
      postgres://*@localhost:* | postgresql://*@localhost:*) ;;
    *) die "Supabase database URL is not loopback-only" ;;
  esac

  status_loaded=true
}

render_template() {
  local template=$1
  local output=$2
  local line
  local key

  while IFS= read -r line || [[ -n $line ]]; do
    case $line in
      *=__SUPABASE_URL__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$STATUS_API_URL" >>"$output"
        ;;
      *=__SUPABASE_PUBLISHABLE_KEY__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$STATUS_PUBLISHABLE_KEY" >>"$output"
        ;;
      *=__SUPABASE_SECRET_KEY__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$STATUS_SECRET_KEY" >>"$output"
        ;;
      *=__SUPABASE_JWT_SECRET__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$STATUS_JWT_SECRET" >>"$output"
        ;;
      *=__DATABASE_URL__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$STATUS_DATABASE_URL" >>"$output"
        ;;
      *=__MIDDAY_ENCRYPTION_KEY__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$generated_encryption_key" >>"$output"
        ;;
      *=__FILE_KEY_SECRET__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$generated_file_key_secret" >>"$output"
        ;;
      *=__INVOICE_JWT_SECRET__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$generated_invoice_jwt_secret" >>"$output"
        ;;
      *=__INTERNAL_API_KEY__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$generated_internal_api_key" >>"$output"
        ;;
      *=__NEXT_SERVER_ACTIONS_ENCRYPTION_KEY__)
        key=${line%%=*}
        printf '%s=%s\n' "$key" "$generated_server_actions_key" >>"$output"
        ;;
      *__[A-Z0-9_]*__*)
        die "unknown placeholder in ${template#"$repo_root/"}"
        ;;
      *)
        printf '%s\n' "$line" >>"$output"
        ;;
    esac
  done <"$template"
}

file_mode() {
  local file=$1

  if FILE_MODE=$(stat -c '%a' "$file" 2>/dev/null); then
    return
  fi
  if FILE_MODE=$(stat -f '%Lp' "$file" 2>/dev/null); then
    return
  fi
  die "could not inspect file mode for ${file#"$repo_root/"}"
}

validate_file_basics() {
  local relative=$1
  local file="$repo_root/$relative"
  local duplicate_keys
  local numeric_mode

  [[ -f $file && ! -L $file ]] ||
    die "required environment file is missing or is a symlink: $relative"

  if grep -Eq '__[A-Z0-9_]+__' "$file"; then
    die "unresolved placeholder in $relative"
  fi

  duplicate_keys=$(awk -F= \
    '/^[A-Z][A-Z0-9_]*=/{ if (++seen[$1] == 2) print $1 }' "$file")
  if [[ -n $duplicate_keys ]]; then
    die "duplicate environment key in $relative"
  fi

  file_mode "$file"
  if [[ ! $FILE_MODE =~ ^[0-7]{3,4}$ ]]; then
    die "unexpected file mode for $relative"
  fi
  numeric_mode=$((8#$FILE_MODE))
  if (( (numeric_mode & 077) != 0 )); then
    die "$relative must not be readable or writable by group/other users"
  fi

  if ! (cd "$repo_root" && git check-ignore -q "$relative"); then
    die "$relative is not ignored by git"
  fi
}

require_keys() {
  local relative=$1
  shift
  local key
  local file="$repo_root/$relative"

  for key in "$@"; do
    if ! read_assignment "$file" "$key" || [[ -z $ENV_VALUE ]]; then
      die "$relative is missing required value $key"
    fi
  done
}

assert_value() {
  local relative=$1
  local key=$2
  local expected=$3

  if ! read_assignment "$repo_root/$relative" "$key" ||
    [[ $ENV_VALUE != "$expected" ]]; then
    die "$relative has an unexpected value for $key"
  fi
}

assert_same_value() {
  local first_relative=$1
  local first_key=$2
  local second_relative=$3
  local second_key=$4
  local first_value

  read_assignment "$repo_root/$first_relative" "$first_key" ||
    die "$first_relative is missing $first_key"
  first_value=$ENV_VALUE
  read_assignment "$repo_root/$second_relative" "$second_key" ||
    die "$second_relative is missing $second_key"

  if [[ $first_value != "$ENV_VALUE" ]]; then
    die "$first_key and $second_key must match across local services"
  fi
}

assert_hex_secret() {
  local relative=$1
  local key=$2

  read_assignment "$repo_root/$relative" "$key" ||
    die "$relative is missing $key"
  if [[ ! $ENV_VALUE =~ ^[0-9a-f]{64}$ ]]; then
    die "$relative has an invalid generated value for $key"
  fi
}

validate_local_files() {
  local relative
  local flag

  require_command awk
  require_command git
  require_command grep
  require_command printenv
  require_command stat

  check_repository_contract
  check_conflicting_env_files
  check_shell_overrides
  load_supabase_status

  for relative in "${targets[@]}"; do
    validate_file_basics "$relative"
  done

  require_keys "$dashboard_target" \
    NODE_ENV NEXT_PUBLIC_URL NEXT_PUBLIC_API_URL API_INTERNAL_URL \
    NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    SUPABASE_SECRET_KEY NEXT_SERVER_ACTIONS_ENCRYPTION_KEY

  require_keys "$api_target" \
    NODE_ENV PORT MIDDAY_BIND_HOST MIDDAY_DASHBOARD_URL MIDDAY_API_URL NEXT_PUBLIC_API_URL \
    API_INTERNAL_URL ALLOWED_API_ORIGINS REDIS_URL REDIS_QUEUE_URL \
    SUPABASE_URL NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY \
    SUPABASE_JWT_SECRET DATABASE_PRIMARY_URL DATABASE_PRIMARY_POOLER_URL \
    MIDDAY_ENCRYPTION_KEY FILE_KEY_SECRET INVOICE_JWT_SECRET INTERNAL_API_KEY

  require_keys "$worker_target" \
    NODE_ENV WORKER_ENV PORT MIDDAY_BIND_HOST MIDDAY_DASHBOARD_URL MIDDAY_API_URL \
    NEXT_PUBLIC_API_URL API_INTERNAL_URL REDIS_URL REDIS_QUEUE_URL \
    SUPABASE_URL NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY \
    SUPABASE_JWT_SECRET DATABASE_PRIMARY_URL DATABASE_PRIMARY_POOLER_URL \
    MIDDAY_ENCRYPTION_KEY FILE_KEY_SECRET INVOICE_JWT_SECRET INTERNAL_API_KEY

  for relative in "${targets[@]}"; do
    for flag in "${feature_flags[@]}"; do
      assert_value "$relative" "$flag" false
    done
  done

  assert_value "$dashboard_target" NODE_ENV development
  assert_value "$dashboard_target" NEXT_PUBLIC_URL http://localhost:3001
  assert_value "$dashboard_target" NEXT_PUBLIC_API_URL http://localhost:3003
  assert_value "$dashboard_target" API_INTERNAL_URL http://localhost:3003

  assert_value "$api_target" NODE_ENV development
  assert_value "$api_target" PORT 3003
  assert_value "$api_target" MIDDAY_BIND_HOST 127.0.0.1
  assert_value "$api_target" REDIS_URL redis://127.0.0.1:6379
  assert_value "$api_target" REDIS_QUEUE_URL redis://127.0.0.1:6379

  assert_value "$worker_target" NODE_ENV development
  assert_value "$worker_target" WORKER_ENV development
  assert_value "$worker_target" PORT 8080
  assert_value "$worker_target" MIDDAY_BIND_HOST 127.0.0.1
  assert_value "$worker_target" REDIS_URL redis://127.0.0.1:6379
  assert_value "$worker_target" REDIS_QUEUE_URL redis://127.0.0.1:6379

  assert_value "$dashboard_target" NEXT_PUBLIC_SUPABASE_URL "$STATUS_API_URL"
  assert_value "$dashboard_target" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    "$STATUS_PUBLISHABLE_KEY"
  assert_value "$dashboard_target" SUPABASE_SECRET_KEY "$STATUS_SECRET_KEY"

  for relative in "$api_target" "$worker_target"; do
    assert_value "$relative" SUPABASE_URL "$STATUS_API_URL"
    assert_value "$relative" NEXT_PUBLIC_SUPABASE_URL "$STATUS_API_URL"
    assert_value "$relative" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
      "$STATUS_PUBLISHABLE_KEY"
    assert_value "$relative" SUPABASE_SECRET_KEY "$STATUS_SECRET_KEY"
    assert_value "$relative" SUPABASE_JWT_SECRET "$STATUS_JWT_SECRET"
    assert_value "$relative" DATABASE_PRIMARY_URL "$STATUS_DATABASE_URL"
    assert_value "$relative" DATABASE_PRIMARY_POOLER_URL "$STATUS_DATABASE_URL"
  done

  assert_hex_secret "$api_target" MIDDAY_ENCRYPTION_KEY
  assert_hex_secret "$api_target" FILE_KEY_SECRET
  assert_hex_secret "$api_target" INVOICE_JWT_SECRET
  assert_hex_secret "$api_target" INTERNAL_API_KEY

  read_assignment "$repo_root/$dashboard_target" \
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY ||
    die "$dashboard_target is missing NEXT_SERVER_ACTIONS_ENCRYPTION_KEY"
  if [[ ! $ENV_VALUE =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
    die "$dashboard_target has an invalid generated Server Actions key"
  fi

  assert_same_value "$api_target" MIDDAY_ENCRYPTION_KEY \
    "$worker_target" MIDDAY_ENCRYPTION_KEY
  assert_same_value "$api_target" FILE_KEY_SECRET \
    "$worker_target" FILE_KEY_SECRET
  assert_same_value "$api_target" INVOICE_JWT_SECRET \
    "$worker_target" INVOICE_JWT_SECRET
  assert_same_value "$api_target" INTERNAL_API_KEY \
    "$worker_target" INTERNAL_API_KEY

  echo "Local environment validation passed (values were not printed)."
}

initialize_local_files() {
  local relative
  local template
  local target
  local target_dir
  local staged
  local index
  local staged_files=()
  local staged_targets=()

  require_command awk
  require_command chmod
  require_command git
  require_command grep
  require_command ln
  require_command mktemp
  require_command openssl
  require_command printenv
  require_command stat

  check_repository_contract
  check_conflicting_env_files
  check_shell_overrides

  for relative in "${targets[@]}"; do
    if [[ -e "$repo_root/$relative" || -L "$repo_root/$relative" ]]; then
      die "refusing to overwrite existing file: $relative"
    fi
  done

  load_supabase_status

  generated_encryption_key=$(openssl rand -hex 32)
  generated_file_key_secret=$(openssl rand -hex 32)
  generated_invoice_jwt_secret=$(openssl rand -hex 32)
  generated_internal_api_key=$(openssl rand -hex 32)
  generated_server_actions_key=$(openssl rand -base64 32)

  umask 077
  index=0
  while (( index < ${#templates[@]} )); do
    template="$repo_root/${templates[$index]}"
    target="$repo_root/${targets[$index]}"
    target_dir=$(dirname -- "$target")
    staged=$(mktemp "$target_dir/.env.local.partial.XXXXXX")
    temporary_files+=("$staged")
    chmod 600 "$staged"
    render_template "$template" "$staged"
    staged_files+=("$staged")
    staged_targets+=("$target")
    index=$((index + 1))
  done

  index=0
  while (( index < ${#staged_files[@]} )); do
    # A hard link publishes without replacing a path created after the initial
    # refusal check. Staged files live beside their targets, so this is atomic.
    if ! ln "${staged_files[$index]}" "${staged_targets[$index]}"; then
      die "refusing to replace an environment file created concurrently"
    fi
    relative=${targets[$index]}
    published_files+=("$relative")
    rm -f "${staged_files[$index]}"
    index=$((index + 1))
  done

  validate_local_files
  publish_complete=true

  echo "Created secure local environment files:"
  for relative in "${targets[@]}"; do
    echo "  $relative"
  done
}

command_name=${1:-help}
if [[ $# -gt 1 ]]; then
  usage >&2
  exit 64
fi

case $command_name in
  init)
    initialize_local_files
    ;;
  validate)
    validate_local_files
    ;;
  help | -h | --help)
    usage
    ;;
  *)
    usage >&2
    exit 64
    ;;
esac
