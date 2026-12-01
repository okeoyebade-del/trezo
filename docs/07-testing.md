# Testing plan

## Levels

| Level | Covers | Network |
|---|---|---|
| Unit | State machines, weight rules, signature selection, hashing | None |
| Integration | API, Postgres locks and constraints, jobs | Fake Horizon |
| Testnet | Real setup, payments and failures | Testnet |
| End to end | Screens with a test wallet adapter | Fake Horizon |
| Manual | Freighter with three real profiles | Testnet |

Testnet tests run on demand and nightly, not on every commit, because Testnet can be slow or reset.

The test wallet adapter exists only in test builds. CI checks that production builds exclude it.

## Required proof

| # | Requirement | Test | Evidence |
|---|---|---|---|
| 1 | Treasury with several signers | T-01 Setup 2-of-3 | Setup hash |
| 2 | Threshold defined and inspectable | T-02 Read account directly from Horizon | Account JSON |
| 3 | Create proposal | T-03 | Audit event |
| 4 | Proposal details correct | T-04 Compare input, database, envelope and ledger | Test report |
| 5 | Review and approve | T-05 Two signers approve | Audit events |
| 6 | Approvals tracked | T-06 0, 1, 2 of 2, and mixed weights | Test report |
| 7 | Payment executes | T-07 2-of-3 payment | Transaction hash |
| 8 | Independently verifiable | T-08 Check hash, signatures and memo without Trezo | Explorer, Horizon JSON |
| 9 | Insufficient signatures fail | T-09a API refuses; T-09b one-signature envelope sent straight to Horizon is refused | API response, Horizon result code |
| 10 | Rejected cannot proceed | T-10 Every envelope and execute route | Test report |
| 11 | Cancelled cannot proceed | T-11 Before and during signing | Test report |
| 12 | Invalid transactions handled | T-12 Table below | Test report |
| 13 | No duplicates | T-13 Table below | Ledger payment count |
| 14 | Dashboard records everything | T-14 One payment per outcome | Screenshots |
| 15 | Full workflow | T-15 Demo script | Recording |

### T-12 invalid cases

Malformed address; treasury as recipient; zero, negative or 8-decimal amount; unknown asset; missing recipient; no trustline; unauthorized or full trustline; underfunded; expired; stale sequence; wrong network; altered XDR; signature from a non-signer; signature for another transaction; too many signatures; a payment that lands and fails.

The last case bypasses preflight by removing the recipient's trustline between preflight and submission.

### T-13 duplicate cases

| Case | Expected |
|---|---|
| 20 simultaneous execute calls | One ledger payment, same hash returned |
| Execute again after success | Existing result |
| Timeout after Horizon accepted it | One payment |
| Crash after commit, before send | Worker sends once |
| Crash after send, before recording | Worker finds it by hash |
| Cancel and execute together | Exactly one wins |
| Rebuild while the old one could still land | Refused |
| Direct insert of a second live envelope | Database refuses |

### Other critical cases

- Signer removed after approving, and after signing
- Threshold raised while `READY`
- Voided transaction submitted outside Trezo raises an alert
- Horizon unavailable or behind: nothing is marked failed or stale
- Every role against every endpoint, across two organizations
- Audit rows cannot be updated or deleted; a modified chain fails verification
- API responses and logs contain no signature bytes
- Repository secret scan is clean

## Full-stack test

`pnpm test:ui` drives the real web app, API and worker with three separate browsers on live Testnet: sign-in, setup, payment, wrong wallet, declined signature, swapped recipient, double click, rejection, cancellation, access, phone widths and security headers. The test wallet signs in the test process, so keys never enter a page.

## Demo script

Three people, or three Freighter profiles: Ada, Ben and Chi.

1. Show the treasury account before setup on the explorer.
2. All three verify their keys. Set 2-of-3. Show the result on Horizon.
3. Ada proposes a payment.
4. Ada and Ben approve. Point out: approved, **no money moved**.
5. Ada signs. Execute is refused: 1 of 2 signatures.
6. Submit the one-signature transaction directly to Horizon. Stellar refuses it.
7. Ben signs. Execute. Click again: same hash.
8. Open the explorer; check recipient, amount, two signatures and memo.
9. Create a second proposal; Ben and Chi reject it. Show that execution is blocked.
10. Create a third; cancel it during signing.
11. Show a payment that failed on Stellar.
12. Walk through the audit history.

## Evidence

Store under `docs/evidence/`: treasury address, hashes, Horizon account and transaction JSON, test reports, screenshots. A Testnet reset would break explorer links, so saved JSON and screenshots are required.

Fill in hashes only from real runs.
