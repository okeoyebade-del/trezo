# Security plan

## Trust

| Component | Trusted for | Not trusted for |
|---|---|---|
| Stellar | Authorization and results | - |
| Signer's wallet | Keeping the key, showing the transaction | - |
| API | Workflow, confidentiality of partial signatures, availability | Moving money |
| Database | Workflow history | Signers, weights, results |
| Browser code | Local transaction check | Permissions |

If the API or database is fully compromised, an attacker still cannot create a payment without M signers. They could hide data, block work, or release a fully signed payment that has not expired.

## Threats and controls

| Threat | Control |
|---|---|
| One signer pays alone | On-chain threshold; no signer weight reaches M |
| Database edit marks a payment approved | Signatures are still required by Stellar |
| API swaps the recipient before signing | Browser compares decoded transaction; wallet shows it; memo binds the proposal |
| Client returns a different transaction | Hash must equal the stored hash |
| Forged approval | Session tied to a proven key; live signer check |
| Double execution | Seven layers in [04-stellar.md](04-stellar.md) |
| One signer uses up the sequence number | Low threshold equals M |
| Removed signer still approves | Live weights recomputed |
| Signatures leak before cancellation | Never returned by the API; 24-hour expiry; purged on void |
| Login replay | One-time, expiring challenge bound to domain and network |
| Session theft | HttpOnly cookie, revocation, short life |
| CSRF | SameSite plus Origin check |
| XSS | Strict CSP, no raw HTML, purpose shown as text |
| Cross-organization access | Scoped queries, 404 response, tests |
| Lockout during setup | Every key verified first; one atomic transaction |
| Mainnet by mistake | Passphrase check at startup, build, sign and submit |
| Request flooding | Rate limits per IP and key |

## Secrets

| Secret | Held by | Treasury authority |
|---|---|---|
| Signer keys | Each signer's wallet | Their weight only |
| Treasury master key | Admin's wallet | Full until setup, then none |
| SEP-10 server key | Server secret store | None |
| Database URL | Server secret store | None |

Repository rules:
- Ignore all `.env` files except `.env.example`, which has no real values.
- Secret scanning in pre-commit and CI, including Stellar `S...` seeds.
- Tests create throwaway keys at runtime and never print or save them.
- Review screenshots and recordings before publishing.
- Testnet keys get the same care as real ones.

## Known limits

1. **Signatures cannot be withdrawn.** Cancelling stops Trezo, but M signers can still act outside it. Trezo detects and reports this.
2. **Rejection is a workflow rule, not a chain rule.** Stellar does not know a proposal was rejected.
3. **Losing too many keys is permanent.**
4. **The audit chain detects edits but does not prevent a full rewrite** by someone who controls the database.
5. **Purpose text is stored unencrypted** in Postgres. Only its hash goes on-chain.
6. **Treasury addresses and payments are public** on Stellar.
