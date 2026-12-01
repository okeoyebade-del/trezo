import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeStellar } from "./fake-stellar.js";
import { approve, approved, envelopeFor, killDead, propose, ready, reject, setupTreasury, signBy, skipDeadWait, startHarness, type Harness, type Setup } from "./harness.js";

let h: Harness & { gateway: FakeStellar }, s: Setup;
const get = async (id: string, who = s.signers[0]!) => (await who.as("get", `/proposals/${id}`).expect(200)).body;
const audit = async () => (await s.admin.as("get", `/organizations/${s.org}/audit?limit=500`).expect(200)).body.events as any[];
const types = async (proposalId: string) => (await audit()).filter((e) => e.proposalId === proposalId).map((e) => e.type).reverse();
const exec = (id: string, who = s.signers[0]!) => who.as("post", `/envelopes/${id}/execute`);
const paid = () => h.gateway.payments.filter((p) => p.from === s.account).length;

beforeAll(async () => { h = await startHarness() as typeof h; });
afterAll(async () => { await h.stop(); });
beforeEach(async () => { h.gateway.mode = "normal"; h.gateway.autoClose = true; s = await setupTreasury(h); });

describe("treasury setup", () => {
  it("configures 2-of-3 with the master key retired", () => {
    expect(s.ready).toMatchObject({ status: "ACTIVE", thresholds: { low: 2, med: 2, high: 2 } });
    expect(s.ready.signers.filter((x: any) => x.active)).toHaveLength(3);
    expect(s.ready.inspect.horizon).toContain(s.account);
  });
  it("needs every signer to prove their key first", async () => {
    const master = Keypair.random(); h.gateway.fund(master.publicKey());
    const t = (await s.admin.as("post", `/organizations/${s.org}/treasuries`, { mode: "SETUP", name: "B", accountId: master.publicKey() }).expect(201)).body.id;
    const late = Keypair.random();
    for (const pk of [s.signers[0]!.pk, s.signers[1]!.pk, late.publicKey()]) await s.admin.as("post", `/treasuries/${t}/signers`, { publicKey: pk, weight: 1 }).expect(201);
    const refused = await s.admin.as("post", `/treasuries/${t}/setup-transaction`, { threshold: 2 }).expect(409);
    expect(refused.body.details.unverified).toEqual([late.publicKey()]);
    await h.login(late);
    await s.admin.as("post", `/treasuries/${t}/setup-transaction`, { threshold: 2 }).expect(201);
  });
  it("refuses unsafe settings, a used account and a stranger's signature", async () => {
    const master = Keypair.random(); h.gateway.fund(master.publicKey());
    const t = (await s.admin.as("post", `/organizations/${s.org}/treasuries`, { mode: "SETUP", name: "B", accountId: master.publicKey() }).expect(201)).body.id;
    await s.admin.as("post", `/treasuries/${t}/signers`, { publicKey: master.publicKey(), weight: 1 }).expect(400);
    for (const p of s.signers) await s.admin.as("post", `/treasuries/${t}/signers`, { publicKey: p.pk, weight: 1 }).expect(201);
    await s.admin.as("post", `/treasuries/${t}/setup-transaction`, { threshold: 4 }).expect(422);
    const built = (await s.admin.as("post", `/treasuries/${t}/setup-transaction`, { threshold: 2 }).expect(201)).body;
    await s.admin.as("post", `/treasuries/${t}/setup-transaction/submit`, { signedXdr: h.sign(built.unsignedXdr, Keypair.random()) }).expect(422);
    await s.admin.as("post", `/organizations/${s.org}/treasuries`, { mode: "SETUP", name: "C", accountId: s.account }).expect(422);
  });
  it("lets only a signer link an existing account, once", async () => {
    const other = await h.login();
    const org = (await other.as("post", "/organizations", { name: "Thief" }).expect(201)).body.id;
    await other.as("post", `/organizations/${org}/treasuries`, { mode: "LINK", name: "X", accountId: s.account }).expect(403);
    const signer = s.signers[0]!;
    const mine = (await signer.as("post", "/organizations", { name: "Mine" }).expect(201)).body.id;
    await signer.as("post", `/organizations/${mine}/treasuries`, { mode: "LINK", name: "X", accountId: s.account }).expect(409);
  });
});

