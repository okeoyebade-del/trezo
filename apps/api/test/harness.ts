import "reflect-metadata";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import pg from "pg";
import request from "supertest";
import { ApiModule } from "../dist/app.module.js";
import { configureApp } from "../dist/bootstrap.js";
import { loadConfig } from "../dist/config/config.js";
import { migrate } from "../dist/database/migrate.js";
import { ExecutionService } from "../dist/execution/execution.service.js";
import { STELLAR } from "../dist/stellar/stellar.module.js";
import { TreasuriesService } from "../dist/treasuries/treasuries.service.js";
import { SyncService } from "../dist/workflow/sync.service.js";
import { FakeStellar } from "./fake-stellar.js";

export const ORIGIN = "http://localhost:3000";
const OWNER = process.env.TEST_OWNER_URL ?? "postgres://trezo_owner:local_only@127.0.0.1:5440";
const APP = process.env.TEST_APP_URL ?? "postgres://trezo_app:local_only@127.0.0.1:5440";

export interface Person { key: Keypair; pk: string; cookie: string; as: (method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object, headers?: Record<string, string>) => request.Test }

export async function startHarness(gateway: any = new FakeStellar()) {
  const name = `trezo_test_${process.pid}_${Date.now()}`;
  const admin = new pg.Client({ connectionString: `${OWNER}/postgres` });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await migrate(`${OWNER}/${name}`);
  const owner = new pg.Pool({ connectionString: `${OWNER}/${name}` });
  const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: `${APP}/${name}`, SEP10_SIGNING_SECRET: Keypair.random().secret(),
    STELLAR_NETWORK_PASSPHRASE: Networks.TESTNET, HORIZON_URL: "https://horizon-testnet.stellar.org", PUBLIC_WEB_ORIGIN: ORIGIN });
  const module = await Test.createTestingModule({ imports: [ApiModule.with(config)] }).overrideProvider(STELLAR).useValue(gateway).compile();
  const app = module.createNestApplication<NestExpressApplication>({ logger: process.env.DEBUG_TESTS ? undefined : false });
  configureApp(app, config);
  await app.listen(0, "127.0.0.1");
  const base = await app.getUrl();

  const call = (cookie: string): Person["as"] => (method, path, body, headers = {}) => {
    const r = request(base)[method](`/api/v1${path}`).set("origin", ORIGIN).set(headers);
    if (cookie) r.set("cookie", cookie);
    return body ? r.send(body) : r;
  };
  const sign = (xdr: string, ...keys: Keypair[]): string => { const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); t.sign(...keys); return t.toXDR(); };

  async function login(key: Keypair = Keypair.random()): Promise<Person> {
    const anon = call("");
    const c = await anon("post", "/auth/challenge", { publicKey: key.publicKey() }).expect(200);
    const v = await anon("post", "/auth/verify", { signedXdr: sign(c.body.xdr, key) }).expect(200);
    const cookie = (v.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
    return { key, pk: key.publicKey(), cookie, as: call(cookie) };
  }

  let counter = 0;
  const idem = () => ({ "idempotency-key": `test-key-${Date.now()}-${counter++}` });

  return {
    base, gateway, owner, app, config, call, sign, login, idem, anon: call(""),
    execution: app.get(ExecutionService), treasuries: app.get(TreasuriesService), sync: app.get(SyncService),
    async stop() {
      await app.close(); await owner.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.end();
    },
  };
}
export type Harness = Awaited<ReturnType<typeof startHarness>>;

/** Runs the real setup flow: every signer logs in, then one master signature configures 2-of-3. */
export async function setupTreasury(h: Harness & { gateway: FakeStellar }, opts: { weights?: number[]; threshold?: number; asset?: boolean } = {}) {
  const weights = opts.weights ?? [1, 1, 1];
  const master = Keypair.random(), recipient = Keypair.random(), issuer = Keypair.random();
  for (const k of [master, recipient, issuer]) h.gateway.fund(k.publicKey());
  const admin = await h.login();
  const signers = await Promise.all(weights.map(() => h.login()));
  const org = (await admin.as("post", "/organizations", { name: "Acme" }).expect(201)).body.id as string;
  const t = (await admin.as("post", `/organizations/${org}/treasuries`, { mode: "SETUP", name: "Main", accountId: master.publicKey() }).expect(201)).body.id as string;
  for (const [i, s] of signers.entries()) await admin.as("post", `/treasuries/${t}/signers`, { publicKey: s.pk, weight: weights[i], title: `Signer ${i}` }).expect(201);
  const built = (await admin.as("post", `/treasuries/${t}/setup-transaction`, { threshold: opts.threshold ?? 2,
    assets: opts.asset ? [{ code: "TEST", issuer: issuer.publicKey() }] : [] }).expect(201)).body;
  await admin.as("post", `/treasuries/${t}/setup-transaction/submit`, { signedXdr: h.sign(built.unsignedXdr, master) }).expect(202);
  const ready = (await admin.as("post", `/treasuries/${t}/sync`).expect(200)).body;
  return { admin, signers, org, treasury: t, account: master.publicKey(), master, recipient: recipient.publicKey(), issuer: issuer.publicKey(), ready };
}
export type Setup = Awaited<ReturnType<typeof setupTreasury>>;

export async function propose(h: Harness, s: Setup, by: Person = s.signers[0]!, over: object = {}) {
  const r = await by.as("post", `/treasuries/${s.treasury}/proposals`, { recipient: s.recipient, assetCode: "XLM", assetIssuer: null, amount: "25.5", purpose: "Rent", ...over }, h.idem());
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body;
}
export const approve = async (p: Person, id: string) => (await p.as("put", `/proposals/${id}/decision`, { decision: "APPROVE" }).expect(200)).body;
export const reject = async (p: Person, id: string) => (await p.as("put", `/proposals/${id}/decision`, { decision: "REJECT", reason: "No" }).expect(200)).body;

export async function approved(h: Harness, s: Setup, over: object = {}) {
  const p = await propose(h, s, s.signers[0], over);
  await approve(s.signers[0]!, p.id);
  return approve(s.signers[1]!, p.id);
}
export async function envelopeFor(p: Person, id: string) { return (await p.as("post", `/proposals/${id}/envelope`).expect(200)).body; }
export async function signBy(h: Harness, p: Person, env: { id: string; unsignedXdr: string }) {
  return (await p.as("post", `/envelopes/${env.id}/signatures`, { signedXdr: h.sign(env.unsignedXdr, p.key) }).expect(200)).body;
}
/** A fully signed payment, ready to execute. */
export async function ready(h: Harness, s: Setup, over: object = {}) {
  const p = await approved(h, s, over);
  const env = await envelopeFor(s.signers[0]!, p.id);
  await signBy(h, s.signers[0]!, env);
  await signBy(h, s.signers[1]!, env);
  return { proposal: p, env };
}
/** Lets the 15-second double check pass without waiting. */
export const skipDeadWait = (h: Harness, id: string) => h.owner.query("UPDATE envelopes SET dead_seen_at = now() - interval '20 seconds' WHERE id = $1 AND dead_seen_at IS NOT NULL", [id]);
export async function killDead(h: Harness, id: string) { await h.execution.reconcile(id); await skipDeadWait(h, id); await h.execution.reconcile(id); }
