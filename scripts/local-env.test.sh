#!/usr/bin/env bash

set -Eeuo pipefail
IFS=$'\n\t'

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd -- "$script_dir/.." && pwd)
test_root=$(mktemp -d "${TMPDIR:-/tmp}/midday-local-env-test.XXXXXX")
fixture_root="$test_root/repository"
mock_bin="$test_root/bin"

cleanup() {
  rm -rf "$test_root"
}
trap cleanup EXIT

fail() {
  echo "local-env test: $*" >&2
  exit 1
}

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

for template in \
  apps/api/.env-template \
  apps/api/.env.local.example \
  apps/dashboard/.env-example \
  apps/dashboard/.env.local.example \
  apps/worker/.env-template \
  apps/worker/.env.local.example; do
  for flag in "${feature_flags[@]}"; do
    count=$(grep -Ec "^${flag}=false$" "$repo_root/$template")
    [[ $count -eq 1 ]] ||
      fail "$template must define $flag=false exactly once"
  done
done

for key in MIDDAY_BIND_HOST "${feature_flags[@]}"; do
  count=$(grep -Ec "\"${key}\"" "$repo_root/turbo.json")
  [[ $count -ge 1 ]] ||
    fail "turbo.json must pass through $key"
done

mkdir -p \
  "$fixture_root/scripts" \
  "$fixture_root/supabase" \
  "$fixture_root/apps/api" \
  "$fixture_root/apps/dashboard" \
  "$fixture_root/apps/worker" \
  "$mock_bin"

cp "$repo_root/scripts/local-env.sh" "$fixture_root/scripts/local-env.sh"
cp "$repo_root/apps/api/.env.local.example" \
  "$fixture_root/apps/api/.env.local.example"
cp "$repo_root/apps/dashboard/.env.local.example" \
  "$fixture_root/apps/dashboard/.env.local.example"
cp "$repo_root/apps/worker/.env.local.example" \
  "$fixture_root/apps/worker/.env.local.example"

printf '%s\n' '*.local' >"$fixture_root/.gitignore"
printf '%s\n' 'project_id = "local-env-test"' \
  >"$fixture_root/supabase/config.toml"

cat >"$mock_bin/supabase" <<'EOF'
#!/usr/bin/env bash
set -eu

if [[ ${1:-} != status || ${2:-} != -o || ${3:-} != env ]]; then
  exit 64
fi

cat <<'STATUS'
API_URL="http://127.0.0.1:54321"
ANON_KEY="test.publishable.value"
SERVICE_ROLE_KEY="test.secret.value"
JWT_SECRET="test-jwt-value-with-at-least-thirty-two-characters"
DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
STATUS
EOF
chmod 700 "$mock_bin/supabase"

(cd "$fixture_root" && git init -q)

init_log="$test_root/init.log"
validate_log="$test_root/validate.log"
local_cli_log="$test_root/local-cli.log"
refusal_log="$test_root/refusal.log"
tamper_log="$test_root/tamper.log"

PATH="$mock_bin:$PATH" bash "$fixture_root/scripts/local-env.sh" init \
  >"$init_log" 2>&1

if grep -Eq \
  'test\.(publishable|secret)\.value|test-jwt-value|postgres:postgres|[0-9a-f]{64}' \
  "$init_log"; then
  fail "initializer exposed a credential"
fi

for relative in \
  apps/api/.env.local \
  apps/dashboard/.env.local \
  apps/worker/.env.local; do
  file="$fixture_root/$relative"
  [[ -f $file && ! -L $file ]] || fail "initializer did not create $relative"
  mode=$(stat -c '%a' "$file")
  [[ $mode == 600 ]] || fail "$relative mode was $mode instead of 600"
done

PATH="$mock_bin:$PATH" bash "$fixture_root/scripts/local-env.sh" validate \
  >"$validate_log" 2>&1

mkdir -p "$fixture_root/node_modules/.bin"
cp "$mock_bin/supabase" "$fixture_root/node_modules/.bin/supabase"
chmod 700 "$fixture_root/node_modules/.bin/supabase"
PATH="/usr/bin:/bin" bash "$fixture_root/scripts/local-env.sh" validate \
  >"$local_cli_log" 2>&1

if grep -Eq \
  'test\.(publishable|secret)\.value|test-jwt-value|postgres:postgres|[0-9a-f]{64}' \
  "$validate_log"; then
  fail "validator exposed a credential"
fi

for file in \
  "$fixture_root/apps/api/.env.local" \
  "$fixture_root/apps/dashboard/.env.local" \
  "$fixture_root/apps/worker/.env.local"; do
  if grep -Eq \
    '^(OPENAI_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY|PLAID_CLIENT_ID|GMAIL_CLIENT_ID|SLACK_CLIENT_ID|POLAR_ACCESS_TOKEN|STRIPE_SECRET_KEY)=' \
    "$file"; then
    fail "generated local environment included an optional provider credential"
  fi
done

if MIDDAY_AI_ENABLED=false PATH="$mock_bin:$PATH" \
  bash "$fixture_root/scripts/local-env.sh" validate \
  >"$test_root/override.log" 2>&1; then
  fail "validator accepted a shadowing shell variable"
fi

printf '%s\n' 'NEXT_PUBLIC_API_URL=http://127.0.0.1:9' \
  >"$fixture_root/apps/dashboard/.env.development.local"
chmod 600 "$fixture_root/apps/dashboard/.env.development.local"
if PATH="$mock_bin:$PATH" bash "$fixture_root/scripts/local-env.sh" validate \
  >"$test_root/next-conflict.log" 2>&1; then
  fail "validator accepted a higher-precedence Next.js env file"
fi
rm -f "$fixture_root/apps/dashboard/.env.development.local"

before_refusal=$(cksum "$fixture_root/apps/api/.env.local")
if PATH="$mock_bin:$PATH" bash "$fixture_root/scripts/local-env.sh" init \
  >"$refusal_log" 2>&1; then
  fail "initializer overwrote existing files"
fi
after_refusal=$(cksum "$fixture_root/apps/api/.env.local")
[[ $before_refusal == "$after_refusal" ]] ||
  fail "refused initialization changed an existing file"

sed -i.bak \
  's/^MIDDAY_AI_ENABLED=false$/MIDDAY_AI_ENABLED=true/' \
  "$fixture_root/apps/worker/.env.local"
rm -f "$fixture_root/apps/worker/.env.local.bak"
chmod 600 "$fixture_root/apps/worker/.env.local"

if PATH="$mock_bin:$PATH" bash "$fixture_root/scripts/local-env.sh" validate \
  >"$tamper_log" 2>&1; then
  fail "validator accepted an enabled optional integration"
fi

if grep -Eq \
  'test\.(publishable|secret)\.value|test-jwt-value|postgres:postgres|[0-9a-f]{64}' \
  "$tamper_log"; then
  fail "failed validation exposed a credential"
fi

echo "local-env tests passed"
