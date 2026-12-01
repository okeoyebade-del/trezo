import { Inject, Injectable } from "@nestjs/common";
import type { AuditQuery } from "@trezo/contracts";
import { and, asc, desc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { canonicalJson, sha256 } from "../common/util.js";
import { Database, type Tx } from "../database/database.module.js";
import { auditEvents, auditHeads } from "../database/schema.js";

export interface AuditEntry {
  organizationId: string;
  type: string;
  actorKey?: string | null;
  source?: "APP" | "CHAIN";
  treasuryId?: string | null;
  proposalId?: string | null;
  envelopeId?: string | null;
  data?: Record<string, unknown>;
}

const GENESIS = "0".repeat(64);
type Row = typeof auditEvents.$inferSelect;

function eventHash(e: Omit<Row, "hash">): string {
  return sha256(canonicalJson([e.prevHash, e.id, e.organizationId, e.seq.toString(), e.type, e.actorKey, e.source,
    e.treasuryId, e.proposalId, e.envelopeId, e.data, e.createdAt.toISOString()]));
}

@Injectable()
export class AuditService {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Appends inside the caller's transaction. The head row is always the last lock taken. */
  async append(tx: Tx, entry: AuditEntry): Promise<void> {
    const { organizationId } = entry;
    await tx.insert(auditHeads).values({ organizationId, seq: 0n, hash: GENESIS }).onConflictDoNothing();
    const [head] = await tx.select().from(auditHeads).where(eq(auditHeads.organizationId, organizationId)).for("update");
    const event = {
      id: uuidv7(), organizationId, seq: head!.seq + 1n, type: entry.type, actorKey: entry.actorKey ?? null,
      source: entry.source ?? "APP", treasuryId: entry.treasuryId ?? null, proposalId: entry.proposalId ?? null,
      envelopeId: entry.envelopeId ?? null, data: entry.data ?? {}, createdAt: new Date(), prevHash: head!.hash,
    };
    const hash = eventHash(event);
    await tx.insert(auditEvents).values({ ...event, hash });
    await tx.update(auditHeads).set({ seq: event.seq, hash }).where(eq(auditHeads.organizationId, organizationId));
  }

  async list(organizationId: string, q: AuditQuery): Promise<Row[]> {
    return this.database.db.select().from(auditEvents).where(and(
      eq(auditEvents.organizationId, organizationId),
      q.beforeSeq !== undefined ? lt(auditEvents.seq, q.beforeSeq) : undefined,
      q.type ? eq(auditEvents.type, q.type) : undefined,
      q.actor ? eq(auditEvents.actorKey, q.actor) : undefined,
      q.proposalId ? eq(auditEvents.proposalId, q.proposalId) : undefined,
      q.from ? gte(auditEvents.createdAt, new Date(q.from)) : undefined,
      q.to ? lte(auditEvents.createdAt, new Date(q.to)) : undefined,
    )).orderBy(desc(auditEvents.seq)).limit(q.limit);
  }

  /** Recomputes the whole chain. Returns the first sequence that does not match, or null. */
  async verify(organizationId: string): Promise<{ valid: boolean; brokenAtSeq: string | null; events: number }> {
    let prev = GENESIS, expected = 1n, events = 0;
    for (;;) {
      const rows = await this.database.db.select().from(auditEvents)
        .where(and(eq(auditEvents.organizationId, organizationId), sql`${auditEvents.seq} >= ${expected}`))
        .orderBy(asc(auditEvents.seq)).limit(500);
      for (const row of rows) {
        if (row.seq !== expected || row.prevHash !== prev || eventHash(row) !== row.hash) {
          return { valid: false, brokenAtSeq: expected.toString(), events };
        }
        prev = row.hash; expected++; events++;
      }
      if (rows.length < 500) break;
    }
    const [head] = await this.database.db.select().from(auditHeads).where(eq(auditHeads.organizationId, organizationId));
    const tailOk = head ? head.hash === prev && head.seq === expected - 1n : events === 0;
    return { valid: tailOk, brokenAtSeq: tailOk ? null : expected.toString(), events };
  }
}