describe("proposals", () => {
  it("records every fact and a unique ID", async () => {
    const a = await propose(h, s), b = await propose(h, s);
    expect(a).toMatchObject({ reference: "TRZ-0001", recipient: s.recipient, assetCode: "XLM", amount: "25.5000000", purpose: "Rent", displayStatus: "PENDING_APPROVAL", moneyMoved: "NO" });
    expect(b.id).not.toBe(a.id);
    expect(b.warnings.map((w: any) => w.code)).toContain("SIMILAR_PROPOSAL");
  });
  it.each([
    ["bad checksum", { recipient: "G" + "A".repeat(55) }, 400], ["treasury as recipient", "SELF", 400], ["zero", { amount: "0" }, 400],
    ["negative", { amount: "-1" }, 400], ["8 decimals", { amount: "1.00000001" }, 400], ["exponent", { amount: "1e3" }, 400],
    ["empty purpose", { purpose: "  " }, 400], ["unknown field", { status: "APPROVED" }, 400],
    ["missing account", { recipient: Keypair.random().publicKey() }, 422], ["unheld asset", { assetCode: "NOPE", assetIssuer: Keypair.random().publicKey() }, 422],
  ])("refuses %s", async (_n, over, status) => {
    const body = { recipient: s.recipient, assetCode: "XLM", assetIssuer: null, amount: "1", purpose: "x", ...(over === "SELF" ? { recipient: s.account } : over as object) };
    await s.signers[0]!.as("post", `/treasuries/${s.treasury}/proposals`, body, h.idem()).expect(status);
  });
  it("refuses a recipient that needs a memo", async () => {
    h.gateway.edit(s.recipient, (a) => { a.memoRequired = true; });
    await expect(propose(h, s)).rejects.toThrow("RECIPIENT_NEEDS_MEMO");
  });
  it("creates one proposal for repeated and simultaneous requests", async () => {
    const body = { recipient: s.recipient, assetCode: "XLM", assetIssuer: null, amount: "3", purpose: "Once" }, key = h.idem();
    const all = await Promise.all(Array.from({ length: 8 }, () => s.signers[0]!.as("post", `/treasuries/${s.treasury}/proposals`, body, key)));
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
    await s.signers[0]!.as("post", `/treasuries/${s.treasury}/proposals`, { ...body, amount: "4" }, key).expect(409);
    await s.signers[0]!.as("post", `/treasuries/${s.treasury}/proposals`, body).expect(400);
  });
  it("tracks approvals received and still required", async () => {
    const p = await propose(h, s);
    expect((await approve(s.signers[0]!, p.id)).approval).toMatchObject({ approvals: 1, approvedWeight: 1, remainingWeight: 1, status: "PENDING" });
    const done = await approve(s.signers[1]!, p.id);
    expect(done).toMatchObject({ proposalStatus: "APPROVED", displayStatus: "APPROVED_QUEUED", moneyMoved: "NO" });
    expect(done.approval.decisions.map((d: any) => d.signerKey)).toEqual([s.signers[0]!.pk, s.signers[1]!.pk]);
    expect(paid()).toBe(0);
  });
  it("counts one person once and lets them change their mind while pending", async () => {
    const p = await propose(h, s);
    await approve(s.signers[0]!, p.id); await approve(s.signers[0]!, p.id);
    expect((await get(p.id)).approval.approvals).toBe(1);
    expect((await reject(s.signers[0]!, p.id)).approval).toMatchObject({ approvals: 0, rejections: 1 });
    expect(await types(p.id)).toEqual(["proposal.created", "proposal.approved_by", "proposal.rejected_by"]);
  });
  it("gives admins no approval or signing rights", async () => {
    const p = await propose(h, s);
    expect((await s.admin.as("put", `/proposals/${p.id}/decision`, { decision: "APPROVE" }).expect(403)).body.code).toBe("NOT_A_SIGNER");
    const ok = await approved(h, s);
    await s.admin.as("post", `/proposals/${ok.id}/envelope`).expect(403);
    const env = await envelopeFor(s.signers[0]!, ok.id);
    await s.admin.as("post", `/envelopes/${env.id}/signatures`, { signedXdr: h.sign(env.unsignedXdr, s.admin.key) }).expect(403);
    await exec(env.id, s.admin).expect(403);
  });
  it("tells each viewer what they have done", async () => {
    const p = await approved(h, s), env = await envelopeFor(s.signers[0]!, p.id);
    await signBy(h, s.signers[0]!, env);
    const seen = async (who: any) => (await who.as("get", `/treasuries/${s.treasury}/proposals`).expect(200)).body.proposals.find((x: any) => x.id === p.id);
    expect(await seen(s.signers[0])).toMatchObject({ viewer: { isSigner: true, decision: "APPROVE", signed: true }, execution: { signedWeight: 1, threshold: 2 } });
    expect((await seen(s.signers[2])).viewer).toEqual({ isSigner: true, decision: null, signed: false });
    expect((await seen(s.admin)).viewer).toEqual({ isSigner: false, decision: null, signed: false });
    expect((await get(p.id, s.signers[1])).viewer).toEqual({ isSigner: true, decision: "APPROVE", signed: false });
  });
  it("handles approvals arriving together", async () => {
    const p = await propose(h, s);
    await Promise.all(s.signers.map((x) => x.as("put", `/proposals/${p.id}/decision`, { decision: "APPROVE" })));
    expect((await get(p.id)).proposalStatus).toBe("APPROVED");
    expect((await types(p.id)).filter((t) => t === "proposal.approved")).toHaveLength(1);
  });
});

