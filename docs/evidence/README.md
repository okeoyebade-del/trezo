# Evidence

Recorded on 1 December 2026 on the live site, https://usetrezo.xyz, with real transactions on Stellar Testnet.

**Video:** [demo/trezo-demo.mp4](demo/trezo-demo.mp4)

**Check it yourself:** `node scripts/verify-evidence.mjs` re-checks the account, payment and failure on Stellar. It uses no Trezo code.

| # | Requirement | Evidence |
|---|---|---|
| 1 | Treasury configured with multiple authorized signers | [Setup transaction](https://stellar.expert/explorer/testnet/tx/b284d97f3cc26dedd3a9418a5826e6b1730677779149588c6205576ca5bb66ae), [screenshot](demo/screens/01-signers-registered.png) |
| 2 | Threshold defined and independently inspected | [Account on Horizon](https://horizon-testnet.stellar.org/accounts/GANB2TYW72M25FWGBBDCH6R3XSNZA3WCQYFDWY7N3IO2EYQ7KYXEQHBE), [saved JSON](demo/horizon-treasury-account.json), [screenshot](demo/screens/02-treasury-summary.png) |
| 3 | Authorized user creates a proposal | `TRZ-0001`, [screenshot](demo/screens/04-proposal.png) |
| 4 | Correct recipient, asset, amount, purpose | 12.5 XLM, "Server hosting, Q4", [screenshot](demo/screens/04-proposal.png) |
| 5 | Signers review and approve | Ada and Ben, [screenshot](demo/screens/05-approved-not-paid.png) |
| 6 | Required and received approvals tracked | After one: 1 of 2, 1 needed. After two: 2 of 2. Money moved: no |
| 7 | Payment executes after the required signatures | Ledger 6012417, [screenshot](demo/screens/08-paid.png) |
| 8 | Multi-signature payment independently verifiable | [Transaction on Stellar Expert](https://stellar.expert/explorer/testnet/tx/ef48bb1e1709499c561798beda3351948a12ba4f4c2d25145bb868f8ecf94ebc), [saved JSON](demo/horizon-payment-transaction.json), [screenshot](demo/screens/09-explorer.png) |
| 9 | Insufficient signatures cannot execute | Trezo: `INSUFFICIENT_SIGNATURES`. Stellar, asked directly: `txBadAuth`. [Screenshot](demo/screens/07-one-signature.png) |
| 10 | Rejected or cancelled cannot proceed | `INVALID_STATE` every time, including a cancelled payment that was already fully signed. [Rejected](demo/screens/10-rejected.png), [cancelled](demo/screens/11-cancelled.png) |
| 11 | Invalid transactions handled | Refused before sending: 8+ decimals, missing account ([screenshot](demo/screens/03-invalid-refused.png)). [Failed on the ledger](https://stellar.expert/explorer/testnet/tx/1e482b676852b567a40d9ddcabb976108eb752c500a30684c055f584ddfff1c4), shown as failed and not retryable ([screenshot](demo/screens/12-failed-on-stellar.png)) |
| 12 | Repeated execution makes no duplicates | 21 execute requests at once, 1 payment on the ledger |
| 13 | Dashboard records everything | 43 audit events, record unbroken. [Audit](demo/screens/14-audit.png), [transactions](demo/screens/13-transactions.png), [CSV](demo/audit-history.csv) |
| 14 | Complete workflow demonstrated | [Video](demo/trezo-demo.mp4), 5 minutes, with [captions](demo/trezo-demo.vtt) |

## How it was recorded

- Three people (Ada, Ben, Chi) used three separate browsers and three separate keys.
- **A test wallet stood in for the Freighter extension.** The live site ran unmodified and made its normal Freighter calls. The stand-in answered them. Freighter itself was not used.
- Secret keys were created in memory, stayed outside every page, and were never shown or saved. The video shows public keys only.
- Waiting time was trimmed: pages loading, and results cards held on screen. No step was removed or reordered.
- Signing in the third proposal, and preparing the payment that fails, was done through the API off camera. The results are shown on screen.
- The recipient of the failing payment closed its account just before the payment applied, on purpose.

## Security

- Every signer controls their own key. Trezo's server holds none that can spend.
- `pnpm secrets:scan` finds no secret seeds in the project.
- All assets are Testnet assets with no monetary value.

## Testnet resets

Stellar lists no more Testnet resets for 2026. A later reset would break the explorer links, so the Horizon records are saved here as JSON, with screenshots.

## Other runs

| File | What |
|---|---|
| [phase-1-testnet.json](phase-1-testnet.json) | Stellar rules, 8 checks |
| [backend-testnet-e2e.json](backend-testnet-e2e.json) | Backend workflow, 13 checks |
| [web-testnet-e2e.json](web-testnet-e2e.json) | Web app with three browsers, 39 checks |
| [demo/proofs.json](demo/proofs.json) | This recording, 14 proofs |
