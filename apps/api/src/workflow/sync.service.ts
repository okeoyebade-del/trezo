import { Inject, Injectable } from "@nestjs/common";
import { checkTreasuryRules } from "@trezo/core";
import type { AccountState, StellarGateway } from "@trezo/stellar";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { AuditService } from "../audit/audit.service.js";
import { AppError, notFound } from "../common/errors.js";
import { canonicalJson, sha256 } from "../common/util.js";
import { Database, type Tx } from "../database/database.module.js";
import { signerSnapshots, treasuries, treasuryAssets, treasurySigners, type Treasury } from "../database/schema.js";
import { STELLAR } from "../stellar/stellar.module.js";
import { WorkflowService } from "./workflow.service.js";

const LIVE_STATUSES = ["ACTIVE", "UNSAFE_CONFIG", "MISSING_ON_NETWORK"] as const;
const isLive = (t: Treasury): boolean => (LIVE_STATUSES as readonly string[]).includes(t.status);

/** Copies signers, thresholds and balances from Stellar. Stellar always wins. */
@Injectable()
export class SyncService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(STELLAR) private readonly stellar: StellarGateway,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Network read first, then locks. Returns null for the account if it is not on the network. */
  async refresh(treasuryId: string): Promise<{ treasury: Treasury; account: AccountState | null }> {
    const [current] = await this.database.db.select().from(treasuries).where(eq(treasuries.id, treasuryId));
    if (!current) throw notFound();
    const account = await this.stellar.getAccount(current.accountId);
    const treasury = await this.database.transaction(async (tx) => {
      const locked = await this.workflow.lockTreasury(tx, treasuryId);
      return isLive(locked) ? this.apply(tx, locked, account) : locked;
    });
    return { treasury, account };
  }

  /** Refreshes and insists the treasury is safe to act on. */
  async refreshActive(treasuryId: string): Promise<{ treasury: Treasury; account: AccountState }> {
    const { treasury, account } = await this.refresh(treasuryId);
    if (!account || treasury.status !== "ACTIVE") {
      throw new AppError("TREASURY_NOT_ACTIVE", "This treasury is not active", { status: treasury.status });
    }
    return { treasury, account };
  }

  async apply(tx: Tx, treasury: Treasury, account: AccountState | null): Promise<Treasury> {
    if (!account) {
      if (treasury.status === "MISSING_ON_NETWORK") return treasury;
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "treasury.missing", source: "CHAIN", treasuryId: treasury.id });
      return this.update(tx, treasury.id, { status: "MISSING_ON_NETWORK" });
    }
    // Horizon runs several instances. Never let an older answer replace a newer one.
    if (account.lastModifiedLedger < treasury.lastSyncedLedger) return treasury;

    const violations = checkTreasuryRules(account);
    const status = violations.length === 0 ? "ACTIVE" : "UNSAFE_CONFIG";
    const signers = account.signers.map(({ key, type, weight }) => ({ key, type, weight })).sort((a, b) => (a.key < b.key ? -1 : 1));
    const configHash = sha256(canonicalJson({ thresholds: account.thresholds, signers }));
    const changed = configHash !== treasury.configHash;

    const updated = await this.update(tx, treasury.id, {
      status, configHash, lowThreshold: account.thresholds.low, medThreshold: account.thresholds.med, highThreshold: account.thresholds.high,
      sequence: account.sequence, lastSyncedLedger: account.lastModifiedLedger, lastSyncedAt: new Date(),
    });

    const live = signers.filter((s) => s.key !== account.accountId);
    for (const s of live) {
      await tx.insert(treasurySigners).values({ treasuryId: treasury.id, publicKey: s.key, liveWeight: s.weight })
        .onConflictDoUpdate({ target: [treasurySigners.treasuryId, treasurySigners.publicKey], set: { liveWeight: s.weight } });
    }
    const keys = live.map((s) => s.key);
    await tx.update(treasurySigners).set({ liveWeight: 0 })
      .where(and(eq(treasurySigners.treasuryId, treasury.id), keys.length ? notInArray(treasurySigners.publicKey, keys) : undefined));

    await tx.delete(treasuryAssets).where(eq(treasuryAssets.treasuryId, treasury.id));
    if (account.balances.length) {
      await tx.insert(treasuryAssets).values(account.balances.map((b) => ({ treasuryId: treasury.id, assetCode: b.code,
        assetIssuer: b.issuer ?? "", balanceStroops: b.balance, authorized: b.authorized })));
    }

    if (changed) {
      await tx.insert(signerSnapshots).values({ id: uuidv7(), treasuryId: treasury.id, ledger: account.lastModifiedLedger,
        thresholds: account.thresholds, signers, configHash });
      if (treasury.configHash !== null) {
        await this.audit.append(tx, { organizationId: treasury.organizationId, type: "treasury.drift_detected", source: "CHAIN", treasuryId: treasury.id,
          data: { ledger: account.lastModifiedLedger, thresholds: account.thresholds, signers, violations: violations.map((v) => v.rule) } });
      }
      await this.workflow.reevaluateOpen(tx, updated);
    }
    return updated;
  }

  private async update(tx: Tx, id: string, values: Partial<Treasury>): Promise<Treasury> {
    const [row] = await tx.update(treasuries).set(values).where(eq(treasuries.id, id)).returning();
    return row!;
  }

  async liveTreasuryIds(): Promise<string[]> {
    const rows = await this.database.db.select({ id: treasuries.id }).from(treasuries)
      .where(inArray(treasuries.status, [...LIVE_STATUSES])).orderBy(sql`${treasuries.lastSyncedAt} NULLS FIRST`);
    return rows.map((r) => r.id);
  }
}
