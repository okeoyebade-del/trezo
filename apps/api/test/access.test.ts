import { Keypair, Networks } from "@stellar/stellar-sdk";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../dist/config/config.js";
import { WorkerService } from "../dist/worker/worker.service.js";
import { AuthService } from "../dist/auth/auth.service.js";
import { Database } from "../dist/database/database.module.js";
import { FakeStellar } from "./fake-stellar.js";
import { approved, envelopeFor, propose, ready, setupTreasury, startHarness, type Harness, type Setup } from "./harness.js";

let h: Harness & { gateway: FakeStellar }, s: Setup;
beforeAll(async () => { h = await startHarness() as typeof h; s = await setupTreasury(h); });
afterAll(async () => { await h.stop(); });

describe("login", () => {
  it("uses each challenge once", async () => {
    const k = Keypair.random();
    const c = (await h.anon("post", "/auth/challenge", { publicKey: k.publicKey() }).expect(200)).body.xdr;
    const signedXdr = h.sign(c, k);
    await h.anon("post", "/auth/verify", { signedXdr }).expect(200);
    await h.anon("post", "/auth/verify", { signedXdr }).expect(401);
  });
  it("refuses someone else's signature and an unsigned challenge", async () => {
    const c = (await h.anon("post", "/auth/challenge", { publicKey: Keypair.random().publicKey() }).expect(200)).body.xdr;
    await h.anon("post", "/auth/verify", { signedXdr: c }).expect(401);
    await h.anon("post", "/auth/verify", { signedXdr: h.sign(c, Keypair.random()) }).expect(401);
    await h.anon("post", "/auth/verify", { signedXdr: "junk" }).expect(401);
  });
  it("sets a protected cookie and revokes it on logout", async () => {
    const k = Keypair.random();
    const c = (await h.anon("post", "/auth/challenge", { publicKey: k.publicKey() })).body.xdr;
    const v = await h.anon("post", "/auth/verify", { signedXdr: h.sign(c, k) }).expect(200);
    const cookie = (v.headers["set-cookie"] as unknown as string[])[0]!;
    expect(cookie).toMatch(/HttpOnly/i); expect(cookie).toMatch(/SameSite=Lax/i);
    const me = h.call(cookie.split(";")[0]!);
    await me("get", "/auth/me").expect(200);
    await me("post", "/auth/logout").expect(204);
    await me("get", "/auth/me").expect(401);
  });
  it("lets people set their own name and see pending invitations", async () => {
    const p = await h.login(), master = Keypair.random();
    h.gateway.fund(master.publicKey());
    expect((await p.as("patch", "/auth/me", { displayName: "Ada" }).expect(200)).body.displayName).toBe("Ada");
    const t = (await s.admin.as("post", `/organizations/${s.org}/treasuries`, { mode: "SETUP", name: "Second", accountId: master.publicKey() }).expect(201)).body.id;
    await s.admin.as("post", `/treasuries/${t}/signers`, { publicKey: p.pk, weight: 1 }).expect(201);
    expect((await p.as("get", "/auth/me").expect(200)).body).toMatchObject({ signerOf: [], invitedTo: [{ treasuryId: t, treasuryName: "Second" }] });
    await p.as("get", `/treasuries/${t}`).expect(404);
  });
  it("stores no usable session token", async () => {
    const p = await h.login();
    const token = p.cookie.split("=")[1]!;
    expect((await h.owner.query("SELECT 1 FROM sessions WHERE token_hash = $1", [token])).rowCount).toBe(0);
  });
  it("blocks cross-site writes", async () => {
    await request(h.base).post("/api/v1/auth/challenge").send({ publicKey: s.admin.pk }).expect(403);
    await request(h.base).post("/api/v1/organizations").set("origin", "https://evil.test").set("cookie", s.admin.cookie).send({ name: "x" }).expect(403);
  });
});

