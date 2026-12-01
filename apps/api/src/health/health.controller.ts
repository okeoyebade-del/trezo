import { Controller, Get, Inject, Res } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { StellarGateway } from "@trezo/stellar";
import { sql } from "drizzle-orm";
import type { Response } from "express";
import { Database } from "../database/database.module.js";
import { STELLAR } from "../stellar/stellar.module.js";

@Controller("health")
@SkipThrottle()
export class HealthController {
  constructor(@Inject(Database) private readonly database: Database, @Inject(STELLAR) private readonly stellar: StellarGateway) {}

  @Get()
  async check(@Res({ passthrough: true }) response: Response) {
    const database = await this.database.db.execute(sql`SELECT 1`).then(() => true, () => false);
    const network = await this.stellar.getNetwork().catch(() => null);
    const lagSeconds = network ? Math.max(0, Math.floor(Date.now() / 1000) - Number(network.latestLedgerClosedAt)) : null;
    if (!database) response.status(503);
    return { ok: database, database, stellar: { reachable: network !== null, latestLedger: network?.latestLedger ?? null, lagSeconds } };
  }
}
