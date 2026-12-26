#!/usr/bin/env bash
# Start the local stack and walk through the whole flow. Exits non-zero if any step misbehaves.
# Leaves the stack running; stop it with: docker compose --profile migrate down
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

AUTH=http://localhost:3001
ORDERS=http://localhost:3002
NOTIFICATIONS=http://localhost:3003
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT

step() { printf '\n== %s\n' "$1"; }

wait_ready() { # <base url>
  for _ in $(seq 60); do
    if curl -fs "$1/health/ready" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "$1 is not ready" >&2
  return 1
}

request() { # <expected status> <curl args...>
  local expected="$1" response status
  shift
  response="$(curl -sS -b "$JAR" -c "$JAR" -H 'content-type: application/json' -w '\n%{http_code}' "$@")"
  status="${response##*$'\n'}"
  echo "HTTP $status ${response%$'\n'*}"
  if [[ "$status" != "$expected" ]]; then
    echo "Expected HTTP $expected" >&2
    return 1
  fi
}

step 'Build images, migrate, start'
docker compose --profile migrate build --quiet
docker compose --profile migrate run --rm migrate-auth
docker compose --profile migrate run --rm migrate-orders
docker compose up -d postgres redis auth orders notifications
for url in "$AUTH" "$ORDERS" "$NOTIFICATIONS"; do wait_ready "$url"; done

step 'Orders rejects a caller without a session'
request 401 "$ORDERS/api/orders"

step 'Register (auth, session stored in Redis)'
request 201 -d "{\"email\":\"demo-$(date +%s)@example.com\",\"password\":\"correct horse\"}" \
  "$AUTH/api/auth/register"

step 'Create an order (orders calls auth, then notifications)'
request 201 -d '{"item":"keyboard","quantity":2}' "$ORDERS/api/orders"

step 'Invalid input is rejected'
request 400 -d '{"item":"","quantity":0}' "$ORDERS/api/orders"

step 'The notification arrived'
feed="$(request 200 "$NOTIFICATIONS/api/notifications")"
echo "$feed"
grep -q 'order.created' <<<"$feed"

step 'The session survives an auth restart (stateless containers)'
docker compose restart auth
wait_ready "$AUTH"
request 200 "$AUTH/api/auth/me"

step 'Running containers'
docker compose ps

printf '\nAll steps passed\n'
