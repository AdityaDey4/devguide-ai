#!/usr/bin/env bash
# Builds and switches to one release on the server. Runs on EC2 as `ubuntu`.
#
#   deploy.sh <commit-sha>
#
# Jenkins first unpacks the commit into ~/devguide/releases/<sha>/ (git archive),
# then runs this script over SSH. Running it with the sha of an older release
# that is still on disk is a rollback: nothing is rebuilt.
#
# Layout:
#   ~/devguide/shared/.env.production   real env, never in git (chmod 600)
#   ~/devguide/releases/<sha>/          one folder per deployed commit
#   ~/devguide/current -> releases/<sha>
set -euo pipefail

SHA="${1:?usage: deploy.sh <commit-sha>}"
BASE="${DEVGUIDE_BASE:-$HOME/devguide}"
REL="$BASE/releases/$SHA"
ENV_FILE="$BASE/shared/.env.production"
APP=devguide
PORT=3000
KEEP=3 # releases kept on disk (plus the current one and the one before)

log() { echo ">>> $*"; }
fail() { echo "!!! $*" >&2; exit 1; }

# Non-interactive SSH does not read ~/.bashrc, so load nvm by hand.
export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$NVM_DIR/nvm.sh"
  nvm use 22 >/dev/null
fi
log "node $(node --version), release ${SHA:0:12}"

[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing (see docs/07-CI-Jenkins.md, section 7)"
[ -d "$REL" ] || fail "$REL does not exist: upload the release first"

PREV="$(readlink -f "$BASE/current" 2>/dev/null || true)"

# Build once per release, while the current release keeps serving.
cd "$REL"
if [ -f .next/BUILD_ID ]; then
  log "already built, switching only"
else
  ln -sfn "$ENV_FILE" .env.production
  log "npm ci"
  npm ci --no-audit --no-fund
  log "npm run build"
  npm run build
fi

start_app() {
  pm2 delete "$APP" >/dev/null 2>&1 || true
  pm2 start npm --name "$APP" --cwd "$1" -- start -- -H 127.0.0.1 -p "$PORT" >/dev/null
  pm2 save >/dev/null
}

healthy() {
  local code
  for _ in $(seq 1 30); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/login" || true)"
    if [ "$code" -ge 200 ] 2>/dev/null && [ "$code" -lt 500 ]; then
      log "health check: HTTP $code"
      return 0
    fi
    sleep 2
  done
  echo "!!! health check failed (last HTTP ${code:-none})" >&2
  return 1
}

# The restart stops guides that are generating; Jenkins asks before this point.
log "restarting $APP on $REL"
start_app "$REL"

if ! healthy; then
  pm2 logs "$APP" --lines 40 --nostream || true
  if [ -n "$PREV" ] && [ -d "$PREV" ] && [ "$PREV" != "$REL" ]; then
    log "rolling back to $PREV"
    start_app "$PREV"
    healthy || true
  fi
  fail "deploy of ${SHA:0:12} failed"
fi

ln -sfn "$REL" "$BASE/current"

# Remove old releases, never the current one or the one before it.
ls -1dt "$BASE"/releases/*/ | tail -n +$((KEEP + 1)) | while read -r dir; do
  dir="${dir%/}"
  if [ "$dir" != "$REL" ] && [ "$dir" != "$PREV" ]; then
    log "removing old release $(basename "$dir")"
    rm -rf "$dir"
  fi
done

log "deployed ${SHA:0:12}"
