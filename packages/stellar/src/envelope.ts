import {
  Account, Keypair, Memo, Operation, Transaction, TransactionBuilder, hash, xdr,
} from "@stellar/stellar-sdk";
import { encodeProposalContent, formatAmount, type ProposalContent } from "@trezo/core";
import { toAsset } from "./addresses.js";
import { fromBase64, fromHex, toBase64, toHex } from "./bytes.js";
import { TESTNET_PASSPHRASE } from "./network.js";

export const FEE_PER_OPERATION = "100000";

export function proposalHash(content: ProposalContent): string {
  return toHex(hash(new TextEncoder().encode(encodeProposalContent(content))));
}

export interface BuiltTransaction { xdr: string; hash: string }

export interface PaymentEnvelopeInput {
  content: ProposalContent;
  /** The account's current sequence; the envelope uses the next one. */
  accountSequence: bigint;
  maxTime: bigint;
}

export function buildPaymentEnvelope(input: PaymentEnvelopeInput): BuiltTransaction {
  const { content } = input;
  const tx = new TransactionBuilder(new Account(content.treasury, input.accountSequence.toString()), {
    fee: FEE_PER_OPERATION,
    networkPassphrase: TESTNET_PASSPHRASE,
    memo: Memo.hash(proposalHash(content)),
    timebounds: { minTime: 0, maxTime: input.maxTime.toString() },
  })
    .addOperation(Operation.payment({
      destination: content.recipient,
      asset: toAsset(content.assetCode, content.assetIssuer),
      amount: formatAmount(content.amountStroops),
    }))
    .build();
  return { xdr: tx.toXDR(), hash: toHex(tx.hash()) };
}

export interface SetupInput {
  accountId: string;
  accountSequence: bigint;
  maxTime: bigint;
  threshold: number;
  signers: readonly { key: string; weight: number }[];
  assets: readonly { code: string; issuer: string }[];
}

/** One atomic transaction: trustlines, signers, then thresholds with the master key retired. */
export function buildSetupTransaction(input: SetupInput): BuiltTransaction {
  const builder = new TransactionBuilder(new Account(input.accountId, input.accountSequence.toString()), {
    fee: FEE_PER_OPERATION,
    networkPassphrase: TESTNET_PASSPHRASE,
    timebounds: { minTime: 0, maxTime: input.maxTime.toString() },
  });
  for (const a of input.assets) builder.addOperation(Operation.changeTrust({ asset: toAsset(a.code, a.issuer) }));
  for (const s of input.signers) {
    builder.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: s.key, weight: s.weight } }));
  }
  builder.addOperation(Operation.setOptions({
    masterWeight: 0, lowThreshold: input.threshold, medThreshold: input.threshold, highThreshold: input.threshold,
  }));
  const tx = builder.build();
  return { xdr: tx.toXDR(), hash: toHex(tx.hash()) };
}

export class EnvelopeError extends Error {
  constructor(readonly reason: "MALFORMED" | "MISMATCH" | "INVALID_SIGNATURE", message: string) { super(message); }
}

function parse(envelopeXdr: string): Transaction {
  let tx;
  try { tx = TransactionBuilder.fromXDR(envelopeXdr, TESTNET_PASSPHRASE); }
  catch { throw new EnvelopeError("MALFORMED", "Not a valid Stellar transaction"); }
  if (!(tx instanceof Transaction)) throw new EnvelopeError("MALFORMED", "Fee-bump transactions are not supported");
  return tx;
}

export const transactionHash = (envelopeXdr: string): string => toHex(parse(envelopeXdr).hash());

export function verifySignature(hashHex: string, publicKey: string, signatureBase64: string): boolean {
  const signature = fromBase64(signatureBase64);
  if (signature?.length !== 64) return false;
  try { return Keypair.fromPublicKey(publicKey).verify(fromHex(hashHex), signature); }
  catch { return false; }
}

/**
 * Pulls the caller's signature out of a wallet-signed transaction.
 * Only the signature is trusted: it is checked against the hash we stored,
 * and the rest of what came back is discarded.
 */
