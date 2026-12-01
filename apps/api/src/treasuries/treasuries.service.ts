import { Inject, Injectable } from "@nestjs/common";
import { checkDead, checkTreasuryRules, formatAmount } from "@trezo/core";
import type { AddSigner, CreateTreasury, SetupTransaction } from "@trezo/contracts";
import {
  FEE_PER_OPERATION, HorizonUnavailableError, assembleEnvelope, buildSetupTransaction, extractSignature, isPublicKey, toAsset,
  type AccountState, type StellarGateway,
} from "@trezo/stellar";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { AccessService } from "../access/access.service.js";
import { AuditService } from "../audit/audit.service.js";
import { AppError, isUniqueViolation, notFound } from "../common/errors.js";
import { explorerAccount, explorerTx } from "../common/util.js";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { Database, type Tx } from "../database/database.module.js";
import { sessions, treasuries, treasuryAssets, treasurySetups, treasurySigners, users, type Treasury, type User } from "../database/schema.js";
import { DEAD_RECHECK_MS } from "../execution/execution.service.js";
import { STELLAR } from "../stellar/stellar.module.js";
import { SyncService } from "../workflow/sync.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";

const SETUP_TTL = 3600n;
const BASE_RESERVE = 5_000_000n;
type Setup = typeof treasurySetups.$inferSelect;

