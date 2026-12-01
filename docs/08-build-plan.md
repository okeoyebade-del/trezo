# Build plan

## Phases

Each phase ends with something that can be shown.

| # | Phase | Done when |
|---|---|---|
| 1 | Stellar proof | Scripts set up 2-of-3, pay once, and show refusals for one signature and for too many. Freighter handling is confirmed |
| 2 | Foundation | Repository, CI, NestJS, Postgres migrations, login, organizations, roles, audit log |
| 3 | Treasury | Setup wizard works on Testnet; sync and drift detection |
| 4 | Proposals | Create, approve, reject, cancel, progress |
| 5 | Signing | Envelope build, local check, signature verification, weight selection |
| 6 | Execution | Submit, reconcile, stale rules; all T-13 cases pass |
| 7 | Dashboard | All screens, transactions, audit, accessibility pass |
| 8 | Proof | Full test run, evidence, recorded demo, public README |

**Progress:** all phases are done except CI and a check with Freighter itself. The demo and evidence are in [evidence/](evidence/README.md).

Phase 1 comes first because later design depends on it. Phase 6 carries the most risk, so do not shorten its tests. The setup, proposal and signing screens are built in their own phases; phase 7 completes the rest.

## Environments

| Environment | Database | Stellar |
|---|---|---|
| Local | Postgres in Docker | Testnet or fake Horizon |
| CI | Disposable Postgres | Fake Horizon |
| Demo | Managed Postgres | Testnet |

## Configuration

| Variable | Used by | Secret |
|---|---|:-:|
| `DATABASE_URL` | API, worker | ✓ |
| `MIGRATION_DATABASE_URL` | Migrations only | ✓ |
| `SEP10_SIGNING_SECRET` | API | ✓ |
| `STELLAR_NETWORK_PASSPHRASE` | API, worker | |
| `HORIZON_URL` | API, worker | |
| `PUBLIC_WEB_ORIGIN` | API | |
| `API_INTERNAL_URL` | Web proxy, read at build time | |
| `ENVELOPE_TTL_HOURS` | API | |
| `TRUST_PROXY_HOPS` | API: proxies in front of it, counting the web app. Rate limits need this right | |

Migrations use a separate database role so the application role cannot alter the audit table.

## Deployment

One VPS runs `web`, `api`, `worker` and Postgres in Docker, behind the server's Caddy. See [deploy/README.md](../deploy/README.md). Only `web` is public. Migrations run before the new version starts.

## CI

Type check, lint, unit, integration, build, dependency audit, secret scan, check that no test wallet is in the production build. Testnet suite runs nightly and by hand.

## Operations

| Problem | Response |
|---|---|
| Payment stuck in `SUBMITTED` | Check the hash on Horizon. Never edit the state by hand; let reconciliation finish |
| Horizon down or behind | Banner shown; submissions wait |
| Signing slot blocked | Cancel the proposal or wait for expiry |
| Signer drift | Confirm with signers; check the account on Horizon |
| `UNSAFE_CONFIG` | Execution stays blocked until fixed with other Stellar tools |
| Testnet reset | Save evidence, create a new treasury, keep old history read-only |
| Transaction outside workflow | Review with signers; it cannot be undone |

Alert on: envelope `SUBMITTED` for over 5 minutes, Horizon lag over 1 minute, failed jobs, drift, outside-workflow payments.

## Not in v1

Changing signers inside Trezo, parallel signing, unfunded recipients, recipients that need memos, batch or scheduled payments, email notifications, hardware wallets, Mainnet, smart contracts.

## Definition of done

- All 15 proofs in [07-testing.md](07-testing.md) pass, with evidence
- At least one 2-of-3 payment is publicly verifiable
- No secret is in the repository, history or demo material
- A new developer can run it from the README
