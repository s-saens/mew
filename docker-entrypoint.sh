#!/bin/sh
set -eu

DATA_DIR="${MEW_DATA_DIR:-/data}"
WORKSPACE_DIR="${MEW_WORKSPACE:-/workspace}"

if [ ! -w "$DATA_DIR" ] || ! chmod 700 "$DATA_DIR" 2>/dev/null; then
  echo "[mew] ${DATA_DIR} must be writable and owned by uid $(id -u) (0700 permissions)." >&2
  echo "[mew] Fix on the host: chown -R 1000:1000 ./data (or match your --user UID:GID)" >&2
  exit 1
fi

if [ ! -w "$WORKSPACE_DIR" ]; then
  echo "[mew] ${WORKSPACE_DIR} must be writable by uid $(id -u)." >&2
  echo '[mew] Fix on the host: chown -R 1000:1000 ./workspace (or pass --user "$(id -u):$(id -g)")' >&2
  exit 1
fi

# On a fresh installation, arm the single-use first-owner setup token BEFORE creating
# home/XDG subdirectories inside /data so empty volumes do not look like legacy installs.
if [ "${1:-}" = "node" ] && [ "${2:-}" = "/app/server/serve.js" ] && [ -f "/app/server/usersCli.js" ]; then
  SETUP_JSON="$(node /app/server/usersCli.js setup --json)"
  if [ -n "$SETUP_JSON" ]; then
    SETUP_TOKEN="$(printf '%s' "$SETUP_JSON" | node -e "const d = JSON.parse(require('node:fs').readFileSync(0, 'utf8')); if (d.setupRequired && d.token) process.stdout.write(d.token);")"
    if [ -n "$SETUP_TOKEN" ]; then
      BASE_URL="${MEW_PUBLIC_URL:-http://127.0.0.1:${MEW_TEAM_PORT:-5000}}"
      echo "[mew] First-time administrator setup required."
      echo "[mew] Security token (valid for 60 minutes):"
      echo "[mew]   ${SETUP_TOKEN}"
      echo "[mew] Open ${BASE_URL%/} and enter the security token, or use the direct link:"
      echo "[mew]   ${BASE_URL%/}#setup=${SETUP_TOKEN}"
      echo "[mew] To issue a new token later: docker exec <container> node /app/server/usersCli.js token"
    fi
  fi
fi

# Persist home and XDG state under /data so container recreates keep git config,
# host-agent CLIs, and Mew state intact even when running with a custom UID:GID.
mkdir -p \
  "${HOME:-${DATA_DIR}/home}" \
  "${XDG_CONFIG_HOME:-${DATA_DIR}/config}" \
  "${XDG_DATA_HOME:-${DATA_DIR}/share}" \
  "${XDG_STATE_HOME:-${DATA_DIR}/state}" \
  "${XDG_CACHE_HOME:-${DATA_DIR}/cache}"

# The workspace bind mount is owned by the host user; allow Git operations inside the container.
git config --global --add safe.directory '*' 2>/dev/null || true

if [ -n "${MEW_GIT_NAME:-}" ] || ! git config --global user.name >/dev/null 2>&1; then
  git config --global user.name "${MEW_GIT_NAME:-mew}" 2>/dev/null || true
fi
if [ -n "${MEW_GIT_EMAIL:-}" ] || ! git config --global user.email >/dev/null 2>&1; then
  git config --global user.email "${MEW_GIT_EMAIL:-mew@localhost}" 2>/dev/null || true
fi

exec "$@"
