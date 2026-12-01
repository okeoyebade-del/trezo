import { Inject, Injectable } from "@nestjs/common";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { AppError, notFound } from "../common/errors.js";
import { Database } from "../database/database.module.js";
import {
  envelopes, memberships, proposals, treasuries, treasurySigners,
  type Envelope, type Proposal, type Treasury, type User,
} from "../database/schema.js";

export type Role = "ADMIN" | "PROPOSER" | "VIEWER";
export interface Access { role: Role | null; signer: boolean }

/** Records outside the caller's organizations look exactly like records that do not exist. */
@Injectable()
export class AccessService {
  constructor(@Inject(Database) private readonly database: Database) {}

  async accessTo(user: User, organizationId: string): Promise<Access> {
    const [member] = await this.database.db.select({ role: memberships.role }).from(memberships).where(and(
      eq(memberships.organizationId, organizationId), eq(memberships.userId, user.id), isNull(memberships.removedAt)));
    const [signer] = await this.database.db.select({ key: treasurySigners.publicKey }).from(treasurySigners)
      .innerJoin(treasuries, eq(treasuries.id, treasurySigners.treasuryId))
      .where(and(eq(treasuries.organizationId, organizationId), eq(treasurySigners.publicKey, user.publicKey),
        gt(treasurySigners.liveWeight, 0), inArray(treasuries.status, ["ACTIVE", "UNSAFE_CONFIG", "MISSING_ON_NETWORK"]))).limit(1);
    return { role: member?.role ?? null, signer: Boolean(signer) };
  }

  async requireView(user: User, organizationId: string): Promise<Access> {
    const access = await this.accessTo(user, organizationId);
    if (!access.role && !access.signer) throw notFound();
    return access;
  }

  async requireAdmin(user: User, organizationId: string): Promise<void> {
    const access = await this.requireView(user, organizationId);
    if (access.role !== "ADMIN") throw new AppError("FORBIDDEN", "Only an admin can do this");
  }

  async treasury(user: User, id: string): Promise<{ treasury: Treasury; access: Access }> {
    const [treasury] = await this.database.db.select().from(treasuries).where(eq(treasuries.id, id));
    if (!treasury) throw notFound();
    return { treasury, access: await this.requireView(user, treasury.organizationId) };
  }

  async proposal(user: User, id: string): Promise<{ proposal: Proposal; treasury: Treasury; access: Access }> {
    const [proposal] = await this.database.db.select().from(proposals).where(eq(proposals.id, id));
    if (!proposal) throw notFound();
    return { proposal, ...(await this.treasury(user, proposal.treasuryId)) };
  }

  async envelope(user: User, id: string): Promise<{ envelope: Envelope; proposal: Proposal; treasury: Treasury; access: Access }> {
    const [envelope] = await this.database.db.select().from(envelopes).where(eq(envelopes.id, id));
    if (!envelope) throw notFound();
    return { envelope, ...(await this.proposal(user, envelope.proposalId)) };
  }

  /** Signer rights are per treasury and come only from the weight read from Stellar. */
  async requireSigner(user: User, treasuryId: string): Promise<number> {
    const [row] = await this.database.db.select({ weight: treasurySigners.liveWeight }).from(treasurySigners)
      .where(and(eq(treasurySigners.treasuryId, treasuryId), eq(treasurySigners.publicKey, user.publicKey)));
    if (!row || row.weight < 1) throw new AppError("NOT_A_SIGNER", "Your key is not a current signer of this treasury");
    return row.weight;
  }
}