describe("isolation between organizations", () => {
  it("hides everything from strangers, and needs login", async () => {
    const p = await approved(h, s), env = await envelopeFor(s.signers[0]!, p.id);
    const stranger = await h.login();
    await stranger.as("post", "/organizations", { name: "Other" }).expect(201);
    const reads = [`/organizations/${s.org}`, `/organizations/${s.org}/members`, `/organizations/${s.org}/audit`, `/organizations/${s.org}/audit/verify`, `/treasuries/${s.treasury}`,
      `/treasuries/${s.treasury}/proposals`, `/treasuries/${s.treasury}/transactions`, `/proposals/${p.id}`, `/envelopes/${env.id}`];
    for (const path of reads) { await stranger.as("get", path).expect(404); await h.anon("get", path).expect(401); }
    const writes: [any, string, object?][] = [["post", `/treasuries/${s.treasury}/sync`], ["put", `/proposals/${p.id}/decision`, { decision: "APPROVE" }], ["post", `/proposals/${p.id}/cancel`, { reason: "x" }],
      ["post", `/proposals/${p.id}/envelope`], ["post", `/envelopes/${env.id}/execute`], ["post", `/envelopes/${env.id}/signatures`, { signedXdr: "AAAA" }],
      ["post", `/organizations/${s.org}/members`, { publicKey: stranger.pk, role: "ADMIN" }], ["post", `/treasuries/${s.treasury}/signers`, { publicKey: stranger.pk, weight: 1 }]];
    for (const [m, path, body] of writes) { await stranger.as(m, path, body).expect(404); await h.anon(m, path, body).expect(401); }
    await s.admin.as("post", `/proposals/${p.id}/cancel`, { reason: "cleanup" }).expect(200);
  });
  it("limits viewers and proposers", async () => {
    const viewer = await h.login(), proposer = await h.login();
    await s.admin.as("post", `/organizations/${s.org}/members`, { publicKey: viewer.pk, role: "VIEWER" }).expect(201);
    await s.admin.as("post", `/organizations/${s.org}/members`, { publicKey: proposer.pk, role: "PROPOSER" }).expect(201);
    await viewer.as("get", `/treasuries/${s.treasury}`).expect(200);
    await expect(propose(h, s, viewer)).rejects.toThrow("FORBIDDEN");
    const p = await propose(h, s, proposer, { amount: "7" });
    for (const who of [viewer, proposer]) {
      await who.as("put", `/proposals/${p.id}/decision`, { decision: "APPROVE" }).expect(403);
      await who.as("post", `/organizations/${s.org}/members`, { publicKey: Keypair.random().publicKey(), role: "ADMIN" }).expect(403);
      await who.as("post", `/organizations/${s.org}/treasuries`, { mode: "LINK", name: "x", accountId: s.account }).expect(403);
    }
    await viewer.as("post", `/proposals/${p.id}/cancel`, { reason: "x" }).expect(403);
  });
  it("keeps at least one admin", async () => {
    const list = (await s.admin.as("get", `/organizations/${s.org}/members`).expect(200)).body;
    const me = list.find((m: any) => m.publicKey === s.admin.pk);
    expect((await s.admin.as("delete", `/organizations/${s.org}/members/${me.id}`).expect(409)).body.code).toBe("LAST_ADMIN");
    await s.admin.as("patch", `/organizations/${s.org}/members/${me.id}`, { role: "VIEWER" }).expect(409);
  });
});

describe("audit log", () => {
  const verify = async () => (await s.admin.as("get", `/organizations/${s.org}/audit/verify`).expect(200)).body;
  it("is intact, ordered and exportable", async () => {
    expect((await verify()).valid).toBe(true);
    const csv = await s.admin.as("get", `/organizations/${s.org}/audit?format=csv`).expect(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text.split("\n")[0]).toContain("seq,at,type");
  });
  it("cannot be changed by the application role, or quietly by the owner", async () => {
    const db = h.app.get(Database);
    for (const sql of ["UPDATE audit_events SET type='x'", "DELETE FROM audit_events", "TRUNCATE audit_events"]) await expect(db.pool.query(sql)).rejects.toThrow(/permission denied|append-only/);
    await expect(h.owner.query("DELETE FROM audit_events")).rejects.toThrow("append-only");
    await expect(h.owner.query("TRUNCATE audit_events CASCADE")).rejects.toThrow("append-only");
  });
  it("detects tampering", async () => {
    await h.owner.query("ALTER TABLE audit_events DISABLE TRIGGER audit_append_only");
    await h.owner.query("UPDATE audit_events SET actor_key='G-FORGED' WHERE organization_id=$1 AND seq=3", [s.org]);
    expect(await verify()).toMatchObject({ valid: false, brokenAtSeq: "3" });
    await h.owner.query("ALTER TABLE audit_events ENABLE TRIGGER audit_append_only");
  });
  it("stays valid under simultaneous writes", async () => {
    const t = await setupTreasury(h);
    await Promise.all(Array.from({ length: 12 }, (_, i) => propose(h, t, t.signers[i % 3]!, { amount: `${i + 1}` })));
    const refs = (await t.admin.as("get", `/treasuries/${t.treasury}/proposals`).expect(200)).body.proposals.map((p: any) => p.reference);
    expect(new Set(refs).size).toBe(12);
    expect((await t.admin.as("get", `/organizations/${t.org}/audit/verify`).expect(200)).body.valid).toBe(true);
  });
});

