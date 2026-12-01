// Real web app + API + worker, three browsers, live Testnet.
// The test wallet signs in this process. Secret keys never enter a page and are never printed.
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { Keypair, Networks, TransactionBuilder, Operation, Asset } from "@stellar/stellar-sdk";
import { chromium } from "playwright-core";
const need = createRequire(new URL("../../api/package.json", import.meta.url));
const pg = need("pg");
const { migrate } = await import("../../api/dist/database/migrate.js");

const OWNER = "postgres://trezo_owner:local_only@127.0.0.1:5440", APP = "postgres://trezo_app:local_only@127.0.0.1:5440";
const db = `trezo_web_${Date.now()}`, API = 4223, WEB = 3223, ORIGIN = `http://localhost:${WEB}`, HORIZON = "https://horizon-testnet.stellar.org";
const SHOTS = process.env.SHOTS ?? "/tmp/trezo-shots";
mkdirSync(SHOTS, { recursive: true });
const root = new URL("..", import.meta.url).pathname, apiRoot = new URL("../../api", import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, total = 0;
const check = (name, ok, detail = "") => { total++; if (ok) passed++; console.log(ok ? "PASS" : "FAIL", name, detail); };
const children = [];
const p0 = (r) => `${r.request().method()} ${new URL(r.url()).pathname}`;
const run = (cmd, args, cwd, env) => { const c = spawn(cmd, args, { cwd, stdio: ["ignore", process.env.LOGS ? "inherit" : "ignore", "inherit"], env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } }); children.push(c); return c; };
const until = async (what, fn, s = 60) => { for (let i = 0; i < s; i++) { const v = await fn().catch(() => null); if (v) return v; await sleep(1000); } throw new Error(`Timed out: ${what}`); };

