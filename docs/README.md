# Trezo documentation

Trezo lets an organization manage shared funds through a multi-signature treasury on Stellar Testnet.
Trezo coordinates payments. Stellar authorizes them.

Status: the backend and web app are built and connected, and proven together on live Testnet (see [evidence](evidence/)). Freighter itself has not been tried by hand yet.

| Doc | Read it for |
|---|---|
| [01-architecture.md](01-architecture.md) | System shape, main decisions, state machines |
| [02-backend.md](02-backend.md) | NestJS modules, API, worker jobs |
| [03-database.md](03-database.md) | Postgres tables, constraints, audit log |
| [04-stellar.md](04-stellar.md) | Treasury setup, signing, submission, reconciliation |
| [05-web.md](05-web.md) | Next.js screens, wallet flow, UI states |
| [06-security.md](06-security.md) | Threats, controls, known limits |
| [07-testing.md](07-testing.md) | Requirement-to-test map, demo script, evidence |
| [08-build-plan.md](08-build-plan.md) | Phases, environments, deployment, operations |
| [09-design.md](09-design.md) | Design research, rules, tokens, canvas link |

## Rules that never bend

1. No Trezo server or database ever holds a key that has authority over a treasury.
2. An approval in Trezo never moves money. Only signatures that meet the account's on-chain threshold do.
3. A proposal can produce at most one transaction that reaches the ledger.
4. A payment is "Successful" only after a ledger confirms it.
5. Every state change and its audit event are written in the same database transaction.
6. Testnet only. The server refuses to start with any other network passphrase.

## Working defaults

These can still change. The first three affect setup, so confirm them before phase 3.

| Topic | Default | Cost of changing later |
|---|---|---|
| Demo treasury | 2-of-3, each signer weight 1 | New treasury |
| Assets | XLM plus one test asset | Adding a trustline later needs a multi-signature transaction |
| Signer changes after setup | Detect and display only; not editable in v1 | New proposal type |
| Hosting | Railway or Render, with Postgres | Low |
| Rejection | Final once approval can no longer reach the threshold | Low |
| Signing window | 24 hours | Low |
