#!/bin/sh
# Runs once, on the first start of an empty database.
set -eu
psql -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
CREATE ROLE trezo_app LOGIN PASSWORD :'pw';
SQL
