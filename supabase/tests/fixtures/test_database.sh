#!/bin/sh
# Builds an empty database with the production schema: legacy baseline + every migration.
# Usage: tests/fixtures/test_database.sh <container> <database>   (e.g. a throwaway postgres container)
set -e
CONTAINER="${1:?container name}"; DB="${2:?database name}"
cd "$(dirname "$0")/../.."
docker exec "$CONTAINER" psql -U postgres -q -c "drop database if exists $DB" -c "create database $DB" >/dev/null
for f in tests/fixtures/legacy_baseline.sql migrations/*.sql; do
  docker exec -i "$CONTAINER" psql -U postgres -d "$DB" -v ON_ERROR_STOP=1 -1 -q < "$f" >/dev/null
done
