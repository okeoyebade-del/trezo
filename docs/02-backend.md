# Backend plan (NestJS)

## Entry points

| Process | Does |
|---|---|
| `api` | Serves HTTP under `/api/v1` |
| `worker` | Reconciles and syncs on timers; no HTTP |

## Modules

| Module | Responsibility | Depends on |
|---|---|---|
| `ConfigModule` | Validate environment; refuse non-Testnet passphrases | - |
| `DatabaseModule` | Drizzle, transactions, migrations | Config |
| `StellarModule` | Horizon gateway, builder, decoder, verifier | Config |
| `AuthModule` | SEP-10 challenges, sessions, guards | Database, Stellar |
| `OrganizationsModule` | Organizations, members, app roles | Auth, Audit |
| `TreasuriesModule` | Setup, linking, signer sync | Stellar, Audit |
| `ProposalsModule` | Create, decide, cancel | Treasuries, Audit |
| `EnvelopesModule` | Build, collect signatures, void | Proposals, Stellar, Audit |
| `ExecutionModule` | Submit, reconcile, detect dead envelopes | Envelopes, Stellar, Audit |
| `AuditModule` | Append and read events | Database |
| `WorkflowService`, `SyncService` | Shared state changes, locks and treasury sync | Audit, Stellar |
| `HealthModule` | Liveness, database, Horizon lag | Database, Stellar |

In code, the business services share one `DomainModule`, used by both the API and the worker. Controllers only validate and delegate. Services own transactions. State rules live in `packages/core`, where they can be tested without NestJS.

## Authentication

1. The client requests a challenge for its public key.
2. The server returns a SEP-10 challenge signed by its own SEP-10 key.
3. The wallet signs it and the client posts it back.
4. The server verifies that **this exact key** signed, consumes the challenge, and creates a session.

- Verification checks the key itself, not account thresholds, so unfunded signers can log in.
- Sessions are random opaque tokens. Only their hash is stored, so they can be revoked.
- The cookie is `HttpOnly`, `Secure`, `SameSite=Lax`. It expires after 12 hours.
- The web app proxies `/api` to NestJS, so the cookie stays first-party and CORS is off.
- State-changing requests also check `Origin`.
- The SEP-10 server key has no authority over any treasury.

## Permissions

App roles come from the database. Signer status comes from the chain. A person can have both.

| Action | Viewer | Proposer | Admin | On-chain signer |
|---|:-:|:-:|:-:|:-:|
| View organization data | ✓ | ✓ | ✓ | ✓ |
| Create proposal | | ✓ | ✓ | ✓ |
| Cancel own proposal | | ✓ | ✓ | ✓ |
| Cancel any proposal | | | ✓ | |
| Approve or reject | | | | ✓ |
| Start signing, sign, execute | | | | ✓ |
| Manage members and titles | | | ✓ | |
| Set up a treasury | | | ✓ | |

Being an admin never grants approval or signing rights. Titles such as "Treasurer" are labels only.

Every query is scoped by organization. Requests for another organization's records return 404.

## API

