// Drives the real API and worker processes against live Testnet.
// All signer keys are generated in memory and never printed or saved.
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { HorizonGateway } from "@trezo/stellar";
import pg from "pg";
import { migrate } from "../dist/database/migrate.js";

const OWNER = "postgres://trezo_owner:local_only@127.0.0.1:5440", APP = "postgres://trezo_app:local_only@127.0.0.1:5440";
const db = `trezo_e2e_${Date.now()}`, PORT = 4123, ORIGIN = "http://localhost:3000", HORIZON = "https://horizon-testnet.stellar.org";
const base = `http://127.0.0.1:${PORT}/api/v1`;
const horizon = new HorizonGateway(HORIZON, 30_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [], children = [];
const check = (name, ok, detail = {}) => { results.push({ name, ok: Boolean(ok), detail }); console.log(ok ? "PASS" : "FAIL", name, JSON.stringify(detail)); };
const sign = (xdr, ...k) => { const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); t.sign(...k); return t.toXDR(); };
async function fund(k) { for (let i = 0; i < 5; i++) { if ((await fetch(`https://friendbot.stellar.org/?addr=${k.publicKey()}`)).ok) return; await sleep(3000); } throw new Error("Friendbot failed"); }
async function until(what, fn, seconds = 120) { for (let i = 0; i < seconds / 2; i++) { const v = await fn().catch(() => null); if (v) return v; await sleep(2000); } throw new Error(`Timed out: ${what}`); }
async function call(p, method, path, body, headers = {}) {
  for (let i = 0; ; i++) {
    const r = await fetch(base + path, { method, headers: { origin: ORIGIN, "content-type": "application/json", ...(p?.cookie ? { cookie: p.cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); const out = { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
    if (r.status !== 503 || i >= 4) return out; // Horizon hiccup
    await sleep(2000);
  }
}
async function login(key = Keypair.random()) {
  const c = await call(null, "POST", "/auth/challenge", { publicKey: key.publicKey() });
  const v = await call(null, "POST", "/auth/verify", { signedXdr: sign(c.body.xdr, key) });
  return { key, pk: key.publicKey(), cookie: v.headers.getSetCookie()[0].split(";")[0] };
}
function start(entry) {
  const child = spawn(process.execPath, [`dist/${entry}.js`], { stdio: ["ignore", "ignore", "inherit"], env: { PATH: process.env.PATH, NODE_ENV: "development", PORT: String(PORT),
    DATABASE_URL: `${APP}/${db}`, SEP10_SIGNING_SECRET: Keypair.random().secret(), STELLAR_NETWORK_PASSPHRASE: Networks.TESTNET, HORIZON_URL: HORIZON, PUBLIC_WEB_ORIGIN: ORIGIN } });
  children.push(child);
}

const admin0 = new pg.Client({ connectionString: `${OWNER}/postgres` });
await admin0.connect(); await admin0.query(`CREATE DATABASE ${db}`);
try {
  await migrate(`${OWNER}/${db}`);
  start("main"); start("worker");
  await until("API start", async () => (await fetch(`${base}/health`)).ok, 30);

  const master = Keypair.random(), recipient = Keypair.random(), vanishing = Keypair.random(), sink = Keypair.random();
  await Promise.all([master, recipient, vanishing, sink].map(fund));
  const admin = await login(), [ada, ben, chi] = await Promise.all([login(), login(), login()]);
  const org = (await call(admin, "POST", "/organizations", { name: "Trezo demo" })).body.id;
  const t = (await call(admin, "POST", `/organizations/${org}/treasuries`, { mode: "SETUP", name: "Main", accountId: master.publicKey() })).body.id;
  for (const [p, title] of [[ada, "Treasurer"], [ben, "Finance"], [chi, "Director"]]) await call(admin, "POST", `/treasuries/${t}/signers`, { publicKey: p.pk, weight: 1, title });
  const built = (await call(admin, "POST", `/treasuries/${t}/setup-transaction`, { threshold: 2 })).body;
  await call(admin, "POST", `/treasuries/${t}/setup-transaction/submit`, { signedXdr: sign(built.unsignedXdr, master) });
  const treasury = await until("treasury ACTIVE", async () => { const r = (await call(admin, "GET", `/treasuries/${t}`)).body; return r.status === "ACTIVE" && r; });
  const onChain = await horizon.getAccount(master.publicKey());
  check("T-01/02 2-of-3 treasury, confirmed directly on Horizon", onChain.thresholds.med === 2 && onChain.signers.filter((x) => x.weight === 1).length === 3 && onChain.signers.find((x) => x.key === master.publicKey()).weight === 0,
    { account: master.publicKey(), setupHash: treasury.setup.txHash, thresholds: onChain.thresholds });

  const propose = async (amount, to = recipient) => (await call(ada, "POST", `/treasuries/${t}/proposals`, { recipient: to.publicKey(), assetCode: "XLM", assetIssuer: null, amount, purpose: "Testnet demonstration" }, { "idempotency-key": crypto.randomUUID() })).body;
  const decide = async (p, id, decision) => (await call(p, "PUT", `/proposals/${id}/decision`, { decision })).body;
  const get = async (id) => (await call(ada, "GET", `/proposals/${id}`)).body;
  const addSig = (p, e) => call(p, "POST", `/envelopes/${e.id}/signatures`, { signedXdr: sign(e.unsignedXdr, p.key) });

  // Successful payment
  const p1 = await propose("12.5");
  check("T-03/04 proposal holds the right facts", p1.recipient === recipient.publicKey() && p1.amount === "12.5000000" && p1.assetCode === "XLM" && p1.purpose === "Testnet demonstration", { id: p1.id, reference: p1.reference });
  const half = await decide(ada, p1.id, "APPROVE"), full = await decide(ben, p1.id, "APPROVE");
  check("T-05/06 approvals tracked; nothing paid yet", half.approval.remainingWeight === 1 && full.displayStatus === "APPROVED_QUEUED" && full.moneyMoved === "NO", { afterOne: half.approval.approvals, afterTwo: full.approval.approvals });
  const e1 = (await call(ada, "POST", `/proposals/${p1.id}/envelope`)).body;
  await addSig(ada, e1);
  const short = await call(ada, "POST", `/envelopes/${e1.id}/execute`);
  check("T-09a API refuses one signature", short.body.code === "INSUFFICIENT_SIGNATURES", short.body);
  const direct = await horizon.submit(sign(e1.unsignedXdr, ada.key));
  check("T-09b Stellar itself refuses one signature", direct.status === "ERROR" && direct.result.transaction === "txBadAuth", direct);
  await addSig(ben, e1);
  const many = await Promise.all(Array.from({ length: 20 }, (_, i) => call([ada, ben, chi][i % 3], "POST", `/envelopes/${e1.id}/execute`)));
  const done = await until("payment result", async () => { const r = await get(p1.id); return ["SUCCESSFUL", "FAILED"].includes(r.displayStatus) && r; });
  check("T-07 2-of-3 payment succeeded", done.displayStatus === "SUCCESSFUL" && done.moneyMoved === "YES", { hash: done.execution.txHash, ledger: done.execution.ledger, explorer: done.execution.explorerUrl });
  const raw = await (await fetch(`${HORIZON}/transactions/${e1.txHash}`)).json();
  const op = (await (await fetch(`${HORIZON}/transactions/${e1.txHash}/operations`)).json())._embedded.records[0];
  check("T-08 verified without Trezo: amount, recipient, 2 signatures, memo", raw.successful && raw.signatures.length === 2 && op.to === recipient.publicKey() && op.amount === "12.5000000" && Buffer.from(raw.memo, "base64").toString("hex") === done.contentHash,
    { signatures: raw.signatures.length, memoMatchesProposal: Buffer.from(raw.memo, "base64").toString("hex") === done.contentHash });
  await sleep(8000);
  const payments = (await (await fetch(`${HORIZON}/accounts/${recipient.publicKey()}/payments?limit=100`)).json())._embedded.records.filter((r) => r.from === master.publicKey());
  check("T-13 20 simultaneous executes made one payment", payments.length === 1 && many.every((r) => r.status === 200), { calls: many.length, payments: payments.length, statuses: [...new Set(many.map((r) => r.status))] });

  // Rejected and cancelled
  const p2 = await propose("1"); await decide(ben, p2.id, "REJECT"); const rej = await decide(chi, p2.id, "REJECT");
  const r2 = await call(ada, "POST", `/proposals/${p2.id}/envelope`);
  check("T-10 rejected proposal is blocked", rej.displayStatus === "REJECTED" && r2.status === 409, { code: r2.body.code });
  const p3 = await propose("2"); await decide(ada, p3.id, "APPROVE"); await decide(ben, p3.id, "APPROVE");
  const e3 = (await call(ada, "POST", `/proposals/${p3.id}/envelope`)).body; await addSig(ada, e3); await addSig(ben, e3);
  await call(admin, "POST", `/proposals/${p3.id}/cancel`, { reason: "Wrong invoice" });
  const r3 = await call(ada, "POST", `/envelopes/${e3.id}/execute`);
  check("T-11 cancelled while fully signed is blocked", r3.status === 409 && (await horizon.getTransaction(e3.txHash)) === null, { code: r3.body.code });

  // Lands on the ledger and fails: the recipient closes its account just before execution is applied
  const p4 = await propose("3", vanishing); await decide(ada, p4.id, "APPROVE"); await decide(ben, p4.id, "APPROVE");
  const e4 = (await call(ada, "POST", `/proposals/${p4.id}/envelope`)).body; await addSig(ada, e4); await addSig(ben, e4);
  const v = await horizon.getAccount(vanishing.publicKey());
  const { Account } = await import("@stellar/stellar-sdk");
  const merge = new TransactionBuilder(new Account(v.accountId, v.sequence.toString()), { fee: "5000000", networkPassphrase: Networks.TESTNET }).addOperation(Operation.accountMerge({ destination: sink.publicKey() })).setTimeout(120).build();
  merge.sign(vanishing);
  await horizon.submit(merge.toXDR());
  const r4 = await call(ada, "POST", `/envelopes/${e4.id}/execute`);
  if (r4.status === 422) {
    check("T-12 preflight caught the missing recipient", r4.body.code === "PREFLIGHT_FAILED", { code: r4.body.code, note: "merge settled first" });
  } else {
    const f = await until("failed result", async () => { const r = await get(p4.id); return ["SUCCESSFUL", "FAILED"].includes(r.displayStatus) && r; });
    check("T-12 payment landed and is shown as failed", f.displayStatus === "FAILED" && f.moneyMoved === "NO", { hash: f.execution.txHash, operations: f.execution.operationCodes, explorer: f.execution.explorerUrl });
    const again = await call(ada, "POST", `/proposals/${p4.id}/envelope`);
    check("T-12 a failed payment cannot be retried", again.status === 409, { code: again.body.code });
  }

  const events = (await call(admin, "GET", `/organizations/${org}/audit?limit=500`)).body.events;
  const seen = [...new Set(events.map((e) => e.type))].sort();
  const chain = (await call(admin, "GET", `/organizations/${org}/audit/verify`)).body;
  check("T-14 audit history is complete and intact", chain.valid && ["proposal.created", "proposal.approved", "proposal.rejected", "proposal.cancelled", "execution.submitted", "execution.successful", "execution.blocked"].every((x) => seen.includes(x)), { ...chain, types: seen });

  await writeFile(new URL("../../../docs/evidence/backend-testnet-e2e.json", import.meta.url), JSON.stringify({ ranAt: new Date().toISOString(), network: "testnet", treasury: master.publicKey(), recipient: recipient.publicKey(),
    signers: [ada, ben, chi].map((p) => p.pk), results, horizonAccount: onChain, horizonTransaction: raw }, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2) + "\n");
} finally {
  for (const c of children) c.kill("SIGTERM");
  await Promise.all(children.map((c) => c.exitCode !== null || new Promise((r) => c.once("exit", r))));
  await admin0.query(`DROP DATABASE ${db} WITH (FORCE)`); await admin0.end();
}
console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
if (results.some((r) => !r.ok)) process.exit(1);
