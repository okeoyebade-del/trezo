# Deploying Trezo

Live at https://usetrezo.xyz, in `/opt/trezo` on a server shared with counterpay.

| Part | Where |
|---|---|
| Containers | `trezo-db`, `trezo-api`, `trezo-worker`, `trezo-web`, `trezo-gateway` |
| HTTPS | counterpay's Caddy, which reaches only `trezo-gateway` |
| Secrets | `/opt/trezo/.env`, made on the server, readable by root only |
| Ports opened on the server | None |

**Update:** run `deploy/push.sh`. It builds on your computer, because the server is small, backs up the database, uploads and restarts.

**counterpay deploys:** Trezo's block is in counterpay's own `deploy/Caddyfile`, so its deploys keep it. Keep that block if the file is ever rewritten. If Trezo goes offline after one, run `/opt/trezo/add-to-caddy.sh` on the server.

**Backups:** `/opt/trezo/backup.sh` writes to `/opt/trezo/backups` and keeps 14 days. It is not scheduled yet, and copies stay on the same server.

**Undo the Caddy change:** the original is at `/opt/trezo/counterpay-Caddyfile.before-trezo`.

Keep `/opt/trezo/.env` safe: without it the database cannot be opened.
