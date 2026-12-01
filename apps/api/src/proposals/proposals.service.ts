import { Inject, Injectable } from "@nestjs/common";
import type { CreateProposal, DecisionRequest, ListQuery } from "@trezo/contracts";
import { formatAmount } from "@trezo/core";
import { isPublicKey, proposalHash, toAsset, type StellarGateway } from "@trezo/stellar";
import { and, desc, eq, gt, inArray, lt } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { AccessService } from "../access/access.service.js";
import { AuditService } from "../audit/audit.service.js";
import { AppError } from "../common/errors.js";
import { canonicalJson, sha256 } from "../common/util.js";
import { Database } from "../database/database.module.js";
import { decisions, idempotencyKeys, proposals, signerSnapshots, treasuries, type User } from "../database/schema.js";
import { STELLAR } from "../stellar/stellar.module.js";
import { amountOrThrow, assertNoProblems, checkFunds, checkRecipient } from "../workflow/preflight.js";
import { SyncService } from "../workflow/sync.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import { ProposalView } from "./proposal-view.js";

@Injectable()
export class ProposalsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(STELLAR) private readonly stellar: StellarGateway,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SyncService) private readonly sync: SyncService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(ProposalView) private readonly view: ProposalView,
  ) {}

  async create(user: User, treasuryId: string, input: CreateProposal, key: string) {
    const { access } = await this.access.treasury(user, treasuryId);
    if (!access.signer && access.role !== "ADMIN" && access.role !== "PROPOSER") {
      throw new AppError("FORBIDDEN", "You cannot create proposals here");
    }
    const { treasury, account } = await this.sync.refreshActive(treasuryId);

    if (!isPublicKey(input.recipient)) throw new AppError("VALIDATION_FAILED", "That is not a valid Stellar address", [{ field: "recipient", message: "Invalid address" }]);
    if (input.recipient === treasury.accountId) throw new AppError("VALIDATION_FAILED", "The treasury cannot pay itself", [{ field: "recipient", message: "Must not be the treasury" }]);
    try { toAsset(input.assetCode, input.assetIssuer); }
    catch { throw new AppError("VALIDATION_FAILED", "That asset is not valid", [{ field: "assetCode", message: "Invalid asset" }]); }
    if (input.assetIssuer !== null && input.assetCode === "XLM") throw new AppError("VALIDATION_FAILED", "Only native XLM is supported under that code");
    const facts = { recipient: input.recipient, assetCode: input.assetCode, assetIssuer: input.assetIssuer, amountStroops: amountOrThrow(input.amount) };
    assertNoProblems(checkRecipient(facts, account, await this.stellar.getAccount(input.recipient)));
    const warnings = checkFunds(facts, account);

    const requestHash = sha256(canonicalJson(input));
    const route = `proposals:${treasuryId}`;
    const id = uuidv7();
    const purpose = input.purpose.normalize("NFC");

    const result = await this.database.transaction(async (tx) => {
      // A concurrent request with the same key waits here until the first commits.
      const claimed = await tx.insert(idempotencyKeys).values({ userId: user.id, route, key, requestHash, resourceId: id }).onConflictDoNothing().returning();
      if (claimed.length === 0) {
        const [prior] = await tx.select().from(idempotencyKeys)
          .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.route, route), eq(idempotencyKeys.key, key)));
        if (prior!.requestHash !== requestHash) throw new AppError("IDEMPOTENCY_CONFLICT", "That Idempotency-Key was used for a different request");
        return { id: prior!.resourceId!, created: false };
      }
      const locked = await this.workflow.lockTreasury(tx, treasuryId);
      const similar = await tx.select({ reference: proposals.reference }).from(proposals).where(and(
        eq(proposals.treasuryId, treasuryId), eq(proposals.recipient, facts.recipient), eq(proposals.assetCode, facts.assetCode),
        eq(proposals.amountStroops, facts.amountStroops), inArray(proposals.status, ["PENDING", "APPROVED"]),
        gt(proposals.createdAt, new Date(Date.now() - 7 * 86_400_000))));
      if (similar.length) warnings.push({ code: "SIMILAR_PROPOSAL", message: `Similar to ${similar.map((s) => s.reference).join(", ")}` });

      const number = locked.proposalCounter + 1;
      await tx.update(treasuries).set({ proposalCounter: number }).where(eq(treasuries.id, treasuryId));
      const [snapshot] = await tx.select({ id: signerSnapshots.id }).from(signerSnapshots)
        .where(eq(signerSnapshots.treasuryId, treasuryId)).orderBy(desc(signerSnapshots.id)).limit(1);
      const reference = `TRZ-${String(number).padStart(4, "0")}`;
      const contentHash = proposalHash({ id, treasury: locked.accountId, ...facts, purpose });
      await tx.insert(proposals).values({ id, treasuryId, reference, createdBy: user.id, ...facts, purpose, contentHash,
        thresholdAtCreation: locked.medThreshold, snapshotId: snapshot?.id ?? null });
      await this.audit.append(tx, { organizationId: locked.organizationId, type: "proposal.created", actorKey: user.publicKey, treasuryId, proposalId: id,
        data: { reference, recipient: facts.recipient, assetCode: facts.assetCode, assetIssuer: facts.assetIssuer, amountStroops: facts.amountStroops.toString(), contentHash } });
      return { id, created: true };
    });
    return { ...(await this.get(user, result.id)), warnings: result.created ? warnings : [] };
  }

  async get(user: User, id: string) {
    const { proposal, treasury } = await this.access.proposal(user, id);
    return this.view.detail(treasury, proposal, user.publicKey);
  }

  async list(user: User, treasuryId: string, query: ListQuery) {
    const { treasury } = await this.access.treasury(user, treasuryId);
    const rows = await this.database.db.select().from(proposals).where(and(eq(proposals.treasuryId, treasuryId),
      query.status ? eq(proposals.status, query.status) : undefined, query.before ? lt(proposals.id, query.before) : undefined))
      .orderBy(desc(proposals.id)).limit(query.limit);
    return { proposals: await this.view.list(treasury, rows, user.publicKey), next: rows.length === query.limit ? rows.at(-1)!.id : null };
  }

  async transactions(user: User, treasuryId: string, limit: number) {
    await this.access.treasury(user, treasuryId);
    return { transactions: await this.view.transactions(treasuryId, limit) };
  }

  async decide(user: User, id: string, input: DecisionRequest) {
    const found = await this.access.proposal(user, id);
    await this.sync.refreshActive(found.treasury.id);
    await this.database.transaction(async (tx) => {
      const { treasury, proposal } = await this.workflow.lockProposal(tx, found.treasury.id, id);
      const config = await this.workflow.config(tx, treasury);
      const weight = config.signers.find((s) => s.key === user.publicKey)?.weight ?? 0;
      if (weight < 1) throw new AppError("NOT_A_SIGNER", "Your key is not a current signer of this treasury");
      const [prior] = await tx.select().from(decisions).where(and(eq(decisions.proposalId, id), eq(decisions.signerKey, user.publicKey)));
      if (prior?.decision === input.decision) return;
      if (proposal.status !== "PENDING") throw new AppError("INVALID_STATE", `This proposal is ${proposal.status.toLowerCase()} and no longer takes decisions`);

      const values = { decision: input.decision, reason: input.reason ?? null, weightAtDecision: weight, decidedAt: new Date() };
      await tx.insert(decisions).values({ id: uuidv7(), proposalId: id, signerKey: user.publicKey, ...values })
        .onConflictDoUpdate({ target: [decisions.proposalId, decisions.signerKey], set: values });
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: input.decision === "APPROVE" ? "proposal.approved_by" : "proposal.rejected_by",
        actorKey: user.publicKey, treasuryId: treasury.id, proposalId: id, data: { weight, reason: input.reason ?? null, previous: prior?.decision ?? null } });
      await this.workflow.reevaluate(tx, treasury, proposal, user.publicKey);
    });
    return this.get(user, id);
  }

  async cancel(user: User, id: string, reason: string) {
    const { proposal: found, treasury: t, access } = await this.access.proposal(user, id);
    if (access.role !== "ADMIN" && found.createdBy !== user.id) throw new AppError("FORBIDDEN", "Only the creator or an admin can cancel this proposal");
    await this.database.transaction(async (tx) => {
      const { treasury, proposal, envelope } = await this.workflow.lockProposal(tx, t.id, id);
      if (envelope && ["SUBMITTED", "SUCCESSFUL", "FAILED"].includes(envelope.state)) {
        throw new AppError("INVALID_STATE", "This payment was already submitted to Stellar and cannot be cancelled");
      }
      if (proposal.status !== "PENDING" && proposal.status !== "APPROVED") throw new AppError("INVALID_STATE", `This proposal is already ${proposal.status.toLowerCase()}`);
      if (envelope) await this.workflow.voidEnvelope(tx, treasury, envelope, "Proposal cancelled", user.publicKey);
      await this.workflow.setProposalStatus(tx, proposal, "CANCELLED", reason);
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "proposal.cancelled", actorKey: user.publicKey, treasuryId: treasury.id, proposalId: id, data: { reason } });
    });
    return this.get(user, id);
  }

  async duplicate(user: User, id: string, key: string) {
    const { proposal: p } = await this.access.proposal(user, id);
    return this.create(user, p.treasuryId, { recipient: p.recipient, assetCode: p.assetCode, assetIssuer: p.assetIssuer, amount: formatAmount(p.amountStroops), purpose: p.purpose }, key);
  }
}