describe("rejection and cancellation", () => {
  it("blocks every route once rejected", async () => {
    const p = await propose(h, s);
    await reject(s.signers[0]!, p.id);
    expect((await reject(s.signers[1]!, p.id)).displayStatus).toBe("REJECTED");
    await s.signers[2]!.as("put", `/proposals/${p.id}/decision`, { decision: "APPROVE" }).expect(409);
    await s.signers[2]!.as("post", `/proposals/${p.id}/envelope`).expect(409);
    await s.admin.as("post", `/proposals/${p.id}/cancel`, { reason: "x" }).expect(409);
  });
  it("cancels during signing, destroys signatures and frees the slot", async () => {
    const { proposal, env } = await ready(h, s);
    const next = await approved(h, s, { amount: "2" });
    expect((await s.signers[0]!.as("post", `/proposals/${next.id}/envelope`).expect(409)).body.code).toBe("SIGNING_SLOT_BUSY");
    await s.admin.as("post", `/proposals/${proposal.id}/cancel`, { reason: "Wrong invoice" }).expect(200);
    expect((await exec(env.id).expect(409)).body.code).toBe("INVALID_STATE");
    await s.signers[2]!.as("post", `/envelopes/${env.id}/signatures`, { signedXdr: h.sign(env.unsignedXdr, s.signers[2]!.key) }).expect(409);
    await s.signers[0]!.as("post", `/proposals/${proposal.id}/envelope`).expect(409);
    expect((await h.owner.query("SELECT count(*)::int n FROM signatures WHERE envelope_id=$1 AND signature IS NOT NULL", [env.id])).rows[0].n).toBe(0);
    expect((await types(proposal.id))).toEqual(expect.arrayContaining(["envelope.voided", "proposal.cancelled", "execution.blocked"]));
    await envelopeFor(s.signers[0]!, next.id);
    expect(paid()).toBe(0);
  });
  it("lets only the creator or an admin cancel", async () => {
    const p = await propose(h, s, s.signers[0]);
    await s.signers[1]!.as("post", `/proposals/${p.id}/cancel`, { reason: "x" }).expect(403);
    await s.signers[0]!.as("post", `/proposals/${p.id}/cancel`, { reason: "x" }).expect(200);
  });
  it("will not cancel after submission", async () => {
    h.gateway.autoClose = false;
    const { proposal, env } = await ready(h, s);
    await exec(env.id).expect(200);
    await s.admin.as("post", `/proposals/${proposal.id}/cancel`, { reason: "x" }).expect(409);
  });
  it("stops a signer who rejected from signing", async () => {
    const p = await propose(h, s);
    await reject(s.signers[2]!, p.id); await approve(s.signers[0]!, p.id); await approve(s.signers[1]!, p.id);
    const env = await envelopeFor(s.signers[0]!, p.id);
    await s.signers[2]!.as("post", `/envelopes/${env.id}/signatures`, { signedXdr: h.sign(env.unsignedXdr, s.signers[2]!.key) }).expect(403);
  });
});