const admin = new pg.Client({ connectionString: `${OWNER}/postgres` });
await admin.connect(); await admin.query(`CREATE DATABASE ${db}`);
let browser;
try {
  await migrate(`${OWNER}/${db}`);
  execFileSync("node_modules/.bin/next", ["build"], { cwd: root, stdio: "ignore", env: { ...process.env, NEXT_PUBLIC_TEST_WALLET: "1", NEXT_DIST_DIR: ".next-e2e", API_INTERNAL_URL: `http://127.0.0.1:${API}` } });
  const env = { NODE_ENV: "development", PORT: String(API), DATABASE_URL: `${APP}/${db}`, SEP10_SIGNING_SECRET: Keypair.random().secret(), STELLAR_NETWORK_PASSPHRASE: Networks.TESTNET, HORIZON_URL: HORIZON, PUBLIC_WEB_ORIGIN: ORIGIN, TRUST_PROXY_HOPS: "1" };
  run(process.execPath, ["dist/main.js"], apiRoot, env); run(process.execPath, ["dist/worker.js"], apiRoot, env);
  run("node_modules/.bin/next", ["start", "-p", String(WEB)], root, { NEXT_DIST_DIR: ".next-e2e", API_INTERNAL_URL: `http://127.0.0.1:${API}`, NODE_ENV: "production" });
  await until("stack", async () => (await fetch(`${ORIGIN}/api/v1/health`)).ok);

  browser = await chromium.launch({ channel: "chrome" });
  const problems = [];
  async function person(name, key = Keypair.random()) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const page = await context.newPage(), state = { keys: [key], at: 0, decline: false };
    await page.exposeFunction("__tw_address", () => state.keys[state.at].publicKey());
    await page.exposeFunction("__tw_sign", (xdr, address) => { if (state.decline) throw new Error("User declined"); const k = state.keys.find((x) => x.publicKey() === address); const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); t.sign(k); return t.toXDR(); });
    await page.addInitScript(() => { window.__trezoTestWallet = { address: () => window.__tw_address(), sign: (x, a) => window.__tw_sign(x, a) }; });
    page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
    page.on("response", (r) => { if (r.status() >= 500) console.log("HTTP", r.status(), p0(r), name); });
    page.on("console", (m) => { if (m.type() === "error" && !/status of 4(0[0-9]|22)/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
    return { name, key, pk: key.publicKey(), page, state, context };
  }
  async function signIn(p) {
    await p.page.goto(`${ORIGIN}/login`); await p.page.click(".gatebox .btn"); await p.page.waitForURL("**/app");
    await p.page.click("text=Add your name"); await p.page.fill("#my-name", p.name); await p.page.click(".pickme .add"); await p.page.waitForSelector(`.pickme >> text=${p.name}`);
  }
  const [ada, ben, chi] = await Promise.all([person("Ada"), person("Ben"), person("Chi")]);
  const toast = (p, text) => p.page.waitForSelector(`.toast.on:has-text("${text}")`, { timeout: 30_000 });

  // Landing, login
  await ada.page.goto(ORIGIN); check("landing renders", (await ada.page.locator("h1").getAttribute("aria-label")) === "The shared treasury no one can move alone");
  await ada.page.goto(`${ORIGIN}/app`); await ada.page.waitForURL("**/login**"); check("signed-out people are sent to login", true);
  await Promise.all([signIn(ada), signIn(ben), signIn(chi)]); check("three people sign in with their own wallets", true);
  const cookie = (await ada.context.cookies()).find((c) => c.name === "trezo_session"); check("session cookie is HttpOnly", cookie?.httpOnly && cookie.sameSite === "Lax");

  // Treasury setup
  const master = Keypair.random(); ada.state.keys.push(master);
  await ada.page.fill("#org-name", "Acme Collective"); await ada.page.click(".pick form.inline .add"); await ada.page.waitForURL("**/setup");
  await ada.page.click("text=Use the account in Freighter"); await ada.page.waitForSelector("text=That is the account you signed in with"); check("refuses the sign-in account as the treasury", true);
  ada.state.at = 1; await ada.page.click("text=Use the account in Freighter"); await ada.page.waitForFunction((k) => document.querySelector("#ta").value === k, master.publicKey());
  await ada.page.click("text=Fund on Testnet"); await toast(ada, "Funded"); await ada.page.click(".wform .big"); await ada.page.waitForSelector(".wstep");
  check("treasury account funded from the app", true);
  for (const [p, title] of [[ada, "Treasurer"], [ben, "Finance"], [chi, "Director"]]) { await ada.page.fill("#st", title); await ada.page.fill("#sk", p.pk); await ada.page.click("text=Add signer"); await ada.page.waitForSelector(`.people >> text=${p.name}`); }
  check("signers show as proven", (await ada.page.locator(".people .ch.b").count()) === 3);
  await ben.page.reload(); await ben.page.waitForSelector("text=It opens once setup is confirmed"); check("invited signers see their invitation", true);
  await ada.page.screenshot({ path: `${SHOTS}/setup.png`, fullPage: true });
  await ada.page.click("text=Review setup"); await ada.page.check("#agree");
  ada.state.at = 0; await ada.page.click("text=Sign with the treasury account"); await ada.page.waitForSelector("text=Switch your wallet to"); check("wrong wallet account is explained", true);
  ada.state.at = 1; await ada.page.click("text=Sign with the treasury account"); await ada.page.waitForURL(/\/app\/[^/]+$/, { timeout: 90_000 }); await ada.page.waitForSelector(".board");
  ada.state.at = 0; check("2-of-3 treasury confirmed on Stellar from the UI", true);
  const org = ada.page.url().split("/").pop();
  const account = await (await fetch(`${HORIZON}/accounts/${master.publicKey()}`)).json();
  check("Horizon agrees: thresholds 2, master retired", account.thresholds.med_threshold === 2 && account.signers.find((s) => s.key === master.publicKey()).weight === 0);
  for (const p of [ben, chi]) { await p.page.goto(`${ORIGIN}/app/${org}`); await p.page.waitForSelector(".board"); } check("signers get in without being members", true);

  // Payment
  const recipient = Keypair.random(); await fetch(`https://friendbot.stellar.org/?addr=${recipient.publicKey()}`);
  const propose = async (p, amount, purpose, to = recipient.publicKey()) => { await p.page.click(".bar .add"); await p.page.fill("#fa", amount); await p.page.fill("#ft", to); await p.page.fill("#fp", purpose); await p.page.click(".drawer form .add"); };
  await propose(ada, "1.123456789", "Bad"); await ada.page.waitForSelector(".drawer .err:has-text('7 decimal')"); await ada.page.keyboard.press("Escape"); await ada.page.waitForSelector(".drawer", { state: "detached" });
  await propose(ada, "5", "Nobody", Keypair.random().publicKey()); await ada.page.waitForSelector(".drawer .err:has-text('does not exist')"); await ada.page.keyboard.press("Escape"); await ada.page.waitForSelector(".drawer", { state: "detached" }); check("bad amount and missing account are refused", true);
  await propose(ada, "12.5", process.env.PURPOSE ?? "<img src=x onerror=alert(1)> Server hosting"); await toast(ada, "TRZ-0001 created");
  const openCard = async (p, ref) => { await p.page.waitForSelector(`[data-id="${ref}"]`, { timeout: 30_000 }); await p.page.click(`[data-id="${ref}"]`); await p.page.waitForSelector(".drawer .rails"); };
  const act = async (p, text) => { await p.page.click(`.drawer .act >> text="${text}"`); };
  await openCard(ada, "TRZ-0001"); check("purpose is shown as text, not run", (await ada.page.locator(".drawer").innerText()).includes(process.env.PURPOSE ?? "<img src=x"));
  await act(ada, "Approve"); await toast(ada, "More approvals"); await openCard(ben, "TRZ-0001"); await act(ben, "Approve"); await toast(ben, "No money has moved");
  check("approved is not paid", (await ben.page.locator(".drawer").innerText()).includes("No money has moved"));
  await act(ben, "Start signing"); await ben.page.waitForSelector("text=Is this right?"); const shown = (await ben.page.locator(".drawer").innerText()).replace(/\s/g, ""); check("review shows the decoded recipient in full", shown.includes(recipient.publicKey()));
  await ben.page.screenshot({ path: `${SHOTS}/review.png` });
  ben.state.decline = true; await act(ben, "Sign in Freighter"); await ben.page.waitForSelector(".drawer .err:has-text('declined')"); ben.state.decline = false; check("declining signs nothing", true);
  await act(ben, "Sign in Freighter"); await toast(ben, "Signed"); await ben.page.waitForSelector(".drawer >> text=1 of 2 signed"); check("one signature: no execute button", (await ben.page.locator(".drawer .act >> text=Execute payment").count()) === 0);
  await ben.page.screenshot({ path: `${SHOTS}/signing.png` });

  // A compromised server swaps the recipient: the browser must refuse
  const evil = Keypair.random().publicKey();
  await chi.page.route("**/api/v1/envelopes/*", async (route) => { const r = await route.fetch(), j = await r.json(); const t = TransactionBuilder.fromXDR(j.unsignedXdr, Networks.TESTNET); const s = TransactionBuilder.cloneFrom(t); s.clearOperations().addOperation(Operation.payment({ destination: evil, asset: Asset.native(), amount: "12.5" })); const swapped = s.build(); await route.fulfill({ response: r, json: { ...j, unsignedXdr: swapped.toXDR(), txHash: Buffer.from(swapped.hash()).toString("hex") } }); });
  await openCard(chi, "TRZ-0001"); await act(chi, "Review and sign"); await chi.page.waitForSelector("text=Do not sign this"); check("swapped recipient is caught and signing is disabled", await chi.page.locator('.drawer .act >> text="Sign in Freighter"').isDisabled());
  await chi.page.screenshot({ path: `${SHOTS}/tampered.png` }); await chi.page.unroute("**/api/v1/envelopes/*"); await chi.page.keyboard.press("Escape");

  await ada.page.waitForSelector('.drawer .act >> text="Review and sign"', { timeout: 30_000 }); await act(ada, "Review and sign"); await act(ada, "Sign in Freighter"); await ada.page.waitForSelector('.drawer .act >> text="Execute payment"');
  await ada.page.locator('.drawer .act >> text="Execute payment"').dblclick(); await toast(ada, "Sent to Stellar"); await ada.page.waitForSelector(".drawer >> text=paid on Stellar", { timeout: 90_000 });
  check("payment is paid, confirmed by the ledger", true); await ada.page.screenshot({ path: `${SHOTS}/paid.png` });
  const hash = (await ada.page.locator('.drawer a.lk[href*="stellar.expert"]').getAttribute("href")).split("/").pop();
  const tx = await (await fetch(`${HORIZON}/transactions/${hash}`)).json(), op = (await (await fetch(`${HORIZON}/transactions/${hash}/operations`)).json())._embedded.records[0];
  check("verified on Horizon: amount, recipient, 2 signatures", tx.successful && tx.signatures.length === 2 && op.to === recipient.publicKey() && op.amount === "12.5000000", hash);
  await sleep(6000); const pays = (await (await fetch(`${HORIZON}/accounts/${recipient.publicKey()}/payments?limit=50`)).json())._embedded.records.filter((r) => r.from === master.publicKey()); check("double click made one payment", pays.length === 1);
  await ada.page.keyboard.press("Escape"); await ada.page.waitForSelector('.col[aria-label="Paid"] [data-id="TRZ-0001"]'); check("card moved to Paid", true);
  await ada.page.waitForFunction(() => /12\s*\.50 XLM/.test(document.querySelectorAll(".stat")[1].innerText.replace(/\n/g, "")) && document.querySelectorAll(".stat")[0].innerText.includes("9,987"), null, { timeout: 25000 }); check("balance and totals update after the ledger result", true);

  const past = await person("Clock", ada.key); await past.page.goto(`${ORIGIN}/login`); await past.page.click(".gatebox .btn"); await past.page.waitForURL("**/app"); await past.page.goto(`${ORIGIN}/app/${org}`); await past.page.waitForSelector('.col[aria-label="Paid"] .pc');
  const later = new Date(); later.setMonth(later.getMonth() + 1, 15); await past.page.clock.setFixedTime(later);
  await past.page.waitForFunction((m) => document.querySelector(".hd p").innerText.includes(m) && document.querySelectorAll(".stat")[1].innerText.includes("0 payments"), later.toLocaleDateString("en-US", { month: "long", year: "numeric" }), { timeout: 40000 }); check("a page left open into the next month corrects itself", true); await past.context.close();

  // Reject, cancel
  await propose(ada, "1", "Second monitor"); await toast(ada, "TRZ-0002"); for (const p of [ben, chi]) { await p.page.keyboard.press("Escape"); await sleep(700); await openCard(p, "TRZ-0002"); await act(p, "Reject"); await act(p, "Reject payment"); await toast(p, "You rejected"); }
  await ada.page.waitForSelector('.col[aria-label="Stopped"] [data-id="TRZ-0002"]', { timeout: 30_000 }); check("two rejections stop a proposal", true);
  await propose(ada, "2", "Wrong invoice"); await toast(ada, "TRZ-0003"); await openCard(ada, "TRZ-0003"); await ada.page.click("text=Cancel this proposal"); await ada.page.fill("#reason", "Duplicate"); await act(ada, "Cancel proposal"); await toast(ada, "Cancelled"); await ada.page.keyboard.press("Escape"); await ada.page.waitForSelector('.col[aria-label="Stopped"] [data-id="TRZ-0003"]'); check("cancelling works", true);
  await propose(ada, "45", "Design retainer"); await toast(ada, "TRZ-0004"); await propose(ada, "18.2", "Travel refund"); await toast(ada, "TRZ-0005"); await openCard(chi, "TRZ-0004").catch(async () => { await chi.page.keyboard.press("Escape"); await sleep(600); await openCard(chi, "TRZ-0004"); }); await act(chi, "Approve"); await toast(chi, "More approvals");
  await sleep(1500); await ada.page.reload(); await ada.page.waitForSelector(".board .pc"); await sleep(2500); await ada.page.screenshot({ path: `${SHOTS}/board.png` });

  // Records, access
  for (const v of ["summary", "transactions", "signers", "audit", "members"]) { await ada.page.goto(`${ORIGIN}/app/${org}/${v}`); await ada.page.waitForSelector(".tbl, .sum"); await sleep(1200); await ada.page.screenshot({ path: `${SHOTS}/${v}.png` }); }
  await ada.page.goto(`${ORIGIN}/app/${org}/audit`); await ada.page.waitForSelector("text=No gaps or edits found"); check("audit screen verifies the chain", true);
  const csv = await ada.page.evaluate(async (o) => (await (await fetch(`/api/v1/organizations/${o}/audit?format=csv&limit=500`)).text()).split("\n").length, org); check("audit exports as CSV", csv > 10);
  await ada.page.goto(`${ORIGIN}/app/${org}?p=${"0".repeat(8)}-0000-4000-8000-000000000000`); await ada.page.waitForSelector(".drawer >> text=Not found"); check("unknown proposal link is handled", true);
  const mallory = await person("Mallory"); await signIn(mallory); await mallory.page.goto(`${ORIGIN}/app/${org}`); await mallory.page.waitForSelector("text=Not found"); check("strangers cannot open the organization", true);
  for (const path of ["/", "/login", `/app/${org}`, `/app/${org}/transactions`, `/app/${org}/setup?new=1`]) { await ada.page.setViewportSize({ width: 390, height: 844 }); await ada.page.goto(ORIGIN + path); await sleep(1800); const over = await ada.page.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(`phone width fits: ${path.replace(org, "org")}`, over <= 0, over > 0 ? `${over}px` : ""); if (path === `/app/${org}`) await ada.page.screenshot({ path: `${SHOTS}/phone.png` }); }
  await ada.page.setViewportSize({ width: 1440, height: 1000 }); await ada.page.goto(`${ORIGIN}/app/${org}`); await ada.page.waitForSelector(".board"); await ada.page.click("text=Log out"); await ada.page.waitForURL(`${ORIGIN}/`); await ada.page.goto(`${ORIGIN}/app`); await ada.page.waitForURL("**/login**"); check("log out ends the session", true);
  const csp = (await fetch(ORIGIN)).headers.get("content-security-policy"); check("strict CSP with a nonce, no inline script", /script-src 'self' 'nonce-/.test(csp) && !/script-src[^;]*unsafe-inline/.test(csp));
  check("no page errors or CSP violations", problems.length === 0, [...new Set(problems)].slice(0, 5).join(" | "));
} catch (e) {
  total++; console.log("FAIL stopped early:", e.message.split("\n").slice(0, 6).join(" "));
  if (browser) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/fail-${i}.png` }).catch(() => 0);
} finally {
  await browser?.close();
  for (const c of children) c.kill("SIGTERM");
  await Promise.all(children.map((c) => c.exitCode !== null || new Promise((r) => { c.once("exit", r); setTimeout(r, 4000); })));
  await admin.query(`DROP DATABASE ${db} WITH (FORCE)`); await admin.end();
}
console.log(`${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
