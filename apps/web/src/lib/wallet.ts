import { TESTNET_PASSPHRASE } from "@trezo/stellar";

export class WalletError extends Error {
  constructor(readonly reason: "MISSING" | "WRONG_NETWORK" | "WRONG_ACCOUNT" | "DECLINED" | "FAILED", message: string) { super(message); }
}

export interface Wallet {
  /** The account selected in the wallet, after checking it is on Testnet. */
  connect(): Promise<string>;
  /** Signs with exactly this account. Trezo never sees the key. */
  sign(xdr: string, address: string): Promise<string>;
}

const declined = (message: string) => /declin|reject|denied|cancel/i.test(message);

const freighter: Wallet = {
  async connect() {
    const f = await import("@stellar/freighter-api");
    const present = await f.isConnected();
    if (present.error || !present.isConnected) throw new WalletError("MISSING", "Freighter is not installed in this browser");
    const access = await f.requestAccess();
    if (access.error || !access.address) throw new WalletError("DECLINED", "Freighter did not share an account");
    const network = await f.getNetwork();
    if (network.error || network.networkPassphrase !== TESTNET_PASSPHRASE) throw new WalletError("WRONG_NETWORK", "Switch Freighter to Testnet, then try again");
    return access.address;
  },
  async sign(xdr, address) {
    const current = await this.connect();
    if (current !== address) throw new WalletError("WRONG_ACCOUNT", `Switch Freighter to ${address.slice(0, 6)}…${address.slice(-4)}, then try again`);
    const f = await import("@stellar/freighter-api");
    const result = await f.signTransaction(xdr, { networkPassphrase: TESTNET_PASSPHRASE, address });
    if (result.error || !result.signedTxXdr) {
      const message = String(result.error?.message ?? "");
      throw declined(message) ? new WalletError("DECLINED", "You declined in Freighter. Nothing was signed.") : new WalletError("FAILED", message || "Freighter could not sign this");
    }
    if (result.signerAddress && result.signerAddress !== address) throw new WalletError("WRONG_ACCOUNT", "Freighter signed with a different account");
    return result.signedTxXdr;
  },
};

declare global { interface Window { __trezoTestWallet?: { address(): Promise<string>; sign(xdr: string, address: string): Promise<string> } } }

/** Automated tests only. The flag is fixed at build time, so this is absent from normal builds. */
const test: Wallet = {
  async connect() {
    if (!window.__trezoTestWallet) throw new WalletError("MISSING", "No test wallet");
    return window.__trezoTestWallet.address();
  },
  async sign(xdr, address) {
    if ((await this.connect()) !== address) throw new WalletError("WRONG_ACCOUNT", `Switch your wallet to ${address.slice(0, 6)}…${address.slice(-4)}, then try again`);
    return window.__trezoTestWallet!.sign(xdr, address);
  },
};

export const wallet: Wallet = process.env.NEXT_PUBLIC_TEST_WALLET === "1" ? test : freighter;
