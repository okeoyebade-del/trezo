#!/usr/bin/env bash
# Run on the server once: deploy/first-run.sh usetrezo.xyz counterpay_default
# Creates deploy/.env with fresh secrets. Secrets are never printed and never leave the server.
set -euo pipefail
cd "$(dirname "$0")"
domain="${1:?Usage: first-run.sh <domain> <docker network of the existing Caddy>}"; front="${2:?network}"
[ -e .env ] && { echo ".env already exists, left as it is"; exit 0; }
umask 077
seed=$(docker run --rm --network none trezo-api node -e 'import("@stellar/stellar-sdk").then(s=>process.stdout.write(s.Keypair.random().secret()))')
[ "${#seed}" -eq 56 ] || { echo "Could not create the login key"; exit 1; }
{
  echo "PUBLIC_WEB_ORIGIN=https://$domain"
  echo "OWNER_DB_PASSWORD=$(openssl rand -hex 24)"
  echo "APP_DB_PASSWORD=$(openssl rand -hex 24)"
  echo "SEP10_SIGNING_SECRET=$seed"
  echo "FRONT_NETWORK=$front"
} > .env
echo "Created deploy/.env for https://$domain"
