import { Inject, Injectable } from "@nestjs/common";
import type { AddMember, UpdateMember } from "@trezo/contracts";
import { isPublicKey } from "@trezo/stellar";
import { and, eq, isNull } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { AccessService } from "../access/access.service.js";
import { AuditService } from "../audit/audit.service.js";
import { AppError, isUniqueViolation, notFound } from "../common/errors.js";
import { Database, type Tx } from "../database/database.module.js";
import { memberships, organizations, treasuries, users, type User } from "../database/schema.js";

@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async create(user: User, name: string) {
    const id = uuidv7();
    await this.database.transaction(async (tx) => {
      await tx.insert(organizations).values({ id, name });
      await tx.insert(memberships).values({ id: uuidv7(), organizationId: id, userId: user.id, role: "ADMIN" });
      await this.audit.append(tx, { organizationId: id, type: "member.added", actorKey: user.publicKey, data: { member: user.publicKey, role: "ADMIN" } });
    });
    return { id, name };
  }

  async get(user: User, id: string) {
    const access = await this.access.requireView(user, id);
    const [org] = await this.database.db.select().from(organizations).where(eq(organizations.id, id));
    const list = await this.database.db.select({ id: treasuries.id, name: treasuries.name, accountId: treasuries.accountId, status: treasuries.status })
      .from(treasuries).where(eq(treasuries.organizationId, id));
    return { id: org!.id, name: org!.name, access, treasuries: list };
  }

  async members(user: User, organizationId: string) {
    await this.access.requireView(user, organizationId);
    return this.database.db.select({ id: memberships.id, publicKey: users.publicKey, displayName: users.displayName, role: memberships.role, title: memberships.title })
      .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.organizationId, organizationId), isNull(memberships.removedAt)));
  }

  async addMember(user: User, organizationId: string, input: AddMember) {
    await this.access.requireAdmin(user, organizationId);
    if (!isPublicKey(input.publicKey)) throw new AppError("VALIDATION_FAILED", "That is not a valid Stellar public key");
    const id = uuidv7();
    try {
      await this.database.transaction(async (tx) => {
        await tx.insert(users).values({ id: uuidv7(), publicKey: input.publicKey, displayName: input.displayName ?? null }).onConflictDoNothing();
        const [target] = await tx.select().from(users).where(eq(users.publicKey, input.publicKey));
        await tx.insert(memberships).values({ id, organizationId, userId: target!.id, role: input.role, title: input.title ?? null });
        await this.audit.append(tx, { organizationId, type: "member.added", actorKey: user.publicKey, data: { member: input.publicKey, role: input.role, title: input.title ?? null } });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("INVALID_STATE", "That person is already a member");
      throw error;
    }
    return { id };
  }

  async updateMember(user: User, organizationId: string, memberId: string, input: UpdateMember): Promise<void> {
    await this.change(user, organizationId, memberId, async (tx, current) => {
      const role = input.role ?? current.role;
      if (current.role === "ADMIN" && role !== "ADMIN") await this.requireAnotherAdmin(tx, organizationId);
      const title = input.title === undefined ? current.title : input.title;
      await tx.update(memberships).set({ role, title }).where(eq(memberships.id, memberId));
      await this.audit.append(tx, { organizationId, type: "member.changed", actorKey: user.publicKey, data: { member: current.publicKey, role, title } });
    });
  }

  async removeMember(user: User, organizationId: string, memberId: string): Promise<void> {
    await this.change(user, organizationId, memberId, async (tx, current) => {
      if (current.role === "ADMIN") await this.requireAnotherAdmin(tx, organizationId);
      await tx.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.id, memberId));
      await this.audit.append(tx, { organizationId, type: "member.removed", actorKey: user.publicKey, data: { member: current.publicKey } });
    });
  }

  private async change(user: User, organizationId: string, memberId: string,
    work: (tx: Tx, current: { role: "ADMIN" | "PROPOSER" | "VIEWER"; title: string | null; publicKey: string }) => Promise<void>): Promise<void> {
    await this.access.requireAdmin(user, organizationId);
    await this.database.transaction(async (tx) => {
      // Serializes member changes, so two admins cannot remove each other at once.
      await tx.select().from(organizations).where(eq(organizations.id, organizationId)).for("no key update");
      const [current] = await tx.select({ role: memberships.role, title: memberships.title, publicKey: users.publicKey })
        .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.id, memberId), eq(memberships.organizationId, organizationId), isNull(memberships.removedAt)));
      if (!current) throw notFound();
      await work(tx, current);
    });
  }

  private async requireAnotherAdmin(tx: Tx, organizationId: string): Promise<void> {
    const admins = await tx.select({ id: memberships.id }).from(memberships)
      .where(and(eq(memberships.organizationId, organizationId), eq(memberships.role, "ADMIN"), isNull(memberships.removedAt)));
    if (admins.length < 2) throw new AppError("LAST_ADMIN", "An organization needs at least one admin");
  }
}