describe("database guards", () => {
  it("refuses changes the application should never make", async () => {
    const t = await setupTreasury(h);
    const { proposal, env } = await ready(h, t);
    const q = (sql: string, ...v: unknown[]) => h.app.get(Database).pool.query(sql, v);
    await expect(q("UPDATE proposals SET amount_stroops = 1 WHERE id=$1", proposal.id)).rejects.toThrow("facts cannot change");
    await expect(q("UPDATE proposals SET recipient = 'x' WHERE id=$1", proposal.id)).rejects.toThrow("facts cannot change");
    await expect(q("UPDATE envelopes SET tx_hash = 'x' WHERE id=$1", env.id)).rejects.toThrow("identity cannot change");
    await expect(q("UPDATE envelopes SET state = 'SUCCESSFUL' WHERE id=$1", env.id)).rejects.toThrow("needs a matching ledger record");
    await expect(q("UPDATE envelopes SET state='SUCCESSFUL', ledger=5, ledger_successful=false WHERE id=$1", env.id)).rejects.toThrow("needs a matching ledger record");
    await expect(q("DELETE FROM proposals WHERE id=$1", proposal.id)).rejects.toThrow("permission denied");
    const p = await propose(h, t, t.signers[0], { amount: "9" });
    await expect(q(`INSERT INTO envelopes(id, proposal_id, treasury_id, attempt_no, unsigned_xdr, tx_hash, sequence, max_time) VALUES (gen_random_uuid(), $1, $2, 1, 'x', 'forged', 1, 1)`, p.id, t.treasury)).rejects.toThrow("not approved");
  });
});

describe("worker", () => {
  it("finishes payments by itself, with two workers running", async () => {
    const t = await setupTreasury(h);
    const { proposal, env } = await ready(h, t);
    await t.signers[0]!.as("post", `/envelopes/${env.id}/execute`).expect(200);
    await h.owner.query("UPDATE envelopes SET next_check_at = now()");
    const make = () => new WorkerService(h.app.get(Database), h.execution, h.treasuries, h.sync, h.app.get(AuthService));
    await Promise.all([make().reconcileDue(), make().reconcileDue()]);
    const p = (await t.admin.as("get", `/proposals/${proposal.id}`).expect(200)).body;
    expect(p.displayStatus).toBe("SUCCESSFUL");
    const events = (await t.admin.as("get", `/organizations/${t.org}/audit?proposalId=${proposal.id}`).expect(200)).body.events;
    expect(events.filter((e: any) => e.type === "execution.successful")).toHaveLength(1);
  });
});

describe("configuration", () => {
  const good = { DATABASE_URL: "postgres://x", SEP10_SIGNING_SECRET: Keypair.random().secret(), STELLAR_NETWORK_PASSPHRASE: Networks.TESTNET, HORIZON_URL: "https://h.test", PUBLIC_WEB_ORIGIN: "https://w.test" };
  it("refuses Mainnet", () => expect(() => loadConfig({ ...good, STELLAR_NETWORK_PASSPHRASE: Networks.PUBLIC })).toThrow("Testnet only"));
  it("never prints secret values", () => {
    try { loadConfig({ ...good, SEP10_SIGNING_SECRET: "SUPERSECRETVALUE" }); expect.unreachable(); }
    catch (e) { expect((e as Error).message).not.toContain("SUPERSECRETVALUE"); }
  });
  it("reports health", async () => expect((await h.anon("get", "/health").expect(200)).body).toMatchObject({ ok: true, stellar: { reachable: true } }));
});