describe("execution", () => {
  it("pays only after the ledger confirms it", async () => {
    h.gateway.autoClose = false;
    const { proposal, env } = await ready(h, s);
    expect((await get(proposal.id)).displayStatus).toBe("READY_TO_EXECUTE");
    await exec(env.id).expect(200);
    expect(await get(proposal.id)).toMatchObject({ displayStatus: "SUBMITTED", moneyMoved: "UNKNOWN" });
    await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).displayStatus).toBe("SUBMITTED");
    h.gateway.close();
    await h.execution.reconcile(env.id);
    const done = await get(proposal.id);
    expect(done).toMatchObject({ displayStatus: "SUCCESSFUL", moneyMoved: "YES" });
    expect(done.execution.explorerUrl).toBe(`https://stellar.expert/explorer/testnet/tx/${env.txHash}`);
    expect(h.gateway.payments.filter((p) => p.hash === env.txHash)).toEqual([{ hash: env.txHash, from: s.account, to: s.recipient, amount: "25.5000000" }]);
    expect(await types(proposal.id)).toEqual(["proposal.created", "proposal.approved_by", "proposal.approved_by", "proposal.approved", "envelope.built",
      "envelope.signed_by", "envelope.signed_by", "envelope.ready", "execution.submitted", "execution.successful"]);
    const listed = (await s.admin.as("get", `/treasuries/${s.treasury}/transactions`).expect(200)).body.transactions;
    expect(listed[0]).toMatchObject({ txHash: env.txHash, displayStatus: "SUCCESSFUL", proposal: { id: proposal.id } });
  });
  it("refuses too few signatures without contacting Stellar", async () => {
    const p = await approved(h, s);
    const env = await envelopeFor(s.signers[0]!, p.id);
    expect((await exec(env.id).expect(409)).body.code).toBe("INSUFFICIENT_SIGNATURES");
    await signBy(h, s.signers[0]!, env); await signBy(h, s.signers[0]!, env);
    expect((await exec(env.id).expect(409)).body).toMatchObject({ code: "INSUFFICIENT_SIGNATURES", details: { signed: 1, threshold: 2 } });
    expect(h.gateway.submissions).not.toContain(env.txHash);
    expect(await types(p.id)).toContain("execution.blocked");
  });
  it("cannot be fooled by a database that says approved and signed", async () => {
    const p = await approved(h, s);
    const env = await envelopeFor(s.signers[0]!, p.id);
    await signBy(h, s.signers[0]!, env);
    await h.owner.query("INSERT INTO signatures(id, envelope_id, signer_key, signature, signature_digest) VALUES (gen_random_uuid(), $1, $2, $3, 'x')", [env.id, s.signers[1]!.pk, Buffer.alloc(64, 7).toString("base64")]);
    await h.owner.query("UPDATE envelopes SET state='READY' WHERE id=$1", [env.id]);
    expect((await exec(env.id).expect(409)).body.code).toBe("INSUFFICIENT_SIGNATURES");
  });
  it("attaches only the signatures it needs when everyone signed", async () => {
    const p = await approved(h, s);
    const env = await envelopeFor(s.signers[0]!, p.id);
    for (const x of s.signers) await signBy(h, x, env);
    await exec(env.id).expect(200); await h.execution.reconcile(env.id);
    expect((await get(p.id)).displayStatus).toBe("SUCCESSFUL");
  });
  it("works with mixed weights", async () => {
    s = await setupTreasury(h, { weights: [1, 2, 2], threshold: 3 });
    const p = await propose(h, s);
    for (const x of s.signers.slice(0, 2)) await approve(x, p.id);
    const env = await envelopeFor(s.signers[0]!, p.id);
    for (const x of s.signers) await signBy(h, x, env);
    await exec(env.id).expect(200); await h.execution.reconcile(env.id);
    expect((await get(p.id)).displayStatus).toBe("SUCCESSFUL");
  });
  it("pays an issued asset", async () => {
    s = await setupTreasury(h, { asset: true });
    h.gateway.edit(s.account, (a) => { a.balances[1]!.balance = 1_000_000_000n; });
    await expect(propose(h, s, s.signers[0], { assetCode: "TEST", assetIssuer: s.issuer })).rejects.toThrow("RECIPIENT_NO_TRUSTLINE");
    h.gateway.trust(s.recipient, "TEST", s.issuer, "0");
    const { proposal, env } = await ready(h, s, { assetCode: "TEST", assetIssuer: s.issuer });
    await exec(env.id).expect(200); await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).displayStatus).toBe("SUCCESSFUL");
  });
  it("refuses when underfunded, without submitting", async () => {
    const { env } = await ready(h, s);
    h.gateway.edit(s.account, (a) => { a.balances[0]!.balance = 20_000_000n; });
    expect((await exec(env.id).expect(422)).body.code).toBe("PREFLIGHT_FAILED");
    expect(h.gateway.submissions).not.toContain(env.txHash);
  });
  it("records a payment that lands and fails, and will not retry it", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.beforeSubmit = () => { h.gateway.accounts.delete(s.recipient); };
    await exec(env.id).expect(200); await h.execution.reconcile(env.id);
    const p = await get(proposal.id);
    expect(p).toMatchObject({ displayStatus: "FAILED", moneyMoved: "NO" });
    expect(p.execution).toMatchObject({ resultCode: "txFailed", operationCodes: ["paymentNoDestination"] });
    await s.signers[0]!.as("post", `/proposals/${proposal.id}/envelope`).expect(409);
    h.gateway.fund(s.recipient);
    const copy = (await s.signers[0]!.as("post", `/proposals/${proposal.id}/duplicate`, undefined, h.idem()).expect(201)).body;
    expect(copy).toMatchObject({ proposalStatus: "PENDING", reference: "TRZ-0002" });
  });
});

