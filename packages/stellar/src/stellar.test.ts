import { Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import * as s from "./index.js";

const treasury = Keypair.random(), recipient = Keypair.random(), a = Keypair.random(), b = Keypair.random();
const content = { id: "0190", treasury: treasury.publicKey(), recipient: recipient.publicKey(), assetCode: "XLM",
  assetIssuer: null, amountStroops: 15_000_000n, purpose: "Rent" };
const built = s.buildPaymentEnvelope({ content, accountSequence: 41n, maxTime: 2_000_000_000n });
const signWith = (xdr: string, ...keys: Keypair[]) => {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); tx.sign(...keys); return tx.toXDR();
};

describe("payment envelope", () => {
  it("holds exactly the proposal", () => {
    expect(s.findMismatches(built.xdr, built.hash, "2000000000", content)).toEqual([]);
    expect(s.decodeEnvelope(built.xdr)).toMatchObject({ sequence: "42", memoHash: s.proposalHash(content) });
  });
  it("notices any altered fact", () => {
    for (const [field, change] of [["recipient", { recipient: a.publicKey() }], ["amount", { amountStroops: 1n }],
      ["asset", { assetCode: "USD", assetIssuer: a.publicKey() }], ["memo", { purpose: "Other" }],
      ["source", { treasury: a.publicKey() }]] as const) {
      expect(s.findMismatches(built.xdr, built.hash, "2000000000", { ...content, ...change })).toContain(field);
    }
    expect(s.findMismatches(built.xdr, "00", "1", content)).toEqual(expect.arrayContaining(["hash", "time limit"]));
  });
  it("notices an added operation", () => {
    const tx = TransactionBuilder.cloneFrom(TransactionBuilder.fromXDR(built.xdr, Networks.TESTNET) as any)
      .addOperation(Operation.payment({ destination: a.publicKey(), asset: Asset.native(), amount: "1" })).build();
    expect(s.findMismatches(tx.toXDR(), built.hash, "2000000000", content)).toContain("operations");
  });
});

describe("signatures", () => {
  it("accepts the caller's own signature", () => {
    const sig = s.extractSignature(signWith(built.xdr, a), built.hash, a.publicKey());
    expect(s.verifySignature(built.hash, a.publicKey(), sig)).toBe(true);
    expect(s.verifySignature(built.hash, b.publicKey(), sig)).toBe(false);
  });
  it("refuses someone else's signature", () =>
    expect(() => s.extractSignature(signWith(built.xdr, b), built.hash, a.publicKey())).toThrow("No valid signature"));
  it("refuses a different transaction", () => {
    const other = s.buildPaymentEnvelope({ content: { ...content, amountStroops: 9n }, accountSequence: 41n, maxTime: 2_000_000_000n });
    expect(() => s.extractSignature(signWith(other.xdr, a), built.hash, a.publicKey())).toThrow("not the one Trezo prepared");
  });
  it("refuses a Mainnet signature", () => {
    const tx = TransactionBuilder.fromXDR(built.xdr, Networks.PUBLIC); tx.sign(a);
    expect(() => s.extractSignature(tx.toXDR(), built.hash, a.publicKey())).toThrow("No valid signature");
  });
  it.each(["", "garbage", "AAAA"])("refuses malformed input %j", (x) =>
    expect(() => s.extractSignature(x, built.hash, a.publicKey())).toThrow(s.EnvelopeError));
  it("assembles without changing the payment's identity", () => {
    const sigs = [a, b].map((k) => ({ key: k.publicKey(), signature: s.extractSignature(signWith(built.xdr, k), built.hash, k.publicKey()) }));
    const full = s.assembleEnvelope(built.xdr, sigs);
    expect(s.transactionHash(full)).toBe(built.hash);
    expect(s.decodeEnvelope(full).signatureCount).toBe(2);
  });
});

describe("login", () => {
  const config = { signingSecret: Keypair.random().secret(), domain: "trezo.test" };
  it("accepts the key owner", () =>
    expect(s.verifyChallenge(config, signWith(s.buildChallenge(config, a.publicKey()).xdr, a)).publicKey).toBe(a.publicKey()));
  it("refuses unsigned, wrong key, wrong domain and wrong server", () => {
    const c = s.buildChallenge(config, a.publicKey()).xdr;
    expect(() => s.verifyChallenge(config, c)).toThrow();
    expect(() => s.verifyChallenge(config, signWith(c, b))).toThrow();
    expect(() => s.verifyChallenge({ ...config, domain: "evil.test" }, signWith(c, a))).toThrow();
    expect(() => s.verifyChallenge({ ...config, signingSecret: Keypair.random().secret() }, signWith(c, a))).toThrow();
  });
});

it("refuses Mainnet", () => expect(() => s.assertTestnet(Networks.PUBLIC)).toThrow());
