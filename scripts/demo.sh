#!/usr/bin/env bash
# One command: console + four demo companies + their sample backends.
#   ./scripts/demo.sh            -> http://127.0.0.1:8000/ui/
#   PORT=9000 ./scripts/demo.sh  -> another port
#   RESET=1 ./scripts/demo.sh    -> start from an empty demo database
# No Docker, Postgres or Redis needed (SQLite + in-process Redis + inline runner).
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-8000}"

if command -v uv >/dev/null 2>&1; then
  uv sync -q --extra litellm --extra openapi-mcp --extra dev
  PY=".venv/bin/python"
else
  [ -x .venv/bin/python ] || python3 -m venv .venv
  PY=".venv/bin/python"
  "$PY" -c 'import sys; sys.exit(sys.version_info < (3, 11))' || { echo "Python 3.11+ is required"; exit 1; }
  "$PY" - > .demo-requirements.txt <<'PYEOF'
import tomllib
p = tomllib.load(open("pyproject.toml", "rb"))["project"]
print("\n".join(p["dependencies"] + p["optional-dependencies"]["litellm"] + p["optional-dependencies"]["openapi-mcp"]))
PYEOF
  echo "Installing dependencies (first run takes a few minutes)..."
  "$PY" -m pip install -q -r .demo-requirements.txt && rm -f .demo-requirements.txt
fi

[ "${RESET:-0}" = "1" ] && rm -f demo.db

# Settings come from .env (the app reads it on start-up). The demo only fills
# in what neither your shell nor .env sets -- so keys, model, gateway, even a
# Postgres DATABASE_URL in .env are used as they are.
in_env_file() { grep -qE "^[[:space:]]*(export[[:space:]]+)?$1=" .env 2>/dev/null; }
default() { if [ -z "${!1:-}" ] && ! in_env_file "$1"; then export "$1=$2"; fi; }
default ENVIRONMENT local
default RUNNER_MODE inline
default REDIS_URL memory://
default MEMORY_BACKEND mock
default DATABASE_URL "sqlite+aiosqlite:///./demo.db"
default DEMO_ENABLED true
default DEMO_SEED true
default PUBLIC_BASE_URL "http://127.0.0.1:${PORT}"
default JWT_SIGNING_KEY local-demo-signing-key-change-me-0123456789
[ -f .env ] && echo "Using settings from .env (demo defaults fill only what it leaves out)."
if in_env_file ENVIRONMENT && ! grep -qE "^[[:space:]]*(export[[:space:]]+)?ENVIRONMENT=['\"]?(local|test)" .env; then
  echo "Note: .env sets ENVIRONMENT to something other than local/test; the demo backends only run in local/test." >&2
fi

has_key() { [ -n "${!1:-}" ] || grep -qE "^$1=.+" .env 2>/dev/null; }
if has_key GOOGLE_API_KEY || { has_key LLM_API_KEY && has_key LLM_BASE_URL; }; then
  echo "Live model configured: assistants, the router and the LLM judge are enabled."
else
  export SCRIPTED_MODEL_FOR_TESTS=1
  echo "No model key found: using the scripted model (runbooks work; add GOOGLE_API_KEY to .env for assistants and routing)."
fi

echo
echo "  Console:        http://127.0.0.1:${PORT}/ui/"
echo "  API docs:       http://127.0.0.1:${PORT}/docs"
echo "  Sample specs:   http://127.0.0.1:${PORT}/demo-apis/{automotive,ecommerce,lending,logistics}/openapi.json"
echo
exec "$PY" -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
