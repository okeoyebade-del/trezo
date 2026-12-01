#!/usr/bin/env bash
# Run on your computer: deploy/push.sh   (uses the "trezo" entry in ~/.ssh/config)
# Builds here, because the server is small and shared. Copies images and config, never .env files.
set -euo pipefail
cd "$(dirname "$0")/.."
host="${TREZO_HOST:-trezo}" dir=/opt/trezo
node scripts/scan-secrets.mjs
for target in api web; do docker buildx build --platform linux/amd64 --provenance=false --load -f deploy/Dockerfile --target "$target" -t "trezo-$target" .; done
ssh "$host" "mkdir -p $dir && { [ ! -e $dir/.env ] || ! docker compose -f $dir/compose.yml ps -q trezo-db | grep -q . || $dir/backup.sh; }"
# The link can drop, so the upload resumes and is checked before it is loaded.
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
docker save trezo-api:latest trezo-web:latest -o "$tmp/img.tar"
sum=$(shasum -a 256 "$tmp/img.tar" | cut -d' ' -f1)
for try in 1 2 3 4 5 6 7 8; do
  rsync --partial --inplace -e 'ssh -o ServerAliveInterval=10' "$tmp/img.tar" "$host:$dir/img.tar" || true
  [ "$(ssh "$host" "sha256sum $dir/img.tar | cut -d' ' -f1" || true)" = "$sum" ] && break
  [ "$try" = 8 ] && { echo "Upload failed"; exit 1; }
  sleep 3
done
ssh "$host" "nice docker load -i $dir/img.tar && rm $dir/img.tar"
scp -q deploy/{compose.yml,Caddyfile.gateway,Caddyfile.trezo,init-db.sh,first-run.sh,backup.sh,add-to-caddy.sh} "$host:$dir/"
ssh "$host" "set -e; cd $dir; [ -e .env ] || { echo 'Run $dir/first-run.sh <domain> <network> on the server'; exit 0; }
  docker compose up -d --wait --remove-orphans || true
  docker compose ps -a --format '{{.Service}} {{.Status}}'"
