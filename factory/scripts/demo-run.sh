#!/usr/bin/env bash
# Clean, repeatable CityAgent Factory demo: a fresh checkout, the factory console, then the city apps.
#
#   KEY_ENV_FILE=/path/to/.env factory/scripts/demo-run.sh setup     # fresh checkout + deps
#   KEY_ENV_FILE=/path/to/.env factory/scripts/demo-run.sh console   # factory console (foreground)
#   KEY_ENV_FILE=/path/to/.env factory/scripts/demo-run.sh apps      # city apps for built cities (foreground)
#
# The key is only ever loaded from KEY_ENV_FILE by node; this script never prints it.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
DEMO_ROOT="${DEMO_ROOT:-${TMPDIR:-/tmp}/cityagent-demo}"
APP_COMMIT="${APP_COMMIT:-}"            # optional: check out app/ from another commit (e.g. the app thread's latest)
CONSOLE_PORT="${CONSOLE_PORT:-3340}"
SHIBUYA_PORT="${SHIBUYA_PORT:-3341}"
BOSTON_PORT="${BOSTON_PORT:-3342}"
CITY_URLS="{\"shibuya\":\"http://127.0.0.1:${SHIBUYA_PORT}\",\"boston\":\"http://127.0.0.1:${BOSTON_PORT}\"}"

require_key() {
  : "${KEY_ENV_FILE:?Set KEY_ENV_FILE to a .env file containing ANTHROPIC_API_KEY}"
  [ -f "$KEY_ENV_FILE" ] || { echo "KEY_ENV_FILE not found: $KEY_ENV_FILE" >&2; exit 1; }
}

# node --env-file never overrides a variable that is already set, so an empty ANTHROPIC_API_KEY exported by the
# shell would silently win over the file. Unset it for every factory and app process.
run_with_key() { env -u ANTHROPIC_API_KEY "$@"; }

case "${1:-}" in
  setup)
    if [ -e "$DEMO_ROOT" ]; then echo "$DEMO_ROOT exists; remove it or set DEMO_ROOT" >&2; exit 1; fi
    git -C "$REPO" worktree add --detach "$DEMO_ROOT" HEAD
    if [ -n "$APP_COMMIT" ]; then git -C "$DEMO_ROOT" checkout "$APP_COMMIT" -- app; fi
    npm --prefix "$DEMO_ROOT/factory" ci --no-audit --no-fund
    npm --prefix "$DEMO_ROOT/app" ci --no-audit --no-fund
    echo "Demo root ready: $DEMO_ROOT"
    ;;
  console)
    require_key
    cd "$DEMO_ROOT"
    echo "Factory console: http://127.0.0.1:${CONSOLE_PORT}/?lang=en"
    run_with_key FACTORY_CONSOLE_PORT="$CONSOLE_PORT" FACTORY_CITY_URLS="$CITY_URLS" \
      node --disable-warning=ExperimentalWarning --env-file="$KEY_ENV_FILE" factory/src/cli.ts console
    ;;
  apps)
    require_key
    cd "$DEMO_ROOT"
    pids=()
    for pair in "shibuya:$SHIBUYA_PORT" "boston:$BOSTON_PORT"; do
      city="${pair%%:*}"; port="${pair##*:}"
      if [ ! -f "app/generated/$city/city.json" ]; then echo "skip $city: build it in the console first"; continue; fi
      # Next.js re-exports node flags via NODE_OPTIONS, where --env-file is not allowed; with-key.mjs loads the file
      # into the child's environment instead (never printed or written).
      (cd app && KEY_ENV_FILE="$KEY_ENV_FILE" FACTORY_CITY="$city" \
        node ../factory/scripts/with-key.mjs npm run dev -- --port "$port") > "app-$city.log" 2>&1 &
      pids+=($!)
      echo "$city app: http://127.0.0.1:${port}/ (log: $DEMO_ROOT/app-$city.log)"
    done
    trap 'kill "${pids[@]}" 2>/dev/null' EXIT INT TERM
    wait
    ;;
  *)
    echo "Usage: KEY_ENV_FILE=… $0 setup|console|apps" >&2
    exit 2
    ;;
esac
