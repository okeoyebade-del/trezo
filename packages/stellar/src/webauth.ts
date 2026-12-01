import { Keypair, WebAuth } from "@stellar/stellar-sdk";
import { transactionHash } from "./envelope.js";
import { TESTNET_PASSPHRASE } from "./network.js";

export interface WebAuthConfig { signingSecret: string; domain: string }
const CHALLENGE_SECONDS = 300;

export function buildChallenge(config: WebAuthConfig, publicKey: string) {
  const xdr = WebAuth.buildChallengeTx(
    Keypair.fromSecret(config.signingSecret), publicKey, config.domain, CHALLENGE_SECONDS, TESTNET_PASSPHRASE, config.domain);
  return { xdr, hash: transactionHash(xdr), expiresAt: new Date(Date.now() + CHALLENGE_SECONDS * 1000) };
}

/**
 * Confirms this exact key signed the challenge. Account thresholds are not
 * consulted: we prove control of a key, and the key may be an unfunded account.
 */
export function verifyChallenge(config: WebAuthConfig, signedXdr: string): { publicKey: string; hash: string } {
  const server = Keypair.fromSecret(config.signingSecret).publicKey();
  const { clientAccountID } = WebAuth.readChallengeTx(signedXdr, server, TESTNET_PASSPHRASE, config.domain, config.domain);
  const found = WebAuth.verifyChallengeTxSigners(
    signedXdr, server, TESTNET_PASSPHRASE, [clientAccountID], config.domain, config.domain);
  if (!found.includes(clientAccountID)) throw new Error("Challenge is not signed by this key");
  return { publicKey: clientAccountID, hash: transactionHash(signedXdr) };
}
