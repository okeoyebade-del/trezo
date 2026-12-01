# Architecture

## System

```mermaid
flowchart LR
  subgraph Signer["Signer's device"]
    Web["Trezo web (Next.js)"]
    Wallet["Wallet (holds the key)"]
  end
  Web <-->|"unsigned XDR / signed XDR"| Wallet
  Web -->|"/api, same origin"| API["API (NestJS)"]
  API --> DB[(Postgres)]
  Worker["Worker (NestJS)"] --> DB
  API --> Horizon["Horizon Testnet"]
  Worker --> Horizon
```

| Part | Responsibility | Must not |
|---|---|---|
| Web | Screens, transaction review, opening the wallet | Hold keys, or decide whether a payment is allowed |
| Wallet | Hold the signer's key and sign | - |
| API | Login, permissions, proposals, envelopes, signature checks, submission | Hold treasury keys, or call a payment successful without a ledger result |
| Worker | Reconcile submissions, sync accounts, watch voided hashes | Create envelopes or approve anything |
| Postgres | Workflow state, audit log, due work | Be treated as the authority on signers or thresholds |
| Horizon | Source of truth for signers, thresholds, balances and results | - |

The API and worker are one NestJS codebase with two entry points, so they share the same rules.

## Stack

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript, ESM | NestJS 12 and Stellar SDK 17 are ESM packages |
| Runtime | Node 24 (minimum 22.12) | Stellar SDK requires 22.12 or later |
| Web | Next.js 16, Tailwind, TanStack Query | Server state dominates the UI |
| API | NestJS 12 | Clear modules, guards and dependency injection |
| Database | Postgres 17 | Row locks and partial unique indexes enforce the safety rules |
| Data access | Drizzle | Exposes row locks and partial indexes directly |
| Jobs | The `envelopes` table, claimed with `SKIP LOCKED` | A job cannot be lost separately from its payment; no Redis or extra queue |
| Validation | Zod in a shared package | Web and API share one contract |
| Stellar | `@stellar/stellar-sdk` 17, Horizon | Classic multisig; also provides SEP-10 helpers |
| Wallets | Stellar Wallets Kit, Freighter as the tested wallet | One interface for several wallets |
| Tests | Vitest, Playwright | |

## Repository layout

```
apps/
  api/          NestJS: API and worker entry points
  web/          Next.js dashboard
packages/
  core/         state machines, weight rules, signature selection (pure, no I/O)
  stellar/      transaction building, decoding, verification, Horizon gateway
  contracts/    Zod schemas and shared types
docs/
```

`packages/stellar` decodes transactions for both the API and the web app. The browser uses it to check independently what it is about to sign.

## Two state machines

A proposal is a decision inside Trezo. An envelope is a specific Stellar transaction. They are stored and displayed separately.

### Proposal

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> APPROVED: approved weight >= threshold
  PENDING --> REJECTED: threshold no longer reachable
  PENDING --> CANCELLED
  APPROVED --> CANCELLED: before submission
  APPROVED --> PENDING: signer change lowers approved weight
```

- **Approved weight** is the sum of current on-chain weights of signers who approved.
- **Rejected** means `total signer weight - rejected weight < threshold`.
- A signer may change a decision while the proposal is `PENDING`. Both decisions stay in the audit log.
- `REJECTED` and `CANCELLED` are final.
- If a signer change returns a proposal to `PENDING`, an unsubmitted envelope becomes `VOID`. A `SUBMITTED` envelope is left alone, and the proposal does not move until its result is known.

### Envelope

```mermaid
stateDiagram-v2
  [*] --> COLLECTING
  COLLECTING --> READY: signed weight >= threshold
  READY --> COLLECTING: live weights changed
  READY --> SUBMITTED: hash saved, then sent
  SUBMITTED --> SUCCESSFUL: in ledger, succeeded
  SUBMITTED --> FAILED: in ledger, failed
  SUBMITTED --> COLLECTING: refused, too few valid signatures
  COLLECTING --> STALE: proven dead
  READY --> STALE: proven dead
  SUBMITTED --> STALE: proven dead
  COLLECTING --> VOID: proposal cancelled or no longer approved
  READY --> VOID: proposal cancelled or no longer approved
  COLLECTING --> SUCCESSFUL: submitted outside Trezo
  READY --> SUCCESSFUL: submitted outside Trezo
```

- `SUCCESSFUL` and `FAILED` are set only from a ledger result, and both are final.
- A transaction submitted outside Trezo can also land as `FAILED`.
- `STALE` means the transaction can never reach the ledger. The proposal may get a new envelope with fresh signatures. See "Proven dead" in [04-stellar.md](04-stellar.md).
- A `FAILED` payment cannot be retried. The user duplicates it as a new proposal that needs new approvals.

### Status shown to users

| Shown | Proposal | Envelope | Money moved? |
|---|---|---|---|
| Pending approval | PENDING | none | No |
| Rejected | REJECTED | none or VOID | No |
| Cancelled | CANCELLED | none or VOID | No |
| Approved, queued | APPROVED | none or STALE | No |
| Approved, collecting signatures | APPROVED | COLLECTING | No |
| Approved, ready to execute | APPROVED | READY | No |
| Submitted, awaiting ledger | APPROVED | SUBMITTED | Not known yet |
| Successful | APPROVED | SUCCESSFUL | **Yes** |
| Failed on Stellar | APPROVED | FAILED | No, but the fee was charged |

If a voided transaction lands because signers acted outside Trezo, show the ledger result and an "Executed outside workflow" alert.

## Full flow

```mermaid
sequenceDiagram
  participant P as Proposer
  participant S as Signers
  participant A as API
  participant H as Horizon
  P->>A: Create proposal
  A->>H: Check recipient, asset, balance
  S->>A: Approve (app decision)
  A->>H: Re-read signers and weights
  Note over A: Threshold met: APPROVED
  S->>A: Start signing
  A->>A: Build and store one envelope
  A-->>S: Unsigned XDR
  S->>S: Check it, then sign in wallet
  S->>A: Signed XDR
  A->>A: Verify against the stored hash
  S->>A: Execute
  A->>A: Save SUBMITTED and hash
  A->>H: Submit
  A->>H: Worker looks up hash
  H-->>A: Ledger result
```

## Why one payment signs at a time

Every treasury transaction uses the account's next sequence number. If two payments were signed together, the first to execute would make the other's signatures useless. So each treasury has one signing slot, and other approved proposals wait.

This also adds on-chain safety: two envelopes with the same sequence number can never both execute.

The cost is that a slow signer holds up the queue, for at most the 24-hour window. Any eligible user can cancel to free the slot. Separate channel accounts could allow parallel payments later.