describe("signature safety", () => {
  it("refuses altered, foreign, wrong-network and non-signer transactions", async () => {
    const p = await approved(h, s), env = await envelopeFor(s.signers[0]!, p.id);
    const other = await envelopeFor(s.signers[0]!, p.id);
    expect(other.id).toBe(env.id);
    const post = (xdr: string, who = s.signers[0]!) => who.as("post", `/envelopes/${env.id}/signatures`, { signedXdr: xdr });
    const altered = TransactionBuilder.cloneFrom(TransactionBuilder.fromXDR(env.unsignedXdr, Networks.TESTNET) as any, { fee: "5000" }).build(); altered.sign(s.signers[0]!.key);
    expect((await post(altered.toXDR()).expect(422)).body.code).toBe("TRANSACTION_MISMATCH");
    expect((await post(h.sign(env.unsignedXdr, s.signers[1]!.key)).expect(422)).body.code).toBe("SIGNATURE_INVALID");
    const main = TransactionBuilder.fromXDR(env.unsignedXdr, Networks.PUBLIC); main.sign(s.signers[0]!.key);
    await post(main.toXDR()).expect(422);
    await post("rubbish").expect(400);
    const outsider = await h.login();
    await post(h.sign(env.unsignedXdr, outsider.key), outsider).expect(404);
  });
  it("never returns signature bytes or signed XDR", async () => {
    const { proposal, env } = await ready(h, s);
    const stored = (await h.owner.query("SELECT signature FROM signatures WHERE envelope_id=$1", [env.id])).rows.map((r) => r.signature as string);
    expect(stored).toHaveLength(2);
    const paths = [`/proposals/${proposal.id}`, `/envelopes/${env.id}`, `/treasuries/${s.treasury}/proposals`, `/treasuries/${s.treasury}/transactions`, `/organizations/${s.org}/audit?limit=500`];
    await exec(env.id).expect(200);
    for (const path of paths) {
      const text = (await s.admin.as("get", path).expect(200)).text;
      for (const sig of stored) expect(text).not.toContain(sig);
      expect(text).not.toContain('"signedXdr"');
    }
  });
});