@Injectable()
export class TreasuriesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(STELLAR) private readonly stellar: StellarGateway,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SyncService) private readonly sync: SyncService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
  ) {}

  async create(user: User, organizationId: string, input: CreateTreasury) {
    await this.access.requireAdmin(user, organizationId);
    if (!isPublicKey(input.accountId)) throw new AppError("VALIDATION_FAILED", "That is not a valid Stellar address");
    const account = await this.requireAccount(input.accountId);
    const id = uuidv7();
    if (input.mode === "SETUP") this.assertFresh(account);
    else {
      const violations = checkTreasuryRules(account);
      if (violations.length) throw new AppError("TREASURY_RULES", "This account does not meet the treasury rules", violations);
      // Otherwise anyone could claim somebody else's treasury for their own organization.
      if (!account.signers.some((s) => s.key === user.publicKey && s.weight > 0)) throw new AppError("NOT_A_SIGNER", "Only a signer of this account can link it");
    }
    await this.database.transaction(async (tx) => {
      const [row] = await tx.insert(treasuries).values({ id, organizationId, name: input.name, accountId: input.accountId }).returning();
      await this.audit.append(tx, { organizationId, type: "treasury.created", actorKey: user.publicKey, treasuryId: id, data: { accountId: input.accountId, mode: input.mode } });
      if (input.mode === "LINK") await this.activate(tx, row!, account, { linked: true }, user.publicKey);
    });
    return this.get(user, id);
  }

  private async requireAccount(accountId: string): Promise<AccountState> {
    const account = await this.stellar.getAccount(accountId);
    if (!account) throw new AppError("PREFLIGHT_FAILED", "That account does not exist on Testnet yet. Fund it first.");
    return account;
  }

  private assertFresh(account: AccountState): void {
    const only = account.signers.length === 1 ? account.signers[0] : undefined;
    const { low, med, high } = account.thresholds;
    if (only?.key !== account.accountId || only.weight !== 1 || low || med || high) {
      throw new AppError("TREASURY_RULES", "Use a new, dedicated account with no extra signers or thresholds");
    }
  }

  private async activate(tx: Tx, treasury: Treasury, account: AccountState, data: Record<string, unknown>, actorKey: string | null): Promise<void> {
    try {
      // Nested transaction: a duplicate account is reported without losing the outer work.
      await tx.transaction((inner) => inner.update(treasuries).set({ status: "ACTIVE" }).where(eq(treasuries.id, treasury.id)));
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("INVALID_STATE", "This account is already a treasury in Trezo");
      throw error;
    }
    await this.sync.apply(tx, { ...treasury, status: "ACTIVE" }, account);
    await this.audit.append(tx, { organizationId: treasury.organizationId, type: "treasury.configured", actorKey, source: "CHAIN", treasuryId: treasury.id,
      data: { ...data, ledger: account.lastModifiedLedger, thresholds: account.thresholds, signers: account.signers } });
  }

  async get(user: User, id: string) {
    const { treasury: t, access } = await this.access.treasury(user, id);
    const db = this.database.db;
    const signers = await db.select({ publicKey: treasurySigners.publicKey, weight: treasurySigners.liveWeight, plannedWeight: treasurySigners.plannedWeight,
      title: treasurySigners.title, keyVerifiedAt: treasurySigners.keyVerifiedAt, displayName: users.displayName }).from(treasurySigners)
      .leftJoin(users, eq(users.publicKey, treasurySigners.publicKey)).where(eq(treasurySigners.treasuryId, id)).orderBy(treasurySigners.publicKey);
    const assets = await db.select().from(treasuryAssets).where(eq(treasuryAssets.treasuryId, id));
    const [setup] = await db.select().from(treasurySetups).where(eq(treasurySetups.treasuryId, id)).orderBy(desc(treasurySetups.createdAt)).limit(1);
    return { id: t.id, organizationId: t.organizationId, name: t.name, accountId: t.accountId, status: t.status, access,
      thresholds: { low: t.lowThreshold, med: t.medThreshold, high: t.highThreshold }, plannedThreshold: t.plannedThreshold,
      signers: signers.map((s) => ({ ...s, active: s.weight > 0, keyVerifiedAt: s.keyVerifiedAt?.toISOString() ?? null })),
      balances: assets.map((a) => ({ code: a.assetCode, issuer: a.assetIssuer || null, balance: formatAmount(a.balanceStroops), authorized: a.authorized })),
      setup: setup ? { id: setup.id, state: setup.state, txHash: setup.txHash, ledger: setup.ledger, resultCode: setup.resultCode,
        explorerUrl: setup.ledger !== null ? explorerTx(setup.txHash) : null } : null,
      lastSyncedAt: t.lastSyncedAt?.toISOString() ?? null, lastSyncedLedger: t.lastSyncedLedger,
      inspect: { explorer: explorerAccount(t.accountId), horizon: new URL(`/accounts/${t.accountId}`, this.config.HORIZON_URL).toString() } };
  }

  async refresh(user: User, id: string) {
    await this.access.treasury(user, id);
    await this.sync.refresh(id);
    const [setup] = await this.database.db.select({ id: treasurySetups.id }).from(treasurySetups)
      .where(and(eq(treasurySetups.treasuryId, id), inArray(treasurySetups.state, ["BUILT", "SUBMITTED"])));
    if (setup) await this.reconcileSetup(setup.id);
    return this.get(user, id);
  }

  // Setup --------------------------------------------------------------------

  private async editSetup<T>(user: User, id: string, work: (tx: Tx, treasury: Treasury) => Promise<T>): Promise<T> {
    const { treasury } = await this.access.treasury(user, id);
    await this.access.requireAdmin(user, treasury.organizationId);
    return this.database.transaction(async (tx) => {
      const locked = await this.workflow.lockTreasury(tx, id);
      if (locked.status !== "DRAFT" && locked.status !== "CONFIGURING") throw new AppError("INVALID_STATE", "This treasury is already set up");
      const [sent] = await tx.select().from(treasurySetups).where(and(eq(treasurySetups.treasuryId, id), eq(treasurySetups.state, "SUBMITTED")));
      if (sent) throw new AppError("INVALID_STATE", "A setup transaction is waiting for its result");
      return work(tx, locked);
    });
  }

  async addSigner(user: User, id: string, input: AddSigner) {
    if (!isPublicKey(input.publicKey)) throw new AppError("VALIDATION_FAILED", "That is not a valid Stellar public key");
    await this.editSetup(user, id, async (tx, treasury) => {
      if (input.publicKey === treasury.accountId) throw new AppError("VALIDATION_FAILED", "The treasury's own key cannot be a signer");
      const [proven] = await tx.select({ at: sessions.createdAt }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
        .where(eq(users.publicKey, input.publicKey)).orderBy(desc(sessions.createdAt)).limit(1);
      const values = { plannedWeight: input.weight, title: input.title ?? null };
      await tx.insert(treasurySigners).values({ treasuryId: id, publicKey: input.publicKey, ...values, keyVerifiedAt: proven?.at ?? null })
        .onConflictDoUpdate({ target: [treasurySigners.treasuryId, treasurySigners.publicKey], set: values });
      await this.discardBuilt(tx, id);
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "treasury.signer_planned", actorKey: user.publicKey, treasuryId: id, data: { signer: input.publicKey, weight: input.weight, title: input.title ?? null } });
    });
    return this.get(user, id);
  }

  async removeSigner(user: User, id: string, publicKey: string) {
    await this.editSetup(user, id, async (tx, treasury) => {
      const removed = await tx.delete(treasurySigners).where(and(eq(treasurySigners.treasuryId, id), eq(treasurySigners.publicKey, publicKey))).returning();
      if (removed.length === 0) throw notFound();
      await this.discardBuilt(tx, id);
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "treasury.signer_unplanned", actorKey: user.publicKey, treasuryId: id, data: { signer: publicKey } });
    });
    return this.get(user, id);
  }

  private async discardBuilt(tx: Tx, treasuryId: string): Promise<void> {
    await tx.update(treasurySetups).set({ state: "STALE" }).where(and(eq(treasurySetups.treasuryId, treasuryId), eq(treasurySetups.state, "BUILT")));
    await tx.update(treasuries).set({ status: "DRAFT" }).where(eq(treasuries.id, treasuryId));
  }

  async buildSetup(user: User, id: string, input: SetupTransaction) {
    const { treasury: found } = await this.access.treasury(user, id);
    await this.access.requireAdmin(user, found.organizationId);
    const account = await this.requireAccount(found.accountId);
    this.assertFresh(account);
    const network = await this.stellar.getNetwork();
    for (const a of input.assets) {
      try { toAsset(a.code, a.issuer); } catch { throw new AppError("VALIDATION_FAILED", `${a.code} is not a valid asset`); }
      if (a.code === "XLM") throw new AppError("VALIDATION_FAILED", "XLM needs no trustline");
      if (!(await this.stellar.getAccount(a.issuer))) throw new AppError("PREFLIGHT_FAILED", `The issuer of ${a.code} does not exist on Testnet`);
    }

    const built = await this.editSetup(user, id, async (tx, treasury) => {
      const planned = await tx.select().from(treasurySigners).where(and(eq(treasurySigners.treasuryId, id), gt(treasurySigners.plannedWeight, 0)));
      const unverified = planned.filter((s) => !s.keyVerifiedAt).map((s) => s.publicKey);
      if (unverified.length) throw new AppError("INVALID_STATE", "Every signer must log in once before setup, to prove they hold their key", { unverified });
      const signers = planned.map((s) => ({ key: s.publicKey, weight: s.plannedWeight! }));
      const violations = checkTreasuryRules({ accountId: treasury.accountId, thresholds: { low: input.threshold, med: input.threshold, high: input.threshold },
        signers: [{ key: treasury.accountId, type: "ed25519_public_key", weight: 0 }, ...signers.map((s) => ({ ...s, type: "ed25519_public_key" }))] });
      if (violations.length) throw new AppError("TREASURY_RULES", violations[0]!.message, violations);

      const operations = signers.length + input.assets.length + 1;
      const needed = account.minimumBalance + BigInt(signers.length + input.assets.length) * BASE_RESERVE + BigInt(FEE_PER_OPERATION) * BigInt(operations);
      const native = account.balances.find((b) => b.issuer === null)?.balance ?? 0n;
      if (native < needed) throw new AppError("PREFLIGHT_FAILED", `The account needs at least ${formatAmount(needed)} XLM for its reserve and fee`);

      await this.discardBuilt(tx, id);
      const maxTime = network.latestLedgerClosedAt + SETUP_TTL;
      const result = buildSetupTransaction({ accountId: treasury.accountId, accountSequence: account.sequence, maxTime, threshold: input.threshold, signers, assets: input.assets });
      const setupId = uuidv7();
      // Building the same setup again in the same second gives the same hash: reuse that row.
      await tx.insert(treasurySetups).values({ id: setupId, treasuryId: id, unsignedXdr: result.xdr, txHash: result.hash, sequence: account.sequence + 1n, maxTime })
        .onConflictDoUpdate({ target: treasurySetups.txHash, set: { state: "BUILT", signedXdr: null } });
      await tx.update(treasuries).set({ status: "CONFIGURING", plannedThreshold: input.threshold }).where(eq(treasuries.id, id));
      return { ...result, maxTime, operations, requiredBalance: formatAmount(needed) };
    });
    return { unsignedXdr: built.xdr, txHash: built.hash, maxTime: built.maxTime.toString(), operations: built.operations,
      requiredBalance: built.requiredBalance, networkPassphrase: this.config.STELLAR_NETWORK_PASSPHRASE };
  }

  async submitSetup(user: User, id: string, signedXdr: string) {
    const setup = await this.editSetup(user, id, async (tx, treasury) => {
      const [row] = await tx.select().from(treasurySetups).where(and(eq(treasurySetups.treasuryId, id), eq(treasurySetups.state, "BUILT")));
      if (!row) throw new AppError("INVALID_STATE", "Build the setup transaction first");
      const signature = extractSignature(signedXdr, row.txHash, treasury.accountId);
      const full = assembleEnvelope(row.unsignedXdr, [{ key: treasury.accountId, signature }]);
      await tx.update(treasurySetups).set({ state: "SUBMITTED", signedXdr: full }).where(eq(treasurySetups.id, row.id));
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "treasury.setup_submitted", actorKey: user.publicKey, treasuryId: id, data: { hash: row.txHash } });
      return { id: row.id, signedXdr: full };
    });
    await this.sendSetup(setup.signedXdr);
    return this.get(user, id);
  }

  private async sendSetup(signedXdr: string): Promise<void> {
    try { await this.stellar.submit(signedXdr); }
    catch (error) { if (!(error instanceof HorizonUnavailableError)) throw error; }
  }

  async reconcileSetup(setupId: string): Promise<void> {
    const [setup] = await this.database.db.select().from(treasurySetups).where(eq(treasurySetups.id, setupId));
    if (!setup || (setup.state !== "BUILT" && setup.state !== "SUBMITTED")) return;
    const [treasury] = await this.database.db.select().from(treasuries).where(eq(treasuries.id, setup.treasuryId));
    const network = await this.stellar.getNetwork();
    const account = await this.stellar.getAccount(treasury!.accountId);
    const landed = await this.stellar.getTransaction(setup.txHash);

    if (landed) {
      // Wait for an account reading at least as new as the setup itself.
      if (!account || account.lastModifiedLedger < landed.ledger) return;
      const violations = landed.successful ? checkTreasuryRules(account) : [];
      await this.finishSetup(setup, async (tx, locked) => {
        const ok = landed.successful && violations.length === 0;
        await tx.update(treasurySetups).set({ state: ok ? "CONFIRMED" : "FAILED", ledger: landed.ledger, resultCode: landed.result.transaction, signedXdr: null }).where(eq(treasurySetups.id, setup.id));
        if (ok) await this.activate(tx, locked, account, { hash: setup.txHash }, null);
        else await this.setupFailed(tx, locked, setup, landed.result.transaction, violations.map((v) => v.rule));
      });
      return;
    }
    const liveness = checkDead({ envelope: setup, foundOnLedger: false, account, network });
    if (liveness.dead) {
      await this.finishSetup(setup, async (tx, locked) => {
        if (!setup.deadSeenAt || Date.now() - setup.deadSeenAt.getTime() < DEAD_RECHECK_MS) {
          await tx.update(treasurySetups).set({ deadSeenAt: setup.deadSeenAt ?? new Date() }).where(eq(treasurySetups.id, setup.id));
          return;
        }
        await tx.update(treasurySetups).set({ state: "STALE", resultCode: liveness.reason, signedXdr: null }).where(eq(treasurySetups.id, setup.id));
        await this.setupFailed(tx, locked, setup, liveness.reason, []);
      });
    } else if (setup.state === "SUBMITTED" && setup.signedXdr) await this.sendSetup(setup.signedXdr);
  }

  private async finishSetup(setup: Setup, work: (tx: Tx, treasury: Treasury) => Promise<void>): Promise<void> {
    await this.database.transaction(async (tx) => {
      const treasury = await this.workflow.lockTreasury(tx, setup.treasuryId);
      const [current] = await tx.select().from(treasurySetups).where(eq(treasurySetups.id, setup.id));
      if (current?.state === setup.state) await work(tx, treasury);
    });
  }

  private async setupFailed(tx: Tx, treasury: Treasury, setup: Setup, reason: string, violations: string[]): Promise<void> {
    await tx.update(treasuries).set({ status: "DRAFT" }).where(eq(treasuries.id, treasury.id));
    await this.audit.append(tx, { organizationId: treasury.organizationId, type: "treasury.setup_failed", source: "CHAIN", treasuryId: treasury.id, data: { hash: setup.txHash, reason, violations } });
  }

  async pendingSetupIds(): Promise<string[]> {
    const rows = await this.database.db.select({ id: treasurySetups.id }).from(treasurySetups)
      .where(inArray(treasurySetups.state, ["BUILT", "SUBMITTED"]));
    return rows.map((r) => r.id);
  }
}