export function extractSignature(signedXdr: string, expectedHash: string, publicKey: string): string {
  const tx = parse(signedXdr);
  if (toHex(tx.hash()) !== expectedHash) {
    throw new EnvelopeError("MISMATCH", "The signed transaction is not the one Trezo prepared");
  }
  for (const decorated of tx.signatures) {
    const base64 = toBase64(decorated.signature.value);
    if (verifySignature(expectedHash, publicKey, base64)) return base64;
  }
  throw new EnvelopeError("INVALID_SIGNATURE", "No valid signature from your key was found");
}

/** Attaches exactly the given signatures to the stored, unsigned transaction. */
export function assembleEnvelope(unsignedXdr: string, signatures: readonly { key: string; signature: string }[]): string {
  const tx = parse(unsignedXdr);
  if (tx.signatures.length > 0) throw new EnvelopeError("MALFORMED", "Stored transaction must be unsigned");
  for (const s of signatures) tx.addSignature(s.key, s.signature);
  return tx.toXDR();
}

export interface DecodedEnvelope {
  hash: string;
  source: string;
  sequence: string;
  fee: string;
  memoHash: string | null;
  minTime: string | null;
  maxTime: string | null;
  signatureCount: number;
  hasOtherConditions: boolean;
  operations: { type: string; source: string | null; destination?: string; assetCode?: string; assetIssuer?: string | null; amount?: string }[];
}

export function decodeEnvelope(envelopeXdr: string): DecodedEnvelope {
  const tx = parse(envelopeXdr);
  return {
    hash: toHex(tx.hash()),
    source: tx.source,
    sequence: tx.sequence,
    fee: tx.fee,
    memoHash: tx.memo.type === "hash" ? toHex(tx.memo.value as Uint8Array) : null,
    minTime: tx.timeBounds?.minTime ?? null,
    maxTime: tx.timeBounds?.maxTime ?? null,
    signatureCount: tx.signatures.length,
    hasOtherConditions: Boolean(
      tx.ledgerBounds || tx.minAccountSequence || (tx.minAccountSequenceAge ?? 0n) > 0n ||
      (tx.minAccountSequenceLedgerGap ?? 0) > 0 || tx.extraSigners?.length),
    operations: tx.operations.map((op) => op.type === "payment"
      ? { type: op.type, source: op.source ?? null, destination: op.destination, assetCode: op.asset.getCode(),
          assetIssuer: op.asset.isNative() ? null : op.asset.getIssuer() ?? null, amount: op.amount }
      : { type: op.type, source: op.source ?? null }),
  };
}

/** Used by the browser before signing. An empty result means the transaction is exactly the proposal. */
export function findMismatches(
  envelopeXdr: string, expectedHash: string, expectedMaxTime: string, content: ProposalContent,
): string[] {
  const d = decodeEnvelope(envelopeXdr);
  const bad: string[] = [];
  if (d.hash !== expectedHash) bad.push("hash");
  if (d.source !== content.treasury) bad.push("source");
  if (d.memoHash !== proposalHash(content)) bad.push("memo");
  if (d.maxTime !== expectedMaxTime) bad.push("time limit");
  if (d.hasOtherConditions) bad.push("extra conditions");
  if (d.signatureCount !== 0) bad.push("signatures");
  if (BigInt(d.fee) > BigInt(FEE_PER_OPERATION)) bad.push("fee");
  const op = d.operations[0];
  if (d.operations.length !== 1 || op?.type !== "payment") return [...bad, "operations"];
  if (op.source !== null && op.source !== content.treasury) bad.push("operation source");
  if (op.destination !== content.recipient) bad.push("recipient");
  if (op.assetCode !== content.assetCode || op.assetIssuer !== content.assetIssuer) bad.push("asset");
  if (op.amount !== formatAmount(content.amountStroops)) bad.push("amount");
  return bad;
}

export interface ResultCodes { transaction: string; operations: string[] }

export function decodeResult(resultXdr: string): ResultCodes {
  try {
    const result = xdr.TransactionResult.fromXDR(resultXdr, "base64").result as unknown as {
      type: string; results?: { type: string; tr?: Record<string, unknown> & { type: string } }[];
    };
    const operations = (result.results ?? []).map((op) => {
      if (!op.tr) return op.type;
      const inner = Object.entries(op.tr).find(([k, v]) => k !== "type" && typeof v === "object" && v !== null && "type" in v);
      return (inner?.[1] as { type: string } | undefined)?.type ?? op.tr.type;
    });
    return { transaction: result.type, operations };
  } catch {
    return { transaction: "undecodable", operations: [] };
  }
}
