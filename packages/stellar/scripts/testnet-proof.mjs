// Proves Trezo's Stellar assumptions on live Testnet.
// Every key is generated in memory and is never printed or saved.
import { writeFile } from "node:fs/promises";
import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { checkTreasuryRules, selectSigners } from "@trezo/core";
import * as s from "../dist/index.js";

const gateway = new s.HorizonGateway("https://horizon-testnet.stellar.org", 30_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fund = async (k) => {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${k.publicKey()}`);
    if (r.ok) return;
    await sleep(2000);
  }
  throw new Error("Friendbot did not fund the account");
};
const sign = (xdr, ...keys) => { const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); t.sign(...keys); return t.toXDR(); };
const submit = async (xdr) => {
  for (let i = 0; i < 8; i++) {
    const r = await gateway.submit(xdr).catch(() => ({ status: "TRY_AGAIN_LATER" }));
    if (r.status !== "TRY_AGAIN_LATER") return r;
    await sleep(3000);
  }
  throw new Error("Testnet kept asking us to try later");
};
const wait = async (hash) => {
  for (let i = 0; i < 40; i++) { const t = await gateway.getTransaction(hash); if (t) return t; await sleep(1500); }
  throw new Error(`Not found on ledger: ${hash}`);
};
const maxTime = () => BigInt(Math.floor(Date.now() / 1000) + 600);
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(ok ? "PASS" : "FAIL", name, JSON.stringify(detail)); };

const treasury = Keypair.random(), recipient = Keypair.random();
const signers = [Keypair.random(), Keypair.random(), Keypair.random()];
await fund(treasury); await fund(recipient);

// 1. Atomic setup, authorized by one master signature
let account = await gateway.getAccount(treasury.publicKey());
const setup = s.buildSetupTransaction({ accountId: treasury.publicKey(), accountSequence: account.sequence, maxTime: maxTime(),
  threshold: 2, signers: signers.map((k) => ({ key: k.publicKey(), weight: 1 })), assets: [] });
await submit(sign(setup.xdr, treasury));
const setupTx = await wait(setup.hash);
account = await gateway.getAccount(treasury.publicKey());
check("2-of-3 setup is applied atomically", setupTx.successful && checkTreasuryRules(account).length === 0,
  { hash: setup.hash, thresholds: account.thresholds, weights: account.signers.map((x) => x.weight) });

const content = (id, amount) => ({ id, treasury: treasury.publicKey(), recipient: recipient.publicKey(),
  assetCode: "XLM", assetIssuer: null, amountStroops: amount, purpose: "Testnet proof" });
const pay = s.buildPaymentEnvelope({ content: content(crypto.randomUUID(), 10_000_000n), accountSequence: account.sequence, maxTime: maxTime() });

// 2-5. Refusals. None of these may reach a ledger.
const one = await submit(sign(pay.xdr, signers[0]));
check("one signature is refused", one.status === "ERROR" && one.result.transaction === "txBadAuth", one);
const master = await submit(sign(pay.xdr, treasury, signers[0]));
check("the retired master key does not count", master.status === "ERROR", master);
const all = await submit(sign(pay.xdr, ...signers));
check("a spare signature is refused", all.status === "ERROR" && all.result.transaction === "txBadAuthExtra", all);
const bump = new TransactionBuilder(new Account(treasury.publicKey(), account.sequence.toString()), { fee: "100000", networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.bumpSequence({ bumpTo: (account.sequence + 50n).toString() })).setTimeout(600).build();
bump.sign(signers[0]);
const bumped = await submit(bump.toXDR());
check("one signer cannot burn the sequence", bumped.status === "ERROR" && bumped.result.transaction === "txBadAuth", bumped);

// 6. Payment with the minimal signature set
const config = { threshold: 2, signers: account.signers.map((x) => ({ key: x.key, weight: x.weight })) };
const chosen = selectSigners(signers.map((k) => k.publicKey()), config);
const signed = s.assembleEnvelope(pay.xdr, chosen.map((key) => {
  const k = signers.find((x) => x.publicKey() === key);
  return { key, signature: s.extractSignature(sign(pay.xdr, k), pay.hash, key) };
}));
await submit(signed);
const payTx = await wait(pay.hash);
check("two signatures execute the payment", payTx.successful, { hash: pay.hash, ledger: payTx.ledger });

// 7. Resubmitting cannot pay twice
// The response is recorded, not asserted: for a landed transaction Testnet may say
// TRY_AGAIN_LATER, so only the ledger can answer. Resubmit five times, then count.
const repeats = [];
for (let i = 0; i < 5; i++) {
  const r = await gateway.submit(signed);
  repeats.push(r.result ? `${r.status}:${r.result.transaction}` : r.status);
  await sleep(2000);
}
await sleep(6000);
const received = (await (await fetch(`https://horizon-testnet.stellar.org/accounts/${recipient.publicKey()}/payments?limit=50`)).json())
  ._embedded.records.filter((r) => r.type === "payment" && r.from === treasury.publicKey());
check("resubmission does not pay twice", received.length === 1, { responses: repeats, payments: received.length });

// 8. Included but failed
account = await gateway.getAccount(treasury.publicKey());
const bad = s.buildPaymentEnvelope({ content: { ...content(crypto.randomUUID(), 10_000_000n), recipient: Keypair.random().publicKey() },
  accountSequence: account.sequence, maxTime: maxTime() });
await submit(sign(bad.xdr, signers[0], signers[1]));
const badTx = await wait(bad.hash);
check("an invalid payment lands as failed", !badTx.successful, { hash: bad.hash, result: badTx.result });

await writeFile(new URL("../../../docs/evidence/phase-1-testnet.json", import.meta.url), JSON.stringify({
  ranAt: new Date().toISOString(), treasury: treasury.publicKey(), recipient: recipient.publicKey(),
  signers: signers.map((k) => k.publicKey()), results }, null, 2) + "\n");
if (results.some((r) => !r.ok)) process.exit(1);
