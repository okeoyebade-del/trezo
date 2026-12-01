// Records the demo video and collects evidence for every requirement.
// Real site, real Testnet. Each person has their own browser and their own key. The stand-in
// wallet answers the site's Freighter calls; keys stay in this process and are never printed or saved.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { HorizonGateway } from "@trezo/stellar";
import { chromium } from "playwright-core";

const BASE = process.env.BASE ?? "https://usetrezo.xyz", OUT = process.env.OUT, WORK = process.env.WORK, HZ = "https://horizon-testnet.stellar.org";
if (!OUT || !WORK) throw new Error("Set OUT and WORK");
rmSync(WORK, { recursive: true, force: true }); mkdirSync(`${WORK}/f`, { recursive: true }); mkdirSync(`${OUT}/screens`, { recursive: true });
const W = 1536, H = 800, DPR = 1.25, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const horizon = new HorizonGateway(HZ, 30_000), json = async (u) => (await fetch(u)).json();
const proofs = [];
const prove = (n, claim, ok, data = {}) => { proofs.push({ requirement: n, claim, ok: Boolean(ok), data }); console.log(ok ? "PASS" : "FAIL", n, claim, JSON.stringify(data).slice(0, 160)); };
const until = async (what, fn, s = 90) => { for (let i = 0; i < s * 2; i++) { const v = await fn().catch(() => null); if (v) return v; await sleep(500); } throw new Error(`Timed out: ${what}`); };
const explorer = (kind, id) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
const fund = async (k) => { for (let i = 0; i < 6; i++) { if ((await fetch(`https://friendbot.stellar.org/?addr=${k}`)).ok) return; await sleep(2500); } throw new Error("Friendbot failed"); };

const browser = await chromium.launch({ channel: "chrome", args: ["--hide-scrollbars"] });

// Recorder ------------------------------------------------------------------
let frames = [], caps = [], clock = 0, live = null, count = 0;
async function cut() { if (!live) return; const l = live; live = null; await l.cdp.send("Page.stopScreencast").catch(() => 0); const end = Date.now() / 1000; for (const [i, f] of l.list.entries()) { const next = l.list[i + 1]?.t ?? end; const d = Math.max(0.001, next - f.t); frames.push({ file: f.file, d }); clock += d; } }
async function film(page) {
  if (live?.page === page) return;
  await cut(); await page.bringToFront();
  const cdp = await page.context().newCDPSession(page), list = [];
  cdp.on("Page.screencastFrame", ({ data, sessionId }) => { void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => 0); if (live?.list !== list) return; const file = `${WORK}/f/${String(count++).padStart(6, "0")}.jpg`; writeFileSync(file, Buffer.from(data, "base64")); list.push({ file, t: Date.now() / 1000 }); });
  live = { page, cdp, list };
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: W * DPR, maxHeight: H * DPR, everyNthFrame: 1 });
  await until("first frame", async () => list.length > 0, 8);
}
const at = () => clock + (live?.list.length ? Date.now() / 1000 - live.list[0].t : 0);
const say = (text, who = "") => caps.push({ t: at(), text, who });
const shot = (p, name) => p.screenshot({ path: `${OUT}/screens/${name}.png` });

