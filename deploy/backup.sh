#!/usr/bin/env bash
# Nightly database backup, kept 14 days. Run from cron as the deploy user.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p backups
file="backups/trezo-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T trezo-db pg_dump -U trezo_owner -Fc trezo > "$file.part"
mv "$file.part" "$file"
find backups -name 'trezo-*.dump' -mtime +14 -delete
