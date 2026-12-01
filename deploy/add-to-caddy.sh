#!/usr/bin/env bash
# Run on the server. Adds Trezo to counterpay's Caddy: backs up, validates, reloads, and rolls back if counterpay stops answering.
# Needed again after a counterpay deploy, unless counterpay's own Caddyfile has the block.
set -euo pipefail
F=/opt/counterpay/deploy/Caddyfile; B=/opt/trezo/counterpay-Caddyfile.before-trezo
grep -q 'usetrezo.xyz' $F && { echo "already added"; exit 0; }
[ -e $B ] || cp -p $F $B
cat $F /opt/trezo/Caddyfile.trezo > /tmp/Caddyfile.new
docker cp -q /tmp/Caddyfile.new counterpay-caddy-1:/tmp/Caddyfile.new
docker exec counterpay-caddy-1 caddy validate --config /tmp/Caddyfile.new --adapter caddyfile 2>&1 | tail -1
docker exec counterpay-caddy-1 caddy validate --config /tmp/Caddyfile.new --adapter caddyfile >/dev/null 2>&1
before=$(docker exec counterpay-caddy-1 sh -c 'cat /etc/caddy/Caddyfile' | sha256sum)
cat /tmp/Caddyfile.new > $F   # in place: the container holds this exact file open
docker exec counterpay-caddy-1 grep -q usetrezo.xyz /etc/caddy/Caddyfile && echo "container sees the new file"
docker exec counterpay-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | grep -iE 'error' || echo "reloaded"
sleep 4
site=$(docker exec counterpay-caddy-1 printenv SITE_ADDRESS)
code=$(curl -s -m 15 -o /dev/null -w '%{http_code}' "https://$site/" || true)
echo "counterpay after reload: $code"
if [ "$code" != 200 ]; then cat $B > $F; docker exec counterpay-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; echo "ROLLED BACK"; exit 1; fi
rm -f /tmp/Caddyfile.new; docker exec counterpay-caddy-1 rm -f /tmp/Caddyfile.new