describe("no duplicate payments", () => {
  it("makes one payment from 20 simultaneous execute calls", async () => {
    const { env } = await ready(h, s);
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => exec(env.id, s.signers[i % 3]!)));
    expect(all.map((r) => r.status)).toEqual(Array(20).fill(200));
    expect(new Set(all.map((r) => r.body.txHash))).toEqual(new Set([env.txHash]));
    await h.execution.reconcile(env.id);
    expect(paid()).toBe(1);
    expect(h.gateway.submissions.filter((x) => x === env.txHash)).toHaveLength(1);
  });
  it("returns the result when executed again after success", async () => {
    const { env } = await ready(h, s);
    await exec(env.id).expect(200); await h.execution.reconcile(env.id);
    expect((await exec(env.id).expect(200)).body.state).toBe("SUCCESSFUL");
    expect(paid()).toBe(1);
  });
  it("survives a lost response after Stellar accepted it", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.mode = "lose-response";
    await exec(env.id).expect(200);
    expect((await get(proposal.id)).displayStatus).toBe("SUBMITTED");
    h.gateway.mode = "normal"; await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).displayStatus).toBe("SUCCESSFUL");
    expect(paid()).toBe(1);
  });
  it("sends again after a crash before sending, using the same transaction", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.mode = "drop"; await exec(env.id).expect(200); h.gateway.mode = "normal";
    expect(paid()).toBe(0);
    await h.owner.query("UPDATE envelopes SET last_sent_at = now() - interval '1 minute' WHERE id=$1", [env.id]);
    await h.execution.reconcile(env.id); await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).displayStatus).toBe("SUCCESSFUL");
    expect(new Set(h.gateway.submissions.filter((x) => x === env.txHash)).size).toBe(1);
    expect(paid()).toBe(1);
  });
  it("stays submitted through TRY_AGAIN_LATER, then settles", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.mode = "try-again"; await exec(env.id).expect(200); await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).displayStatus).toBe("SUBMITTED");
    h.gateway.mode = "normal";
    await h.owner.query("UPDATE envelopes SET last_sent_at = now() - interval '1 minute' WHERE id=$1", [env.id]);
    await h.execution.reconcile(env.id); await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).displayStatus).toBe("SUCCESSFUL");
  });
  it("lets exactly one of cancel and execute win", async () => {
    for (let i = 0; i < 5; i++) {
      const before = paid();
      const { proposal, env } = await ready(h, s, { amount: `${i + 1}` });
      const [c, e] = await Promise.all([s.admin.as("post", `/proposals/${proposal.id}/cancel`, { reason: "race" }), exec(env.id)]);
      expect([c.status === 200, e.status === 200].filter(Boolean)).toHaveLength(1);
      await h.execution.reconcile(env.id);
      expect(paid() - before).toBe(e.status === 200 ? 1 : 0);
    }
  });
  it("will not replace a transaction that could still land", async () => {
    h.gateway.mode = "drop";
    const { proposal, env } = await ready(h, s);
    await exec(env.id).expect(200); h.gateway.mode = "normal";
    expect((await envelopeFor(s.signers[0]!, proposal.id)).id).toBe(env.id);
    await expect(h.owner.query(`INSERT INTO envelopes(id, proposal_id, treasury_id, attempt_no, unsigned_xdr, tx_hash, sequence, max_time)
      SELECT gen_random_uuid(), proposal_id, treasury_id, 2, unsigned_xdr, 'other', sequence, max_time FROM envelopes WHERE id=$1`, [env.id])).rejects.toThrow("envelopes_");
  });
  it("replaces an expired transaction only after two checks", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.tick(25 * 3600);
    await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).execution.state).toBe("READY");
    await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).execution.state).toBe("READY");
    await skipDeadWait(h, env.id); await h.execution.reconcile(env.id);
    expect((await get(proposal.id)).execution).toMatchObject({ state: "STALE", stateReason: "EXPIRED" });
    expect((await get(proposal.id)).displayStatus).toBe("APPROVED_QUEUED");
    const again = await envelopeFor(s.signers[0]!, proposal.id);
    expect(again.txHash).not.toBe(env.txHash);
    expect(again.proposal.execution.signedWeight).toBe(0);
  });
  it("notices when another transaction used the sequence number", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.edit(s.account, (a) => { a.sequence++; a.sequenceLedger = h.gateway.ledger; }); h.gateway.tick();
    expect((await exec(env.id).expect(409)).body.code).toBe("ENVELOPE_STALE");
    await killDead(h, env.id);
    expect((await get(proposal.id)).execution).toMatchObject({ state: "STALE", stateReason: "SEQUENCE_CONSUMED" });
    expect(h.gateway.submissions).not.toContain(env.txHash);
  });
});