// People --------------------------------------------------------------------
const COLORS = { Ada: "#e66bd6", Ben: "#f2600c", Chi: "#2f55f5" };
async function person(name) {
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
  const page = await context.newPage(), p = { name, key: Keypair.random(), extra: [], at: 0, page };
  p.pk = p.key.publicKey();
  const all = () => [p.key, ...p.extra];
  await page.exposeFunction("__tw_address", () => all()[p.at].publicKey());
  await page.exposeFunction("__tw_sign", (xdr, address) => { const k = all().find((x) => x.publicKey() === address); const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); t.sign(k); return t.toXDR(); });
  await page.exposeFunction("__tw_read", (xdr) => { const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); const op = t.operations[0]; return t.sequence === "0" ? ["Sign-in message", "Cannot move funds"] : op.type === "payment" ? [`Pay ${op.amount} ${op.asset.code}`, `To ${op.destination.slice(0, 10)}…${op.destination.slice(-6)}`] : ["Treasury setup", `${t.operations.length} operations, one transaction`]; });
  await page.addInitScript(({ name, color, passphrase }) => {
    addEventListener("message", async (e) => {
      const m = e.data; if (e.source !== window || m?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      const reply = (x) => postMessage({ source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: m.messageId, ...x }, location.origin);
      const net = { network: "TESTNET", networkName: "Test Net", networkUrl: "https://horizon-testnet.stellar.org", networkPassphrase: passphrase };
      if (m.type === "REQUEST_CONNECTION_STATUS") return reply({ isConnected: true });
      if (m.type === "REQUEST_ACCESS" || m.type === "REQUEST_PUBLIC_KEY") return reply({ publicKey: await window.__tw_address() });
      if (m.type === "REQUEST_NETWORK_DETAILS" || m.type === "REQUEST_NETWORK") return reply({ networkDetails: net, network: "TESTNET", networkPassphrase: passphrase });
      if (m.type !== "SUBMIT_TRANSACTION") return;
      const [a, b] = await window.__tw_read(m.transactionXdr), box = document.createElement("div");
      box.id = "tw"; box.style.cssText = "position:fixed;right:36px;top:36px;width:330px;background:#17181b;color:#fff;border-radius:20px;padding:22px;z-index:2147483000;font:15px/1.45 system-ui;box-shadow:0 30px 80px rgba(0,0,0,.5)";
      const line = (t, s) => { const d = document.createElement("div"); d.textContent = t; d.style.cssText = s; box.append(d); };
      line(`TEST WALLET · ${name}`, `font:600 12px system-ui;letter-spacing:.08em;color:${color}`); line("Stands in for Freighter", "color:#a9abb2;font-size:13px;margin-bottom:14px"); line(a, "font-size:20px;font-weight:600;letter-spacing:-.02em"); line(b, "color:#c9ccd3;margin-bottom:18px");
      const ok = document.createElement("button"); ok.id = "tw-sign"; ok.textContent = "Sign"; ok.style.cssText = "width:100%;height:46px;border:0;border-radius:12px;background:#fff;color:#111;font:600 15px system-ui;cursor:pointer"; box.append(ok);
      ok.onclick = async () => { box.remove(); const signer = m.accountToSign; reply({ signedTransaction: await window.__tw_sign(m.transactionXdr, signer), signerAddress: signer }); };
      document.body.append(box);
    });
    const ready = () => { const c = document.createElement("div"); c.style.cssText = "position:fixed;left:-60px;top:-60px;width:24px;height:24px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 3px rgba(0,0,0,.4))"; c.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M4 2l15 12-7 .8L16 22l-3.200 1.400-3.800-7L4 21z" fill="#111" stroke="#fff" stroke-width="1.500"/></svg>'; document.documentElement.append(c);
      addEventListener("mousemove", (e) => { c.style.left = e.clientX - 4 + "px"; c.style.top = e.clientY - 2 + "px"; }, true);
      addEventListener("mousedown", (e) => { const r = document.createElement("div"); r.style.cssText = `position:fixed;left:${e.clientX - 20}px;top:${e.clientY - 20}px;width:40px;height:40px;border-radius:50%;border:3px solid #f2600c;z-index:2147483646;pointer-events:none`; document.documentElement.append(r); r.animate([{ transform: "scale(.3)", opacity: 1 }, { transform: "scale(1.5)", opacity: 0 }], 450).onfinish = () => r.remove(); }, true); };
    if (document.documentElement && document.body) ready(); else addEventListener("DOMContentLoaded", ready);
  }, { name, color: COLORS[name], passphrase: Networks.TESTNET });
  p.api = (method, path, body, headers = {}) => page.evaluate(async ([method, path, body, headers]) => { const r = await fetch(`/api/v1${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null }; }, [method, path, body, headers]);
  return p;
}
async function tap(p, target, { wait = 350 } = {}) { const l = typeof target === "string" ? p.page.locator(target).first() : target; await l.waitFor({ timeout: 45_000 }); await l.scrollIntoViewIfNeeded(); await sleep(120); const b = await l.boundingBox(); await p.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 }); await sleep(wait); await l.click({ timeout: 20_000 }); await sleep(250); }
async function type(p, sel, text, { paste = false } = {}) { await tap(p, sel, { wait: 120 }); if (paste) await p.page.fill(sel, text); else { await p.page.fill(sel, ""); await p.page.locator(sel).pressSequentially(text, { delay: 26 }); } await sleep(250); }
const walletSign = async (p) => { await p.page.waitForSelector("#tw-sign", { timeout: 45_000 }); await sleep(1100); await tap(p, "#tw-sign"); };
const toast = (p, t) => p.page.waitForSelector(`.toast.on:has-text("${t}")`, { timeout: 60_000 });
const act = (p, t) => tap(p, p.page.locator(`.drawer .act >> text="${t}"`));
const closeDrawer = async (p) => { if (await p.page.locator(".drawer").count()) { await p.page.keyboard.press("Escape"); await p.page.waitForSelector(".drawer", { state: "detached" }); } };
const openCard = async (p, ref) => { await closeDrawer(p); await p.page.waitForSelector(`[data-id="${ref}"]`, { timeout: 45_000 }); await tap(p, `[data-id="${ref}"]`); await p.page.waitForSelector(".drawer .rails"); await sleep(600); };

const stageCtx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR }), stage = await stageCtx.newPage();
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
async function card(title, body, ms = 5000, caption = "") { await stage.setContent(`<body style="margin:0;height:100vh;box-sizing:border-box;background:#0f1013;color:#fff;font:21px/1.55 'Helvetica Neue',system-ui;display:flex;flex-direction:column;justify-content:center;padding:0 130px"><h1 style="font-size:58px;font-weight:500;letter-spacing:-.045em;line-height:1.06;margin:0 0 30px">${esc(title)}</h1>${body}</body>`); await film(stage); if (caption) say(caption); await sleep(ms); }
const list = (rows) => `<div style="display:grid;gap:13px;color:#c9ccd3">${rows.map((r) => `<div>${esc(r)}</div>`).join("")}</div>`;
const term = (lines) => `<div style="background:#1b1d22;border-radius:18px;padding:30px 34px;font:18px/1.75 Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere">${lines.map(([t, c]) => `<div style="color:${c ?? "#c9ccd3"}">${esc(t)}</div>`).join("")}</div>`;
const G = "#5ad18a", R = "#ff8a80", O = "#ffb079";

let failed = null;
try {
  const [ada, ben, chi] = await Promise.all(["Ada", "Ben", "Chi"].map(person));
  await card("Trezo", list(["A shared treasury on Stellar that no one can move alone.", "", `Recorded on ${BASE.replace(/^https?:\/\//, "")} with real transactions on Stellar Testnet.`, "Three people, three separate browsers, three separate keys.", "A test wallet stands in for the Freighter extension. Keys never enter a page.", "Testnet assets only. No monetary value."]), 6500, "Trezo: full workflow demonstration");

  await ada.page.goto(BASE); await sleep(1500); await film(ada.page); say("The public site"); await sleep(3500);
  for (const y of [900, 1800, 2700]) { await ada.page.evaluate((y) => scrollTo({ top: y, behavior: "smooth" }), y); await sleep(1500); }
  await ada.page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" })); await sleep(1200);

  // Sign in
  say("Ada signs in by proving control of their key", "Ada"); await tap(ada, ".hero .btn.sm"); await ada.page.waitForURL("**/login**"); await sleep(700); await tap(ada, ".gatebox .btn"); await walletSign(ada); await ada.page.waitForURL("**/app"); await sleep(900);
  await cut(); await ada.api("PATCH", "/auth/me", { displayName: "Ada" });
  for (const p of [ben, chi]) { await p.page.goto(`${BASE}/login`); await film(p.page); say(`${p.name} signs in from a different browser with a different key`, p.name); await tap(p, ".gatebox .btn", { wait: 150 }); await walletSign(p); await p.page.waitForURL("**/app"); await sleep(700); await cut(); await p.api("PATCH", "/auth/me", { displayName: p.name }); }

  // Setup
  const master = Keypair.random(); ada.extra.push(master); await ada.page.reload(); await film(ada.page); say("Ada creates the organization", "Ada"); await type(ada, "#org-name", "Trezo Demo"); await tap(ada, ".pick form.inline .add"); await ada.page.waitForURL("**/setup"); await sleep(700);
  ada.at = 1; say("A new, dedicated Testnet account becomes the treasury", "Ada"); await tap(ada, "text=Use the account in Freighter"); await ada.page.waitForFunction((k) => document.querySelector("#ta").value === k, master.publicKey()); await tap(ada, "text=Fund on Testnet"); await toast(ada, "Funded"); await sleep(900); await tap(ada, ".wform .big"); await ada.page.waitForSelector(".wstep"); await sleep(700);
  say("Three signers are registered, each with a title and weight", "Ada");
  for (const [p, t] of [[ada, "Treasurer"], [ben, "Finance"], [chi, "Director"]]) { await type(ada, "#st", t); await type(ada, "#sk", p.pk, { paste: true }); await tap(ada, "text=Add signer"); await ada.page.waitForSelector(`.people >> text=${p.name}`); await sleep(500); }
  await shot(ada.page, "01-signers-registered"); say("The threshold: any 2 of 3 must sign", "Ada"); await ada.page.locator("#th").scrollIntoViewIfNeeded(); await sleep(2600);
  say("One transaction adds the signers and retires the treasury's own key", "Ada"); await tap(ada, "text=Review setup"); await ada.page.waitForSelector("#agree"); await sleep(2400); await tap(ada, "#agree"); await tap(ada, "text=Sign with the treasury account"); await walletSign(ada); await sleep(1500);
  await ada.page.waitForURL(/\/app\/[^/]+$/, { timeout: 120_000 }); await ada.page.waitForSelector(".board"); ada.at = 0; say("Stellar confirmed the treasury", "Ada"); await sleep(2600);
  const org = ada.page.url().split("/").pop().split("?")[0], oid = (await ada.api("GET", `/organizations/${org}`)).body, tid = oid.treasuries[0].id, treasury = (await ada.api("GET", `/treasuries/${tid}`)).body;
  await tap(ada, '.nav >> text="Summary"'); await ada.page.waitForSelector(".sum"); say("Signers and thresholds, read from Stellar", "Ada"); await sleep(2600); await shot(ada.page, "02-treasury-summary"); await cut();

  // Independent inspection
  const acct = await json(`${HZ}/accounts/${master.publicKey()}`); writeFileSync(`${OUT}/horizon-treasury-account.json`, JSON.stringify(acct, null, 2));
  const signersOk = [ada, ben, chi].every((p) => acct.signers.some((s) => s.key === p.pk && s.weight === 1)) && acct.signers.find((s) => s.key === master.publicKey()).weight === 0;
  prove(1, "Testnet treasury configured with multiple authorized signers", signersOk && treasury.status === "ACTIVE", { account: master.publicKey(), setupTransaction: treasury.setup.txHash, explorer: explorer("tx", treasury.setup.txHash), signers: acct.signers.map((s) => ({ key: s.key, weight: s.weight })) });
  prove(2, "Signature threshold defined and independently inspected on Horizon", acct.thresholds.low_threshold === 2 && acct.thresholds.med_threshold === 2 && acct.thresholds.high_threshold === 2, { thresholds: acct.thresholds, horizon: `${HZ}/accounts/${master.publicKey()}` });
  await card("Checked without Trezo", term([[`GET horizon-testnet.stellar.org/accounts/`, O], [master.publicKey(), O], [""], [`thresholds  low ${acct.thresholds.low_threshold}  medium ${acct.thresholds.med_threshold}  high ${acct.thresholds.high_threshold}`, G], ...acct.signers.map((s) => [`weight ${s.weight}  ${s.key.slice(0, 12)}…${s.key.slice(-8)}${s.key === master.publicKey() ? "   the account's own key, retired" : ""}`])]), 6500, "Stellar's own record of the account: 2 of 3, own key retired");

  // Proposal
  const recipient = Keypair.random(); await fund(recipient.publicKey()); await ada.page.goto(`${BASE}/app/${org}`); await ada.page.waitForSelector(".board"); await sleep(800); await film(ada.page);
  const fill = async (p, amount, to, why) => { await closeDrawer(p); await tap(p, ".bar .add"); await p.page.waitForSelector("#fa"); await sleep(400); await type(p, "#fa", amount); await type(p, "#ft", to, { paste: true }); await type(p, "#fp", why); };
  say("Invalid payments are refused: too many decimals", "Ada"); await fill(ada, "1.123456789", recipient.publicKey(), "Test"); await tap(ada, ".drawer form .add"); await ada.page.waitForSelector(".drawer .err:has-text('7 decimal')"); await sleep(1500);
  say("And a recipient account that does not exist", "Ada"); await type(ada, "#fa", "5"); await type(ada, "#ft", Keypair.random().publicKey(), { paste: true }); await tap(ada, ".drawer form .add"); await ada.page.waitForSelector(".drawer .err:has-text('does not exist')"); await sleep(1800); await shot(ada.page, "03-invalid-refused"); await closeDrawer(ada);
  say("A valid proposal: recipient, asset, amount and purpose", "Ada"); await fill(ada, "12.5", recipient.publicKey(), "Server hosting, Q4"); await sleep(700); await tap(ada, ".drawer form .add"); await toast(ada, "TRZ-0001 created"); await sleep(900); await openCard(ada, "TRZ-0001"); await sleep(1800); await shot(ada.page, "04-proposal");
  const P1 = (await ada.api("GET", `/treasuries/${tid}/proposals`)).body.proposals[0], get = async (id) => (await ada.api("GET", `/proposals/${id}`)).body;
  prove(3, "An authorized user created a payment proposal", P1.reference === "TRZ-0001", { id: P1.id, reference: P1.reference, createdAt: P1.createdAt });
  prove(4, "Proposal holds the correct recipient, asset, amount and purpose", P1.recipient === recipient.publicKey() && P1.assetCode === "XLM" && P1.amount === "12.5000000" && P1.purpose === "Server hosting, Q4", { recipient: P1.recipient, asset: P1.assetCode, amount: P1.amount, purpose: P1.purpose });

  // Approvals
  say("Ada approves: 1 of 2, one more needed", "Ada"); await act(ada, "Approve"); await toast(ada, "More approvals"); await sleep(1800); const half = await get(P1.id);
  await cut(); await ben.page.goto(`${BASE}/app/${org}`); await ben.page.waitForSelector(".board"); await sleep(700); await film(ben.page); say("Ben reviews the details, then approves", "Ben"); await openCard(ben, "TRZ-0001"); await sleep(2200); await act(ben, "Approve"); await toast(ben, "No money has moved"); say("Approved is not paid. No money has moved.", "Ben"); await sleep(2800); await shot(ben.page, "05-approved-not-paid"); const full = await get(P1.id);
  prove(5, "Authorized signers reviewed and approved", full.proposalStatus === "APPROVED" && full.approval.decisions.length === 2, { approvedBy: full.approval.decisions.map((d) => d.signerKey) });
  prove(6, "Required and received approvals tracked", half.approval.approvals === 1 && half.approval.remainingWeight === 1 && full.approval.remainingWeight === 0 && full.moneyMoved === "NO", { afterFirst: `${half.approval.approvals} of ${half.approval.threshold}, ${half.approval.remainingWeight} needed`, afterSecond: `${full.approval.approvals} of ${full.approval.threshold}`, moneyMoved: full.moneyMoved });

  // Signing
  say("Ben starts signing. The browser decodes the exact transaction.", "Ben"); await act(ben, "Start signing"); await ben.page.waitForSelector("text=Is this right?"); await sleep(3800); await shot(ben.page, "06-check-before-signing"); await act(ben, "Sign in Freighter"); await walletSign(ben); await ben.page.waitForSelector(".drawer >> text=1 of 2 signed"); say("1 of 2 signatures. There is no way to execute yet.", "Ben"); await sleep(2600); await shot(ben.page, "07-one-signature"); await cut();
  const eid = (await get(P1.id)).execution.id, env = (await ada.api("GET", `/envelopes/${eid}`)).body, refused = await ada.api("POST", `/envelopes/${eid}/execute`);
  const oneSig = TransactionBuilder.fromXDR(env.unsignedXdr, Networks.TESTNET); oneSig.sign(ben.key); const direct = await until("direct submission answer", async () => { const r = await horizon.submit(oneSig.toXDR()); return r.status === "TRY_AGAIN_LATER" ? null : r; }, 30), absent = await horizon.getTransaction(env.txHash);
  prove(9, "A transaction with insufficient signatures cannot execute", refused.status === 409 && refused.body.code === "INSUFFICIENT_SIGNATURES" && direct.status === "ERROR" && direct.result.transaction === "txBadAuth" && absent === null, { trezo: refused.body.code, stellar: direct, onLedger: absent !== null, hash: env.txHash });
  await card("One signature is not enough", term([["Asked Trezo to execute", O], [`${refused.status}  ${refused.body.code}`, R], [""], ["Bypassed Trezo: sent the one-signature transaction straight to Stellar", O], [`${direct.status}  ${direct.result.transaction}`, R], [""], ["On the ledger: no. Stellar itself enforces the threshold.", G]]), 7000, "Trezo refuses, and Stellar refuses");

  // Execute
  await ada.page.reload(); await ada.page.waitForSelector(".board"); await film(ada.page); say("Ada checks and adds the second signature", "Ada"); await openCard(ada, "TRZ-0001"); await act(ada, "Review and sign"); await ada.page.waitForSelector("text=Is this right?"); await sleep(1800); await act(ada, "Sign in Freighter"); await walletSign(ada); await ada.page.waitForSelector('.drawer .act >> text="Execute payment"', { timeout: 45_000 }); await sleep(1200);
  say("Ada executes, while 20 more execute requests hit Trezo at the same time", "Ada"); const b = await ada.page.locator('.drawer .act >> text="Execute payment"').boundingBox(); await ada.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 }); await sleep(500);
  const burst = Promise.all([ada, ben, chi].flatMap((p) => Array.from({ length: p === ada ? 8 : 6 }, () => p.api("POST", `/envelopes/${eid}/execute`)))); await ada.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const burstResult = await burst; await ada.page.waitForSelector(".drawer >> text=paid on Stellar", { timeout: 120_000 }); say("Paid: confirmed by the Stellar ledger", "Ada"); await sleep(3500); await shot(ada.page, "08-paid");
  const done = await get(P1.id), hash = done.execution.txHash, tx = await json(`${HZ}/transactions/${hash}`), op = (await json(`${HZ}/transactions/${hash}/operations`))._embedded.records[0]; writeFileSync(`${OUT}/horizon-payment-transaction.json`, JSON.stringify({ transaction: tx, operation: op }, null, 2));
  await cut(); await sleep(6000); const pays = (await json(`${HZ}/accounts/${recipient.publicKey()}/payments?limit=100`))._embedded.records.filter((r) => r.from === master.publicKey()), memo = Buffer.from(tx.memo, "base64").toString("hex");
  const tally = burstResult.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});
  prove(7, "Payment executed after the required signatures", done.displayStatus === "SUCCESSFUL", { hash, ledger: done.execution.ledger });
  prove(8, "Multi-signature payment independently verifiable on Testnet", tx.successful && tx.signatures.length === 2 && op.to === recipient.publicKey() && op.amount === "12.5000000" && memo === done.contentHash, { explorer: explorer("tx", hash), signatures: tx.signatures.length, to: op.to, amount: op.amount, memoMatchesProposal: memo === done.contentHash });
  prove(12, "Repeated execution requests made one payment", pays.length === 1 && burstResult.every((r) => r.status === 200 && r.body.txHash === hash), { requests: burstResult.length + 1, responses: tally, ledgerPayments: pays.length });
  await card("Verified on Stellar, without Trezo", term([[`GET horizon-testnet.stellar.org/transactions/`, O], [hash, O], [""], [`successful   ${tx.successful}`, G], [`ledger       ${tx.ledger}`], [`signatures   ${tx.signatures.length}`], [`amount       ${op.amount} XLM`], [`to           ${op.to}`], [`memo         matches this proposal's fingerprint`, G], [""], [`21 execute requests, ${pays.length} payment on the ledger`, G]]), 8500, "Two signatures, the right recipient and amount, paid exactly once");
  const ex = await stageCtx.newPage(); const shown = await ex.goto(explorer("tx", hash), { timeout: 30_000, waitUntil: "domcontentloaded" }).then(() => sleep(6000)).then(() => ex.locator("body").innerText()).then((t) => t.includes(hash.slice(0, 8)) || /Transaction/i.test(t)).catch(() => false);
  if (shown) { await film(ex); say("The same payment on the public Stellar explorer"); await sleep(5500); await shot(ex, "09-explorer"); await cut(); } await ex.close();

  // Reject
  await ada.page.goto(`${BASE}/app/${org}`); await ada.page.waitForSelector(".board"); await sleep(600); await film(ada.page); say("A second proposal, to be rejected", "Ada"); await fill(ada, "1", recipient.publicKey(), "Second monitor"); await tap(ada, ".drawer form .add"); await toast(ada, "TRZ-0002"); await sleep(600); await cut();
  for (const p of [ben, chi]) { await p.page.goto(`${BASE}/app/${org}`); await p.page.waitForSelector(".board"); await film(p.page); say(`${p.name} rejects it`, p.name); await openCard(p, "TRZ-0002"); await act(p, "Reject"); await type(p, "#reason", "Not in the budget"); await act(p, "Reject payment"); await toast(p, "You rejected"); await sleep(1300); }
  await shot(chi.page, "10-rejected"); await cut(); const plist = (await ada.api("GET", `/treasuries/${tid}/proposals`)).body.proposals, P2 = plist.find((x) => x.reference === "TRZ-0002"), blocked2 = [await ada.api("POST", `/proposals/${P2.id}/envelope`), await ada.api("PUT", `/proposals/${P2.id}/decision`, { decision: "APPROVE" })];

  // Cancel while fully signed
  await ada.page.goto(`${BASE}/app/${org}`); await ada.page.waitForSelector(".board"); await sleep(600); await film(ada.page); say("A third proposal, cancelled after it was fully signed", "Ada"); await fill(ada, "2", recipient.publicKey(), "Wrong invoice"); await tap(ada, ".drawer form .add"); await toast(ada, "TRZ-0003"); await cut();
  const P3 = (await ada.api("GET", `/treasuries/${tid}/proposals`)).body.proposals.find((x) => x.reference === "TRZ-0003"); for (const p of [ada, ben]) await p.api("PUT", `/proposals/${P3.id}/decision`, { decision: "APPROVE" });
  const e3 = (await ada.api("POST", `/proposals/${P3.id}/envelope`)).body; for (const p of [ada, ben]) { const t = TransactionBuilder.fromXDR(e3.unsignedXdr, Networks.TESTNET); t.sign(p.key); await p.api("POST", `/envelopes/${e3.id}/signatures`, { signedXdr: t.toXDR() }); }
  await ada.page.goto(`${BASE}/app/${org}`); await ada.page.waitForSelector(".board"); await sleep(600); await film(ada.page); await openCard(ada, "TRZ-0003"); say("Fully signed and ready, but Ada cancels it", "Ada"); await sleep(1800); await tap(ada, "text=Cancel this proposal"); await type(ada, "#reason", "Duplicate invoice"); await act(ada, "Cancel proposal"); await toast(ada, "Cancelled"); await sleep(2000); await shot(ada.page, "11-cancelled"); await cut();
  const blocked3 = await ada.api("POST", `/envelopes/${e3.id}/execute`), land3 = await horizon.getTransaction(e3.txHash);
  prove(10, "Rejected and cancelled proposals cannot proceed", blocked2.every((r) => r.status === 409) && blocked3.status === 409 && land3 === null, { rejected: blocked2.map((r) => r.body.code), cancelledWhileFullySigned: blocked3.body.code, onLedger: land3 !== null });
  await card("Rejected and cancelled stay stopped", term([["Sign the rejected proposal anyway", O], [`${blocked2[0].status}  ${blocked2[0].body.code}`, R], [""], ["Execute the cancelled, fully signed payment anyway", O], [`${blocked3.status}  ${blocked3.body.code}`, R], [""], ["On the ledger: no", G]]), 6000, "Every attempt to continue is refused");

  // A payment that fails on the ledger: the recipient closes its account just before it applies
  let failedView = null, tries = 0;
  while (!failedView && tries++ < 6) {
    const gone = Keypair.random(), sink = Keypair.random(); await Promise.all([fund(gone.publicKey()), fund(sink.publicKey())]); await sleep(3500);
    const made = await ada.api("POST", `/treasuries/${tid}/proposals`, { recipient: gone.publicKey(), assetCode: "XLM", assetIssuer: null, amount: "3", purpose: "Contractor, final part" }, { "idempotency-key": crypto.randomUUID() }); if (made.status !== 201) { console.log("seed", made.body); continue; }
    for (const p of [ada, ben]) await p.api("PUT", `/proposals/${made.body.id}/decision`, { decision: "APPROVE" }); const e = (await ada.api("POST", `/proposals/${made.body.id}/envelope`)).body; for (const p of [ada, ben]) { const t = TransactionBuilder.fromXDR(e.unsignedXdr, Networks.TESTNET); t.sign(p.key); await p.api("POST", `/envelopes/${e.id}/signatures`, { signedXdr: t.toXDR() }); }
    const a = await horizon.getAccount(gone.publicKey()), m = new TransactionBuilder(new Account(a.accountId, a.sequence.toString()), { fee: "5000000", networkPassphrase: Networks.TESTNET }).addOperation(Operation.accountMerge({ destination: sink.publicKey() })).setTimeout(120).build(); m.sign(gone);
    const l0 = (await horizon.getNetwork()).latestLedger; await until("ledger close", async () => (await horizon.getNetwork()).latestLedger > l0, 20); await horizon.submit(m.toXDR()).catch(() => 0);
    const r = await ada.api("POST", `/envelopes/${e.id}/execute`);
    if (r.status !== 200) { await ada.api("POST", `/proposals/${made.body.id}/cancel`, { reason: "Recipient closed its account" }); continue; }
    const v = await until("result", async () => { const x = await get(made.body.id); return ["SUCCESSFUL", "FAILED"].includes(x.displayStatus) && x; }); if (v.displayStatus === "FAILED") failedView = v;
  }
  const retry = failedView ? await ada.api("POST", `/proposals/${failedView.id}/envelope`) : null;
  prove(11, "Invalid transactions handled", failedView && failedView.moneyMoved === "NO" && retry.status === 409, { refusedBeforeSending: ["more than 7 decimals", "recipient does not exist"], failedOnLedger: failedView && { hash: failedView.execution.txHash, ledger: failedView.execution.ledger, operations: failedView.execution.operationCodes, explorer: explorer("tx", failedView.execution.txHash) }, retry: retry?.body?.code });
  if (failedView) { await ada.page.goto(`${BASE}/app/${org}`); await ada.page.waitForSelector(".board"); await film(ada.page); say("This recipient closed its account at the last moment: Stellar failed the payment", "Ada"); await openCard(ada, failedView.reference); await sleep(3800); await shot(ada.page, "12-failed-on-stellar"); await closeDrawer(ada); } else { await ada.page.goto(`${BASE}/app/${org}`); await ada.page.waitForSelector(".board"); await film(ada.page); }

  // Records
  say("Transactions: hashes, ledgers, results and explorer links", "Ada"); await tap(ada, '.tabs >> text="Transactions"'); await ada.page.waitForSelector(".tbl tbody tr"); await sleep(3200); await shot(ada.page, "13-transactions");
  say("Audit history: every step, with the record verified as unbroken", "Ada"); await tap(ada, '.nav >> text="Audit history"'); await ada.page.waitForSelector("text=No gaps or edits found"); await sleep(2500); await ada.page.mouse.move(760, 480); for (let i = 0; i < 6; i++) { await ada.page.mouse.wheel(0, 240); await sleep(350); } await sleep(800); await ada.page.evaluate(() => scrollTo(0, 0)); await shot(ada.page, "14-audit"); await cut();
  const ev = (await ada.api("GET", `/organizations/${org}/audit?limit=500`)).body.events, chain = (await ada.api("GET", `/organizations/${org}/audit/verify`)).body, kinds = [...new Set(ev.map((e) => e.type))].sort(), want = ["proposal.created", "proposal.approved_by", "proposal.rejected_by", "proposal.cancelled", "envelope.signed_by", "execution.submitted", "execution.successful", ...(failedView ? ["execution.failed"] : []), "execution.blocked"];
  writeFileSync(`${OUT}/audit-history.csv`, await ada.page.evaluate(async (o) => (await fetch(`/api/v1/organizations/${o}/audit?format=csv&limit=500`)).text(), org));
  prove(13, "Dashboard records creation, approvals, rejections, submission and outcomes", chain.valid && want.every((k) => kinds.includes(k)), { events: chain.events, chainValid: chain.valid, types: kinds });
  prove(14, "Complete workflow demonstrated on the running system", proofs.every((x) => x.ok), { site: BASE, from: "treasury setup", to: "ledger verification" });
  await film(ada.page); await ada.page.goto(`${BASE}/app/${org}`); await ada.page.waitForSelector(".board .pc"); say("The board at the end", "Ada"); await sleep(3500); await shot(ada.page, "15-board");
  await card("Every requirement, shown", list([`Treasury   ${master.publicKey().slice(0, 14)}…${master.publicKey().slice(-8)}`, `Payment   ${hash.slice(0, 22)}…`, "", "2 of 3 signers. One signature refused by Trezo and by Stellar.", "21 execute requests, one payment.", "Rejected, cancelled and failed payments never moved money.", "", BASE.replace(/^https?:\/\//, "")]), 6500, "Stellar Testnet. No monetary value.");
  await cut();
  writeFileSync(`${OUT}/proofs.json`, JSON.stringify({ recordedAt: new Date().toISOString(), site: BASE, network: "Stellar Testnet", wallet: "Stand-in test wallet answering the site's Freighter calls. Keys held outside the browser, never saved.", organization: org, treasury: master.publicKey(), recipient: recipient.publicKey(), people: Object.fromEntries([ada, ben, chi].map((p) => [p.name, p.pk])), proofs }, null, 2) + "\n");
} catch (e) { failed = e; console.log("STOPPED:", e.message.split("\n").slice(0, 5).join(" ")); let i = 0; for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${WORK}/stop-${i++}.png` }).catch(() => 0); await cut(); }

// Assemble ------------------------------------------------------------------
if (!failed) {
  const strip = await stageCtx.newPage(); await strip.setViewportSize({ width: W, height: 64 }); const strips = [];
  for (const [i, c] of caps.entries()) { await strip.setContent(`<body style="margin:0;height:64px;background:#0b0c0e;color:#fff;font:500 23px 'Helvetica Neue',system-ui;letter-spacing:-.01em;display:flex;align-items:center;gap:16px;padding:0 30px;box-sizing:border-box">${c.who ? `<span style="background:${COLORS[c.who]};color:#fff;border-radius:9px;padding:5px 13px;font-size:18px;font-weight:600">${c.who}</span>` : ""}<span style="flex:1">${esc(c.text)}</span><span style="font-size:15px;color:#9a9ca3">Stellar Testnet</span></body>`); const f = `${WORK}/cap${i}.png`; await strip.screenshot({ path: f }); strips.push(f); }
  const total = frames.reduce((s, f) => s + f.d, 0);
  writeFileSync(`${WORK}/v.txt`, "ffconcat version 1.0\n" + frames.map((f) => `file '${f.file}'\nduration ${f.d.toFixed(4)}`).join("\n") + `\nfile '${frames.at(-1).file}'\n`);
  writeFileSync(`${WORK}/c.txt`, "ffconcat version 1.0\n" + caps.map((c, i) => `file '${strips[i]}'\nduration ${Math.max(0.05, (caps[i + 1]?.t ?? total) - c.t).toFixed(4)}`).join("\n") + `\nfile '${strips.at(-1)}'\n`);
  const ts = (s) => new Date(s * 1000).toISOString().slice(11, 23); writeFileSync(`${OUT}/trezo-demo.vtt`, "WEBVTT\n\n" + caps.map((c, i) => `${ts(c.t)} --> ${ts(caps[i + 1]?.t ?? total)}\n${c.who ? c.who + ": " : ""}${c.text}\n`).join("\n"));
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${WORK}/v.txt`, "-f", "concat", "-safe", "0", "-i", `${WORK}/c.txt`, "-filter_complex", "[0:v]fps=30,scale=1920:1000:force_original_aspect_ratio=decrease,pad=1920:1000:(ow-iw)/2:(oh-ih)/2:color=0x0b0c0e,setsar=1[a];[1:v]fps=30,scale=1920:80,setsar=1[b];[a][b]vstack,format=yuv420p[o]", "-map", "[o]", "-t", total.toFixed(2), "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-movflags", "+faststart", `${OUT}/trezo-demo.mp4`]);
  console.log(`video ${(total / 60).toFixed(1)} min, ${proofs.filter((p) => p.ok).length}/${proofs.length} proofs`);
}
await browser.close(); process.exit(failed || proofs.some((p) => !p.ok) ? 1 : 0);
