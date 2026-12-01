# Trezo

Multi-signature treasury for organizations on **Stellar Testnet**. Trezo coordinates payments; Stellar authorizes them.

Architecture and decisions: [docs/](docs/README.md)

## Run it

Needs Node 22.12+, pnpm, Docker and the [Freighter](https://www.freighter.app) extension set to Testnet.

1. `pnpm install`
2. `pnpm run setup` creates `.env`, starts Postgres, builds and migrates
3. `pnpm dev` starts the API, worker and web app

Open http://localhost:3000.

## First payment

1. Each signer makes their own Freighter account and signs in once
2. One of you makes an extra, **separate** Freighter account for the treasury
3. Create an organization, use that account, fund it, and add the signers
4. Sign the setup with the treasury account. Its own key stops working after this
5. Propose a payment, approve it, sign it, and execute it

## Test

| Command | What it does |
|---|---|
| `pnpm test` | Unit and integration tests (needs the database) |
| `pnpm test:ui` | Three browsers through the whole app on live Testnet (needs Chrome) |
| `pnpm test:testnet` | Backend workflow on live Testnet |
| `pnpm secrets:scan` | Looks for secret seeds in the project |

Signing keys stay in each signer's wallet. Never put one in this repository.