### Auth
| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/challenge` | Get a challenge |
| POST | `/auth/verify` | Verify and start a session |
| GET | `/auth/me` | Current user, memberships, signer status, pending invitations |
| PATCH | `/auth/me` | Set your own display name |
| POST | `/auth/logout` | Revoke session |

### Organizations
| Method | Path | Purpose |
|---|---|---|
| POST | `/organizations` | Create; creator becomes admin |
| GET | `/organizations/:orgId` | Details |
| GET, POST | `/organizations/:orgId/members` | List, invite by public key |
| PATCH, DELETE | `/organizations/:orgId/members/:memberId` | Change role or title, remove |
| GET | `/organizations/:orgId/audit` | Audit history, filter and export |
| GET | `/organizations/:orgId/audit/verify` | Recompute the hash chain |

### Treasuries
| Method | Path | Purpose |
|---|---|---|
| POST | `/organizations/:orgId/treasuries` | Start setup, or link an existing multisig account |
| POST | `/treasuries/:id/signers` | Add a planned signer (setup only) |
| DELETE | `/treasuries/:id/signers/:key` | Remove a planned signer (setup only) |
| POST | `/treasuries/:id/setup-transaction` | Build the setup transaction |
| POST | `/treasuries/:id/setup-transaction/submit` | Check it matches, then submit |
| GET | `/treasuries/:id` | Balances, signers, thresholds, sync time |
| POST | `/treasuries/:id/sync` | Refresh from Horizon |

Linking is accepted only if live settings meet the rules in [04-stellar.md](04-stellar.md).

### Proposals
| Method | Path | Purpose |
|---|---|---|
| POST | `/treasuries/:id/proposals` | Create (`Idempotency-Key` required) |
| GET | `/treasuries/:id/proposals` | List and filter |
| GET | `/proposals/:id` | Detail, decisions, both progress values |
| PUT | `/proposals/:id/decision` | Approve or reject |
| POST | `/proposals/:id/cancel` | Cancel with a reason |
| POST | `/proposals/:id/duplicate` | Copy into a new proposal |

### Envelopes and execution
| Method | Path | Purpose |
|---|---|---|
| POST | `/proposals/:id/envelope` | Start signing: build or return the live envelope |
| GET | `/envelopes/:id` | Unsigned XDR, hash, expiry, who signed |
| POST | `/envelopes/:id/signatures` | Submit signed XDR |
| POST | `/envelopes/:id/execute` | Submit to Stellar (the envelope ID makes it idempotent) |
| GET | `/treasuries/:id/transactions` | Submitted, successful and failed |

Signature bytes are never returned by any endpoint.

## Errors

Format: `{ code, message, details }`. Codes are stable and `message` is safe to show.

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Bad address, amount or asset |
| `NOT_A_SIGNER` | 403 | Caller is not a current on-chain signer |
| `INVALID_STATE` | 409 | Action not allowed in this state |
| `SIGNING_SLOT_BUSY` | 409 | Another payment is being signed |
| `INSUFFICIENT_SIGNATURES` | 409 | Signed weight is below threshold |
| `ENVELOPE_STALE` | 409 | Transaction can no longer execute |
| `SIGNER_CONFIG_CHANGED` | 409 | Live settings changed; counts were refreshed |
| `SIGNATURE_INVALID` | 422 | Not a valid signature for the stored hash |
| `TRANSACTION_MISMATCH` | 422 | Signed transaction differs from the stored one |
| `PREFLIGHT_FAILED` | 422 | No trustline, low balance, missing account |
| `HORIZON_UNAVAILABLE` | 503 | Cannot read the chain, so nothing proceeds |

A repeated execute call returns 200 with the existing hash and state. It is not an error.

## Services with critical ordering

**Decide:** refresh signers, lock proposal, check caller's live weight, save decision, recompute state, append audit event, commit.

**Build envelope:** refresh account, lock treasury row, check slot and proposal state, preflight, build, save XDR and hash, append audit event, commit.

**Add signature:** lock envelope, check state and expiry, verify, save, recompute weight, append audit event, commit.

**Execute:**
1. Refresh account and preflight.
2. Lock the proposal and envelope. If already `SUBMITTED` or final, return the existing result.
3. Recompute live signed weight and choose the minimal signature set.
4. Save `SUBMITTED`, the exact signed XDR, an attempt row, the next check time and the audit event. **Commit.**
5. Send to Horizon.
6. Record the response. Only reconciliation sets the final state.

Cancel takes the same locks in the same order, so cancel and execute cannot both win. No network call is made while holding a lock.

Lock order is always treasury, then proposal, then envelope.

## Worker jobs

| Job | Trigger | Does |
|---|---|---|
| Reconcile | Every 2 seconds, for envelopes that are due | Look up hash; finalize, resend the same XDR, or mark stale. Includes voided ones |
| Setups | Every 5 seconds | Confirm pending treasury setups |
| Sync | Every minute, and on demand | Refresh signers, thresholds and balances; record drift |
| Cleanup | Daily | Expired challenges and sessions |

Handlers are safe to run twice. A crash after commit but before sending is repaired by reconciliation.

## Logging

Not built yet: structured JSON logs with request, organization, proposal and envelope IDs. Never log session tokens, signed XDR or signature bytes.
