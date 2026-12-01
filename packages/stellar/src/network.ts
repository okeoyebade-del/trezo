import { Networks } from "@stellar/stellar-sdk";

export const TESTNET_PASSPHRASE: string = Networks.TESTNET;

/** Trezo only ever works on Testnet. */
export function assertTestnet(passphrase: string): void {
  if (passphrase !== TESTNET_PASSPHRASE) throw new Error("Trezo runs on Stellar Testnet only");
}
