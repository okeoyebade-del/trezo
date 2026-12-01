import { parseBalance } from "@trezo/core";
import { decodeResult, type ResultCodes } from "./envelope.js";
import { TESTNET_PASSPHRASE, assertTestnet } from "./network.js";

export interface AccountBalance {
  code: string;
  issuer: string | null;
  balance: bigint;
  limit: bigint | null;
  buyingLiabilities: bigint;
  sellingLiabilities: bigint;
  authorized: boolean;
}

export interface AccountState {
  accountId: string;
  sequence: bigint;
  sequenceLedger: number;
  lastModifiedLedger: number;
  thresholds: { low: number; med: number; high: number };
  signers: { key: string; type: string; weight: number }[];
  balances: AccountBalance[];
  /** Native stroops that must stay in the account. */
  minimumBalance: bigint;
  memoRequired: boolean;
}

export interface LedgerTransaction {
  hash: string;
  successful: boolean;
  ledger: number;
  feeCharged: bigint;
  result: ResultCodes;
}

export interface NetworkState { latestLedger: number; latestLedgerClosedAt: bigint }

export interface SubmitResponse {
  status: "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR";
  result: ResultCodes | null;
}

export interface StellarGateway {
  getAccount(accountId: string): Promise<AccountState | null>;
  getTransaction(hash: string): Promise<LedgerTransaction | null>;
  getNetwork(): Promise<NetworkState>;
  submit(signedXdr: string): Promise<SubmitResponse>;
}

/** The chain could not be read or the outcome is unknown. Never means "failed". */
export class HorizonUnavailableError extends Error {}

const BASE_RESERVE = 5_000_000n;
// 64 zero-padded hex characters, exactly as Horizon prints them.
const HASH = /^[0-9a-f]{64}$/;

export class HorizonGateway implements StellarGateway {
  constructor(private readonly baseUrl: string, private readonly timeoutMs = 10_000) {}

  private async request(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
    try {
      const response = await fetch(new URL(path, this.baseUrl), {
        ...init,
        headers: { accept: "application/json", ...init.headers },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return { status: response.status, body: await response.json() };
    } catch (error) {
      throw new HorizonUnavailableError(`Horizon request failed: ${(error as Error).message}`);
    }
  }

  private async read(path: string): Promise<any | null> {
    const { status, body } = await this.request(path);
    if (status === 404) return null;
    if (status !== 200) throw new HorizonUnavailableError(`Horizon returned ${status}`);
    return body;
  }

  async getAccount(accountId: string): Promise<AccountState | null> {
    const a = await this.read(`/accounts/${accountId}`);
    if (!a) return null;
    return {
      accountId: a.account_id,
      sequence: BigInt(a.sequence),
      sequenceLedger: Number(a.sequence_ledger ?? a.last_modified_ledger),
      lastModifiedLedger: Number(a.last_modified_ledger),
      thresholds: { low: a.thresholds.low_threshold, med: a.thresholds.med_threshold, high: a.thresholds.high_threshold },
      signers: a.signers.map((s: any) => ({ key: s.key, type: s.type, weight: s.weight })),
      balances: a.balances
        .filter((b: any) => b.asset_type !== "liquidity_pool_shares")
        .map((b: any): AccountBalance => ({
          code: b.asset_type === "native" ? "XLM" : b.asset_code,
          issuer: b.asset_type === "native" ? null : b.asset_issuer,
          balance: parseBalance(b.balance),
          limit: b.limit === undefined ? null : parseBalance(b.limit),
          buyingLiabilities: parseBalance(b.buying_liabilities ?? "0"),
          sellingLiabilities: parseBalance(b.selling_liabilities ?? "0"),
          authorized: b.asset_type === "native" ? true : b.is_authorized !== false,
        })),
      minimumBalance:
        BigInt(2 + a.subentry_count + (a.num_sponsoring ?? 0) - (a.num_sponsored ?? 0)) * BASE_RESERVE,
      memoRequired: a.data?.["config.memo_required"] === "MQ==",
    };
  }

  async getTransaction(hash: string): Promise<LedgerTransaction | null> {
    if (!HASH.test(hash)) throw new Error("Invalid transaction hash");
    const t = await this.read(`/transactions/${hash}`);
    if (!t) return null;
    return {
      hash: t.hash, successful: t.successful, ledger: Number(t.ledger),
      feeCharged: BigInt(t.fee_charged), result: decodeResult(t.result_xdr),
    };
  }

  async getNetwork(): Promise<NetworkState> {
    const root = await this.read("/");
    if (!root) throw new HorizonUnavailableError("Horizon root is missing");
    assertTestnet(root.network_passphrase);
    return {
      latestLedger: Number(root.history_latest_ledger),
      latestLedgerClosedAt: BigInt(Math.floor(Date.parse(root.history_latest_ledger_closed_at) / 1000)),
    };
  }

  async submit(signedXdr: string): Promise<SubmitResponse> {
    assertTestnet(TESTNET_PASSPHRASE);
    const { status, body } = await this.request("/transactions_async", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tx: signedXdr }).toString(),
    });
    const tx = body?.tx_status as SubmitResponse["status"] | undefined;
    if (tx === "PENDING" || tx === "DUPLICATE" || tx === "TRY_AGAIN_LATER" || tx === "ERROR") {
      const resultXdr = body.error_result_xdr ?? body.errorResultXdr;
      return { status: tx, result: resultXdr ? decodeResult(resultXdr) : null };
    }
    throw new HorizonUnavailableError(`Unexpected submission response (${status})`);
  }
}
