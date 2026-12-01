import { Keypair, Networks, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { parseBalance } from "@trezo/core";
import { HorizonUnavailableError, type AccountState, type LedgerTransaction, type NetworkState, type StellarGateway, type SubmitResponse } from "@trezo/stellar";

const HIGH = new Set(["accountMerge"]);
const LOW = new Set(["bumpSequence", "allowTrust", "setTrustLineFlags", "claimClaimableBalance"]);

/** An in-memory network that follows Stellar's sequence, time, signature and extra-signature rules. */
export class FakeStellar implements StellarGateway {
  accounts = new Map<string, AccountState>();
  ledger = 1000;
  closedAt = BigInt(Math.floor(Date.now() / 1000));
  landed = new Map<string, LedgerTransaction>();
  payments: { hash: string; from: string; to: string; amount: string }[] = [];
  queue: { hash: string; tx: Transaction }[] = [];
  submissions: string[] = [];
  mode: "normal" | "down" | "lose-response" | "drop" | "try-again" = "normal";
  autoClose = true;
  beforeSubmit: (() => void | Promise<void>) | null = null;

  fund(id: string, xlm = "10000"): AccountState {
    const account: AccountState = { accountId: id, sequence: 4_294_967_296_000n, sequenceLedger: this.ledger, lastModifiedLedger: this.ledger,
      thresholds: { low: 0, med: 0, high: 0 }, signers: [{ key: id, type: "ed25519_public_key", weight: 1 }],
      balances: [{ code: "XLM", issuer: null, balance: parseBalance(xlm), limit: null, buyingLiabilities: 0n, sellingLiabilities: 0n, authorized: true }],
      minimumBalance: 10_000_000n, memoRequired: false };
    this.accounts.set(id, account);
    return account;
  }
  trust(id: string, code: string, issuer: string, balance: string, limit = "1000000"): void {
    this.accounts.get(id)!.balances.push({ code, issuer, balance: parseBalance(balance), limit: parseBalance(limit), buyingLiabilities: 0n, sellingLiabilities: 0n, authorized: true });
  }
  /** Changes an account as if its signers had used another tool. */
  edit(id: string, change: (a: AccountState) => void): void {
    this.tick();
    const a = this.accounts.get(id)!;
    change(a); a.lastModifiedLedger = this.ledger;
  }
  tick(seconds = 5): void { this.ledger++; this.closedAt += BigInt(seconds); }

  private up(): void { if (this.mode === "down") throw new HorizonUnavailableError("down"); }
  async getAccount(id: string) { this.up(); const a = this.accounts.get(id); return a ? structuredClone(a) : null; }
  async getTransaction(hash: string) { this.up(); return this.landed.get(hash) ?? null; }
  async getNetwork(): Promise<NetworkState> { this.up(); return { latestLedger: this.ledger, latestLedgerClosedAt: this.closedAt }; }

  async submit(xdr: string): Promise<SubmitResponse> {
    this.up();
    const hook = this.beforeSubmit; this.beforeSubmit = null; await hook?.();
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    const hash = Buffer.from(tx.hash()).toString("hex");
    this.submissions.push(hash);
    if (this.mode === "drop") throw new HorizonUnavailableError("timeout");
    if (this.mode === "try-again" || this.landed.has(hash)) return { status: "TRY_AGAIN_LATER", result: null };
    if (this.queue.some((q) => q.hash === hash)) return { status: "DUPLICATE", result: null };
    const bad = this.validate(tx);
    if (bad) return { status: "ERROR", result: { transaction: bad, operations: [] } };
    this.queue.push({ hash, tx });
    if (this.autoClose) this.close();
    if (this.mode === "lose-response") throw new HorizonUnavailableError("timeout");
    return { status: "PENDING", result: null };
  }

  private validate(tx: Transaction): string | null {
    const a = this.accounts.get(tx.source);
    if (!a) return "txNoAccount";
    if (tx.timeBounds && this.closedAt > BigInt(tx.timeBounds.maxTime)) return "txTooLate";
    if (BigInt(tx.sequence) !== a.sequence + 1n) return "txBadSeq";
    const used = tx.signatures.map(() => false);
    const check = (needed: number): boolean => {
      const pool = a.signers.filter((s) => s.weight > 0);
      let total = 0;
      for (const [i, d] of tx.signatures.entries()) {
        const at = pool.findIndex((s) => Keypair.fromPublicKey(s.key).verify(tx.hash(), d.signature.value));
        if (at < 0) continue;
        used[i] = true; total += pool[at]!.weight; pool.splice(at, 1);
        if (total >= needed) return true;
      }
      return false;
    };
    if (!check(a.thresholds.low)) return "txBadAuth";
    for (const op of tx.operations) {
      const setsSigners = op.type === "setOptions" && ("signer" in op || "masterWeight" in op || "medThreshold" in op);
      const needed = HIGH.has(op.type) || setsSigners ? a.thresholds.high : LOW.has(op.type) ? a.thresholds.low : a.thresholds.med;
      if (!check(needed)) return "txFailed";
    }
    return used.every(Boolean) ? null : "txBadAuthExtra";
  }

  close(): void {
    this.tick();
    for (const { hash, tx } of this.queue.splice(0)) {
      const a = this.accounts.get(tx.source)!;
      if (BigInt(tx.sequence) !== a.sequence + 1n) continue;
      a.sequence++; a.sequenceLedger = this.ledger; a.lastModifiedLedger = this.ledger;
      a.balances[0]!.balance -= 100n;
      const codes: string[] = [];
      for (const op of tx.operations as any[]) codes.push(this.applyOp(hash, a, op));
      const successful = codes.every((c) => c.endsWith("Success"));
      this.landed.set(hash, { hash, successful, ledger: this.ledger, feeCharged: 100n, result: { transaction: successful ? "txSuccess" : "txFailed", operations: codes } });
    }
    this.tick(); // Horizon moves past the ledger
  }

  private applyOp(hash: string, a: AccountState, op: any): string {
    if (op.type === "changeTrust") { a.balances.push({ code: op.line.code, issuer: op.line.issuer, balance: 0n, limit: parseBalance("1000000"), buyingLiabilities: 0n, sellingLiabilities: 0n, authorized: true }); return "changeTrustSuccess"; }
    if (op.type === "setOptions") {
      if (op.signer) a.signers.push({ key: op.signer.ed25519PublicKey, type: "ed25519_public_key", weight: op.signer.weight });
      if (op.masterWeight !== undefined) a.signers.find((s) => s.key === a.accountId)!.weight = op.masterWeight;
      if (op.medThreshold !== undefined) a.thresholds = { low: op.lowThreshold, med: op.medThreshold, high: op.highThreshold };
      return "setOptionsSuccess";
    }
    if (op.type === "bumpSequence") { a.sequence = BigInt(op.bumpTo); return "bumpSequenceSuccess"; }
    const to = this.accounts.get(op.destination);
    if (!to) return "paymentNoDestination";
    const same = (b: { code: string; issuer: string | null }) => b.code === op.asset.code && b.issuer === (op.asset.issuer ?? null);
    const from = a.balances.find(same), dest = to.balances.find(same), amount = parseBalance(op.amount);
    if (!dest) return "paymentNoTrust";
    if (!from || from.balance < amount) return "paymentUnderfunded";
    from.balance -= amount; dest.balance += amount;
    this.payments.push({ hash, from: a.accountId, to: op.destination, amount: op.amount });
    return "paymentSuccess";
  }
}
