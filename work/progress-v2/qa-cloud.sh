#!/bin/bash
# Run against a disposable, network-isolated PostgreSQL. Never uses PGHOST,
# DATABASE_URL, browser credentials, a linked Supabase CLI, or a project ID.
set -euo pipefail
cd "$(dirname "$0")"
db=$(docker run -d --pull=never --network none --rm -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine)
trap 'docker stop -t 2 "$db" >/dev/null' EXIT
for i in {1..80}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 0.25
done
for f in protocol.sql cloud-only.sql pause-compression.sql qa-cloud-only.sql qa-upgrade.sql; do
  docker cp "$f" "$db:/tmp/$f"
done
docker exec -i "$db" psql -U postgres -X -q -v ON_ERROR_STOP=1 -f /tmp/qa-upgrade.sql
