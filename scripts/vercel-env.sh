#!/usr/bin/env bash
# Copy settings from .env into your Vercel project's environment variables.
#   bash scripts/vercel-env.sh                 -> production, from .env
#   bash scripts/vercel-env.sh preview .env    -> another environment or file
# Local-only settings (SQLite, in-process Redis, localhost URLs, ENVIRONMENT,
# RUNNER_MODE...) are skipped: on Vercel the app picks its own. Existing
# values are replaced. Run `vercel link` once first.
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET="${1:-production}"
FILE="${2:-.env}"
[ -f "$FILE" ] || { echo "No $FILE here. Copy .env.example to .env and fill it in."; exit 1; }
command -v vercel >/dev/null || { echo "Install the Vercel CLI first: npm i -g vercel"; exit 1; }

SKIP='^(ENVIRONMENT|RUNNER_MODE|SERVICE_ROLE|INLINE_AWAIT|SCHEDULER_ENABLED|DEMO_ENABLED|DEMO_SEED|PUBLIC_BASE_URL|MEMORY_BACKEND|SCRIPTED_MODEL_FOR_TESTS|CAPABILITIES_JSON_PATH|OUTBOUND_ALLOW_PRIVATE_NETWORKS)$'
pushed=0
while IFS= read -r line || [ -n "$line" ]; do
  line="${line#"${line%%[![:space:]]*}"}"; line="${line#export }"
  [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue
  key="${line%%=*}"; value="${line#*=}"
  value="${value%\"}"; value="${value#\"}"; value="${value%\'}"; value="${value#\'}"
  [ -z "$value" ] && continue
  if [[ "$key" =~ $SKIP ]] || [[ "$value" == sqlite* || "$value" == memory://* || "$value" == *localhost* || "$value" == *127.0.0.1* ]]; then
    echo "  skip  $key (local-only)"; continue
  fi
  vercel env rm "$key" "$TARGET" -y >/dev/null 2>&1 || true
  printf '%s' "$value" | vercel env add "$key" "$TARGET" >/dev/null
  echo "  set   $key"; pushed=$((pushed + 1))
done < "$FILE"
echo "$pushed variable(s) set for $TARGET. Deploy with: vercel --prod"
for need in DEMO_ACCESS_CODE JWT_SIGNING_KEY; do
  grep -qE "^[[:space:]]*(export[[:space:]]+)?$need=.+" "$FILE" || echo "Missing $need in $FILE: the hosted demo will not start without it." >&2
done
