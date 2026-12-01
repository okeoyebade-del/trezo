# Stellar plan

## Network facts

Checked on 30 November 2026.

| Fact | Value |
|---|---|
| Passphrase | `Test SDF Network ; September 2015` |
| Horizon | `https://horizon-testnet.stellar.org` |
| Protocol | 30 |
| Friendbot | `https://friendbot.stellar.org` |
| Explorer link | `https://stellar.expert/explorer/testnet/tx/{hash}` |
| Testnet resets | None left in 2026; 2027 dates not announced |
| RPC history | About 7 days, so Horizon is used for history |
| Signatures per transaction | 20 maximum |

| Operation | Threshold |
|---|---|
| Payment, Change Trust | Medium |
| Set Options on signers, thresholds or master weight; Account Merge | High |
| Bump Sequence | Low |

## Treasury rules

Trezo activates a treasury only if all of these hold on-chain:

- Low = medium = high = M, with M at least 2
- Master key weight is 0
- Total signer weight is at least M, and no single signer reaches M
- At most 20 signers, all ordinary public keys (no hash or pre-authorized signers)

Low must equal M because Bump Sequence uses the low threshold. Otherwise one signer could cancel other people's signed payments.

Equal thresholds mean a lost key can be replaced as long as M signers remain. If fewer than M keys survive, the funds and settings are **permanently locked**, and Trezo cannot recover them. Setup must say so.

## Setup

1. An admin creates a **dedicated** treasury account in their wallet. Trezo never generates or sees its secret.
2. Friendbot funds it.
3. Each planned signer logs in, which proves control of their key.
4. Trezo builds one transaction: Change Trust for each asset, Set Options to add each signer, then Set Options to set thresholds and master weight 0.
5. The wallet signs it with the treasury's master key.
6. Trezo checks that the signed transaction's hash matches the stored one, then submits.
7. Trezo re-reads the account. If it matches every rule, the treasury becomes `ACTIVE`.

Stellar checks all signatures before applying any operation, so the single master signature covers the whole transaction. It is atomic: the account is never half-configured.

Each signer and trustline raises the minimum balance, so setup shows the required reserve.

After activation the master key cannot sign for the account.

## Proposal checks

| Check | At creation | Before build and execute |
|---|:-:|:-:|
| Valid `G...` recipient, not the treasury | ✓ | |
| Positive amount, 7 decimals or fewer | ✓ | |
| Asset is configured for the treasury | ✓ | ✓ |
| Recipient exists on Testnet | ✓ | ✓ |
| Recipient trustline exists, is authorized, has room | ✓ | ✓ |
| Available balance covers amount, fee and reserve | Warn | ✓ |
| Recipient does not require a memo (SEP-29) | ✓ | ✓ |
| Similar recent proposal | Warn | |

Trezo uses the memo field for its own hash, so recipients that need a memo are not supported. Paying XLM to an unfunded account is also outside v1, because it needs a different operation.

## The envelope

| Field | Value |
|---|---|
| Source | Treasury account |
| Sequence | Account's current sequence + 1 |
| Operations | Exactly one Payment |
| Memo | Hash of the proposal content |
| Time bounds | No minimum; maximum 24 hours after build |
| Fee | Fixed maximum, with a margin for busy periods |

The memo is SHA-256 over a canonical encoding of proposal ID, treasury, recipient, asset, amount and purpose. Anyone holding the proposal can confirm which transaction paid it. The random UUID prevents guessing the purpose from the public hash.

The transaction hash excludes signatures. Changing which signatures are attached does not change the payment's identity.

## Signing

1. The API sends the **unsigned** XDR. It never includes other people's signatures.
2. The browser decodes it, recomputes the memo and hash, and compares every field with the proposal. Any difference blocks signing.
3. The wallet signs.
4. The API checks that the returned transaction hash equals the stored hash.
5. The API verifies the new signature with the caller's public key against that stored hash.
6. It saves only the signature, never the returned transaction.

A signer who rejected a proposal may not sign it in Trezo while that decision stands. A valid signer may sign whether or not they approved, as long as they did not reject.

## Choosing signatures

Stellar rejects unused signatures with `TX_BAD_AUTH_EXTRA`, so attaching all of them can fail.

Algorithm: start with valid signatures from current signers, sort by weight, add until the threshold is met, then remove any signature whose weight is not needed. Since all thresholds equal M, the remaining signatures are all used.

Test with mixed weights such as 1, 2, 3 and threshold 3.

## Submission

Use Horizon's asynchronous endpoint. Save the hash before sending.

| Response | Action |
|---|---|
| `PENDING` | Reconcile by hash |
| `DUPLICATE` | Reconcile by hash |
| `TRY_AGAIN_LATER`, timeout, 5xx | Result unknown. Look up hash, then resend the same XDR with backoff |
| `ERROR`: bad auth | Return to `COLLECTING`, refresh signers; same envelope and hash |
| `ERROR`: bad sequence | Look up hash first; it may already have landed |
| `ERROR`: too late | Look up hash, then apply the "Proven dead" rule |
| `ERROR`: low fee | Resend until it is accepted or expires |
| `ERROR`: anything else | Record it; keep reconciling until landed or proven dead |

A bad-sequence response is never treated as failure on its own.

**Observed on Testnet:** resubmitting a transaction that had already landed returned `TRY_AGAIN_LATER` every time, not `DUPLICATE` or a bad-sequence error. The response to a repeat says nothing about the payment, so the hash lookup always comes first.

## Reconciliation

Look up the hash on Horizon:

- **Found, successful:** check source, recipient, asset, amount and memo, then set `SUCCESSFUL` and save the ledger.
- **Found, failed:** set `FAILED` and save the transaction and operation codes. The sequence and fee were used.
- **Not found:** resend the same XDR, or mark `STALE` if proven dead.

## Proven dead

An envelope is dead only when its hash is **not found** and one of these is true:

1. Horizon has ingested a ledger that closed after `max_time`.
2. The account's sequence is at or past the envelope's sequence, and Horizon has ingested past the ledger where that happened.

Our clock is never used. Because Horizon may run several instances, check twice, at least 15 seconds apart. If Horizon is behind or unavailable, wait.

Read the account and network first and the transaction last. Otherwise our own payment could land between the two reads and look like someone else's.

A voided envelope is also checked before a replacement is built: it must be proven dead or share the replacement's sequence number.

A rebuilt envelope normally uses the same sequence number if it was never consumed, so even a logic error cannot make both land.

## Duplicate protection

| Layer | Protects against |
|---|---|
| One envelope ID per execution | Double clicks and retried requests |
| Row locks | Simultaneous execution |
| Partial unique indexes | Any code path creating a second live envelope |
| Save before send | Crashes mid-submission |
| Same XDR on retry | Network timeouts |
| Proven-dead rule | Rebuilding too early |
| Stellar sequence number | Two envelopes sharing a sequence |

## Drift and reset

Signers can act outside Trezo with other tools, and Stellar will honor them. Sync records any change, recalculates open proposals and flags `UNSAFE_CONFIG` if a treasury rule no longer holds.

If the account vanishes or the latest ledger moves backwards, mark treasuries `MISSING_ON_NETWORK`, keep history and stop execution.

## Escape hatch

If Trezo is unavailable, the treasury still works: M signers can build and sign a payment in Stellar Lab.

## Confirmed on live Testnet

The threshold, signature, setup and retry rules above were proven on 30 November 2026. See `evidence/`. Freighter's handling of setup, SEP-10 and hash memos is **not confirmed yet** and needs the web app.
