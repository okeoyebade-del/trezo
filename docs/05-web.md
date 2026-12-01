# Web app (Next.js)

Built in `apps/web`. What differs from the plan below:

- **Styling** is the approved design's CSS, scoped per surface, with Motion for animation. Tailwind is not used.
- **Routes:** `/login`; `/app`; `/app/[org]` is the board; then `summary`, `transactions`, `signers`, `audit`, `members` and `setup`. A proposal opens in a side panel with its own link (`?p=<id>`).
- **Wallet:** Freighter directly, behind a small adapter. Other wallets can be added there.
- **Test wallet:** compiled in only when `NEXT_PUBLIC_TEST_WALLET=1` at build time. Its code is not in normal browser bundles.
- **Checked before signing:** the panel shows what the browser decoded from the transaction itself. A mismatch disables signing.
- **Content Security Policy:** scripts need a per-request nonce, so every page renders on demand.
- `API_INTERNAL_URL` is read **at build time** by Next.js rewrites. Build with the right value.

## Principles

1. **Approval and execution look different.** Every payment shows two progress bars: "Trezo approval" and "Stellar execution".
2. **Green means the ledger confirmed it.** Approved proposals use a neutral color.
3. **Show what is being signed.** Decode the transaction before the wallet opens.
4. **Always show the next action** and who is blocking it.
5. A visible **Testnet** label appears on every screen.

## Routes

| Route | Screen |
|---|---|
| `/` | Product intro and connect wallet |
| `/app` | Choose or create organization |
| `/app/[org]` | Overview |
| `/app/[org]/treasury` | Account, signers, thresholds |
| `/app/[org]/treasury/setup` | Setup wizard |
| `/app/[org]/proposals` | List and filters |
| `/app/[org]/proposals/new` | Create |
| `/app/[org]/proposals/[id]` | Detail, approve, sign, execute |
| `/app/[org]/transactions` | Submitted, successful, failed |
| `/app/[org]/audit` | Audit history |
| `/app/[org]/members` | Members, roles, titles |

## Screens

**Overview:** balances; "Needs your action" (approve, sign, execute); the payment in the signing slot; queue; recent results; drift or network alerts.

**Treasury:** address with explorer link, balances, signer table (name, title, key, live weight, last verified), threshold in plain words ("Any 2 of 3 signers"), last sync and refresh. It also links to the Horizon account record for independent inspection.

**Setup wizard:**
1. Connect the dedicated treasury account
2. Fund it on Testnet
3. Add signers and wait for each to verify their key
4. Choose threshold and assets, with a lockout warning
5. Review every operation, sign, and confirm the on-chain result

**Create proposal:** recipient, asset, amount, purpose. Checks run inline; a review step comes before saving.

**Proposal detail:**
- Payment facts: recipient in full, asset with issuer, amount, purpose, ID, creator, date
- Trezo approval bar: received and still required, with each signer's decision
- Stellar execution bar: signed weight, expiry, hash, ledger, result
- One primary action for this viewer
- Timeline from the audit log

**Transactions:** proposal reference, recipient, amount, hash, explorer link, ledger, result reason. Only `SUCCESSFUL` rows are labelled paid.

**Audit:** filter by type, signer, proposal and date; each row is marked "App" or "Stellar"; CSV export.

## Progress wording

When all weights are 1: "1 of 2 approvals, 1 more needed".
With mixed weights: "Weight 3 of 5, 2 more needed".

| State | Approval bar | Execution bar |
|---|---|---|
| Pending | 1 of 2 approvals | Not started |
| Approved, queued | Approved in Trezo | Waiting for TRZ-0041 to finish |
| Collecting | Approved in Trezo | 1 of 2 signatures; no money has moved |
| Ready | Approved in Trezo | Ready to execute; no money has moved |
| Submitted | Approved in Trezo | Sent; waiting for a ledger |
| Successful | Approved in Trezo | Paid in ledger 6005070 |
| Failed | Approved in Trezo | Failed on Stellar: recipient has no trustline |
| Stale | Approved in Trezo | Signatures expired; sign again |
| Rejected | Rejected | Will not execute |
| Cancelled | Cancelled | Will not execute |

## Primary action

| Viewer and state | Button |
|---|---|
| Signer, pending, undecided | Approve / Reject |
| Signer, approved, slot free | Start signing |
| Signer, collecting, unsigned | Review and sign |
| Signer, ready | Execute payment |
| Submitted | None, live status |
| Failed | Duplicate as new proposal |
| Non-signer | None, shows who is needed |

Execute is disabled after one click. The server still enforces single execution.

## Wallet layer

A small adapter over Stellar Wallets Kit: connect, get address, sign transaction, get network.

Handle:
- Wallet missing: link to install
- Wrong network: ask to switch to Testnet
- Wallet account differs from the session: block and explain
- User declined: return quietly to the review screen
- Treasury account selected in normal use: explain that it can no longer sign

Freighter is the tested wallet. Others are best effort.

## Signing dialog

1. Fetch the unsigned XDR.
2. Decode it locally with `packages/stellar`.
3. Compare source, recipient, asset, amount, memo, operation count, time limit and network.
4. Show matching facts and the short hash. On any mismatch, block signing.
5. Open the wallet and post the result.

This guards against a compromised API. It does not guard against compromised web code, so signers should also check the details shown in the wallet.

## Data

- TanStack Query for server state; no global store.
- Poll every 3 seconds while `SUBMITTED`, every 15 seconds on open proposals, otherwise refetch on focus.
- No optimistic updates for decisions, signatures or execution.
- Validate forms with the shared Zod schemas.
- Amounts stay strings or `BigInt`, never JavaScript floats.
- Show "Last checked" when Horizon is unavailable; never guess a result.

## Components

`StatusBadge`, `DualProgress`, `SignerList`, `AddressDisplay` (full value, copy, explorer), `AmountDisplay`, `PrimaryAction`, `SigningDialog`, `Timeline`, `DriftBanner`, `TestnetBadge`, `TxHashLink`.

## Accessibility and layout

- WCAG 2.1 AA; status always has text, not just color.
- Full keyboard use, focus trapped in dialogs, live region for status changes.
- Works on mobile for reading and deciding. Signing depends on wallet support.
