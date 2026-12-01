import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { AuthService } from "../auth/auth.service.js";
import { Database } from "../database/database.module.js";
import { ExecutionService } from "../execution/execution.service.js";
import { TreasuriesService } from "../treasuries/treasuries.service.js";
import { SyncService } from "../workflow/sync.service.js";

/** The envelopes table is the queue, so a job cannot be lost separately from the payment it belongs to. */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger("Worker");
  private readonly timers = new Set<NodeJS.Timeout>();
  private running = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ExecutionService) private readonly execution: ExecutionService,
    @Inject(TreasuriesService) private readonly treasuries: TreasuriesService,
    @Inject(SyncService) private readonly sync: SyncService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  onApplicationBootstrap(): void {
    this.every(2_000, "reconcile", () => this.reconcileDue());
    this.every(5_000, "setups", () => this.reconcileSetups());
    this.every(60_000, "sync", () => this.syncTreasuries());
    this.every(86_400_000, "cleanup", () => this.auth.cleanup());
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    await Promise.allSettled(this.running);
  }

  private every(ms: number, name: string, work: () => Promise<unknown>): void {
    const tick = async (): Promise<void> => {
      try { await work(); } catch (error) { this.logger.error(`${name}: ${(error as Error).message}`); }
      if (!this.stopped) schedule(ms);
    };
    const schedule = (delay: number): void => {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        const run = tick();
        this.running.add(run);
        void run.finally(() => this.running.delete(run));
      }, delay);
      this.timers.add(timer);
    };
    schedule(0);
  }

  /** Claims due envelopes. SKIP LOCKED lets several workers run side by side. */
  async reconcileDue(): Promise<number> {
    const claimed = await this.database.db.execute<{ id: string }>(sql`
      UPDATE envelopes SET next_check_at = now() + interval '30 seconds' WHERE id IN (
        SELECT id FROM envelopes
        WHERE next_check_at <= now()
          AND (state IN ('COLLECTING','READY','SUBMITTED') OR (state = 'VOID' AND dead_confirmed_at IS NULL AND ledger IS NULL))
        ORDER BY next_check_at LIMIT 20 FOR UPDATE SKIP LOCKED)
      RETURNING id`);
    await this.each(claimed.rows.map((r) => r.id), "reconcile", (id) => this.execution.reconcile(id));
    return claimed.rows.length;
  }

  async reconcileSetups(): Promise<void> { await this.each(await this.treasuries.pendingSetupIds(), "setup", (id) => this.treasuries.reconcileSetup(id)); }
  async syncTreasuries(): Promise<void> { await this.each(await this.sync.liveTreasuryIds(), "sync", (id) => this.sync.refresh(id)); }

  // One bad record must not stop the rest.
  private async each(ids: string[], name: string, work: (id: string) => Promise<unknown>): Promise<void> {
    for (const id of ids) {
      try { await work(id); } catch (error) { this.logger.warn(`${name} ${id}: ${(error as Error).message}`); }
    }
  }
}
