import { Inject, Injectable } from "@nestjs/common";
import { buildChallenge, isPublicKey, verifyChallenge } from "@trezo/stellar";
import { and, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { uuidv7 } from "uuidv7";
import { AuditService } from "../audit/audit.service.js";
import { AppError } from "../common/errors.js";
import { sha256 } from "../common/util.js";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { Database } from "../database/database.module.js";
import { authChallenges, memberships, organizations, sessions, treasuries, treasurySigners, users, type User } from "../database/schema.js";

export const SESSION_HOURS = 12;

@Injectable()
export class AuthService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private get webAuth() {
    return { signingSecret: this.config.SEP10_SIGNING_SECRET, domain: new URL(this.config.PUBLIC_WEB_ORIGIN).host };
  }

  async challenge(publicKey: string): Promise<{ xdr: string; networkPassphrase: string; expiresAt: string }> {
    if (!isPublicKey(publicKey)) throw new AppError("VALIDATION_FAILED", "That is not a valid Stellar public key");
    const c = buildChallenge(this.webAuth, publicKey);
    await this.database.db.insert(authChallenges).values({ id: uuidv7(), publicKey, challengeHash: c.hash, expiresAt: c.expiresAt });
    return { xdr: c.xdr, networkPassphrase: this.config.STELLAR_NETWORK_PASSPHRASE, expiresAt: c.expiresAt.toISOString() };
  }

  async verify(signedXdr: string): Promise<{ token: string; expiresAt: Date; user: User }> {
    let verified: { publicKey: string; hash: string };
    try { verified = verifyChallenge(this.webAuth, signedXdr); }
    catch { throw new AppError("UNAUTHENTICATED", "The login signature could not be verified"); }

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_HOURS * 3_600_000);
    const user = await this.database.transaction(async (tx) => {
      // The conditional update makes each challenge usable exactly once.
      const consumed = await tx.update(authChallenges).set({ consumedAt: new Date() }).where(and(
        eq(authChallenges.challengeHash, verified.hash), eq(authChallenges.publicKey, verified.publicKey),
        isNull(authChallenges.consumedAt), gt(authChallenges.expiresAt, new Date()))).returning();
      if (consumed.length !== 1) throw new AppError("UNAUTHENTICATED", "This login request expired or was already used");

      await tx.insert(users).values({ id: uuidv7(), publicKey: verified.publicKey }).onConflictDoNothing();
      const [found] = await tx.select().from(users).where(eq(users.publicKey, verified.publicKey));
      await tx.insert(sessions).values({ id: uuidv7(), userId: found!.id, tokenHash: sha256(token), expiresAt });

      const proven = await tx.update(treasurySigners).set({ keyVerifiedAt: new Date() })
        .where(and(eq(treasurySigners.publicKey, verified.publicKey), isNull(treasurySigners.keyVerifiedAt))).returning();
      for (const row of proven) {
        const [t] = await tx.select().from(treasuries).where(eq(treasuries.id, row.treasuryId));
        await this.audit.append(tx, { organizationId: t!.organizationId, type: "signer.key_verified", actorKey: verified.publicKey, treasuryId: t!.id });
      }
      return found!;
    });
    return { token, expiresAt, user };
  }

  async authenticate(token: string | undefined): Promise<User> {
    if (token) {
      const [row] = await this.database.db.select({ user: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.tokenHash, sha256(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())));
      if (row) return row.user;
    }
    throw new AppError("UNAUTHENTICATED", "Log in to continue");
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) await this.database.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, sha256(token)));
  }

  async me(user: User) {
    const member = await this.database.db.select({ organizationId: organizations.id, name: organizations.name, role: memberships.role, title: memberships.title })
      .from(memberships).innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(and(eq(memberships.userId, user.id), isNull(memberships.removedAt)));
    const signer = await this.database.db.select({ treasuryId: treasuries.id, treasuryName: treasuries.name, organizationId: organizations.id,
      organizationName: organizations.name, weight: treasurySigners.liveWeight, title: treasurySigners.title, status: treasuries.status })
      .from(treasurySigners).innerJoin(treasuries, eq(treasuries.id, treasurySigners.treasuryId))
      .innerJoin(organizations, eq(organizations.id, treasuries.organizationId))
      .where(and(eq(treasurySigners.publicKey, user.publicKey), gt(treasurySigners.liveWeight, 0)));
    const invited = await this.database.db.select({ treasuryId: treasuries.id, treasuryName: treasuries.name, organizationId: organizations.id, organizationName: organizations.name })
      .from(treasurySigners).innerJoin(treasuries, eq(treasuries.id, treasurySigners.treasuryId))
      .innerJoin(organizations, eq(organizations.id, treasuries.organizationId))
      .where(and(eq(treasurySigners.publicKey, user.publicKey), gt(treasurySigners.plannedWeight, 0), inArray(treasuries.status, ["DRAFT", "CONFIGURING"])));
    return { id: user.id, publicKey: user.publicKey, displayName: user.displayName, memberships: member, signerOf: signer, invitedTo: invited };
  }

  async rename(user: User, displayName: string) {
    const [updated] = await this.database.db.update(users).set({ displayName }).where(eq(users.id, user.id)).returning();
    return this.me(updated!);
  }

  async cleanup(): Promise<void> {
    const now = new Date();
    await this.database.db.delete(authChallenges).where(lt(authChallenges.expiresAt, now));
    await this.database.db.delete(sessions).where(or(lt(sessions.expiresAt, now), lt(sessions.revokedAt, now)));
  }
}