describe("signers acting outside Trezo", () => {
  const outside = async (env: { unsignedXdr: string }) => { await h.gateway.submit(h.sign(env.unsignedXdr, s.signers[0]!.key, s.signers[1]!.key)); };
  it("reports a live payment submitted elsewhere", async () => {
    const p = await approved(h, s), env = await envelopeFor(s.signers[0]!, p.id);
    await outside(env); await h.execution.reconcile(env.id);
    expect(await get(p.id)).toMatchObject({ displayStatus: "SUCCESSFUL", outsideWorkflow: true });
  });
  it("reports a cancelled payment that landed anyway", async () => {
    const { proposal, env } = await ready(h, s);
    await s.admin.as("post", `/proposals/${proposal.id}/cancel`, { reason: "x" }).expect(200);
    await outside(env); await h.execution.reconcile(env.id);
    expect(await get(proposal.id)).toMatchObject({ proposalStatus: "CANCELLED", displayStatus: "SUCCESSFUL", moneyMoved: "YES", outsideWorkflow: true });
    expect(await types(proposal.id)).toContain("execution.outside_workflow");
  });
  it("does not pay twice if a voided transaction landed before re-approval", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.edit(s.account, (a) => { a.signers.find((x) => x.key === s.signers[1]!.pk)!.weight = 0; });
    await h.sync.refresh(s.treasury);
    expect((await get(proposal.id)).proposalStatus).toBe("PENDING");
    h.gateway.edit(s.account, (a) => { a.signers.find((x) => x.key === s.signers[1]!.pk)!.weight = 1; });
    await h.sync.refresh(s.treasury);
    await outside(env);
    expect((await get(proposal.id)).proposalStatus).toBe("APPROVED");
    await s.signers[0]!.as("post", `/proposals/${proposal.id}/envelope`).expect(409);
    expect(paid()).toBe(1);
  });
});

describe("live signer changes", () => {
  it("drops a removed signer's approval and signature", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.edit(s.account, (a) => { a.signers.find((x) => x.key === s.signers[1]!.pk)!.weight = 0; });
    const r = await exec(env.id);
    expect(r.status).toBe(409);
    expect((await get(proposal.id)).proposalStatus).toBe("PENDING");
    expect(paid()).toBe(0);
    expect((await audit()).map((e) => e.type)).toContain("treasury.drift_detected");
  });
  it("requires more signatures after the threshold rises", async () => {
    const { env } = await ready(h, s);
    h.gateway.edit(s.account, (a) => { a.thresholds = { low: 3, med: 3, high: 3 }; });
    expect((await exec(env.id).expect(409)).body.code).toBe("INVALID_STATE");
    expect(paid()).toBe(0);
  });
  it("stops everything if the account becomes unsafe", async () => {
    const { env } = await ready(h, s);
    h.gateway.edit(s.account, (a) => { a.thresholds = { low: 1, med: 1, high: 1 }; });
    expect((await exec(env.id).expect(409)).body.code).toBe("TREASURY_NOT_ACTIVE");
    await expect(propose(h, s)).rejects.toThrow("TREASURY_NOT_ACTIVE");
  });
  it("collects again when Stellar refuses the signatures", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.beforeSubmit = () => h.gateway.edit(s.account, (a) => { a.thresholds = { low: 3, med: 3, high: 3 }; });
    await exec(env.id).expect(200);
    expect((await get(proposal.id)).displayStatus).not.toBe("SUBMITTED");
    expect(await types(proposal.id)).toContain("execution.refused");
    expect(paid()).toBe(0);
  });
  it("ignores an older reading from a lagging Horizon", async () => {
    const old = await h.gateway.getAccount(s.account);
    h.gateway.edit(s.account, (a) => { a.signers.find((x) => x.key === s.signers[2]!.pk)!.weight = 0; });
    await h.sync.refresh(s.treasury);
    const now = h.gateway.accounts.get(s.account)!; h.gateway.accounts.set(s.account, old!);
    await h.sync.refresh(s.treasury); h.gateway.accounts.set(s.account, now);
    const t = (await s.admin.as("get", `/treasuries/${s.treasury}`).expect(200)).body;
    expect(t.signers.find((x: any) => x.publicKey === s.signers[2]!.pk).active).toBe(false);
  });
});

describe("outages", () => {
  it("changes nothing while Horizon is down", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.mode = "down";
    expect((await exec(env.id).expect(503)).body.code).toBe("HORIZON_UNAVAILABLE");
    await expect(h.execution.reconcile(env.id)).rejects.toThrow();
    h.gateway.mode = "normal";
    expect((await get(proposal.id)).displayStatus).toBe("READY_TO_EXECUTE");
  });
  it("marks the treasury missing after a network reset and keeps history", async () => {
    const { proposal, env } = await ready(h, s);
    h.gateway.accounts.delete(s.account);
    await h.sync.refresh(s.treasury);
    expect((await exec(env.id).expect(409)).body.code).toBe("TREASURY_NOT_ACTIVE");
    expect((await get(proposal.id)).id).toBe(proposal.id);
  });
});
