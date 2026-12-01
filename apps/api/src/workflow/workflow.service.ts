import { Inject, Injectable } from "@nestjs/common";
import {
  LANDED_ENVELOPE_STATES, LIVE_ENVELOPE_STATES, assertEnvelopeTransition, assertProposalTransition,
  evaluateApprovals, signedWeight, type ApprovalProgress, type EnvelopeState, type ProposalStatus, type SignerConfig,
} from "@trezo/core";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { AuditService } from "../audit/audit.service.js";
import { notFound } from "../common/errors.js";
import type { Tx } from "../database/database.module.js";
import { decisions, envelopes, proposals, signatures, treasuries, treasurySigners, type Envelope, type Proposal, type Treasury } from "../database/schema.js";

export interface Locked { treasury: Treasury; proposal: Proposal; envelope: Envelope | null }

/** State changes shared by every service. All callers already hold the row locks. */
@Injectable()
export class WorkflowService {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  // Lock order is always treasury, proposal, envelope, audit head.
  async lockTreasury(tx: Tx, id: string): Promise<Treasury> {
    const [row] = await tx.select().from(treasuries).where(eq(treasuries.id, id)).for("no key update");
    if (!row) throw notFound();
    return row;
  }

  async lockProposal(tx: Tx, treasuryId: string, proposalId: string): Promise<Locked> {
    const treasury = await this.lockTreasury(tx, treasuryId);
    const [proposal] = await tx.select().from(proposals).where(eq(proposals.id, proposalId)).for("no key update");
    if (!proposal) throw notFound();
    return { treasury, proposal, envelope: await this.activeEnvelope(tx, proposalId) };
  }

  async activeEnvelope(tx: Tx, proposalId: string): Promise<Envelope | null> {
    const [row] = await tx.select().from(envelopes).where(and(eq(envelopes.proposalId, proposalId),
      inArray(envelopes.state, [...LIVE_ENVELOPE_STATES, ...LANDED_ENVELOPE_STATES]))).orderBy(desc(envelopes.attemptNo)).for("no key update");
    return row ?? null;
  }

  async lockEnvelope(tx: Tx, treasuryId: string, proposalId: string, envelopeId: string): Promise<{ treasury: Treasury; proposal: Proposal; envelope: Envelope }> {
    const { treasury, proposal } = await this.lockProposal(tx, treasuryId, proposalId);
    const [envelope] = await tx.select().from(envelopes).where(eq(envelopes.id, envelopeId)).for("no key update");
    if (!envelope) throw notFound();
    return { treasury, proposal, envelope };
  }

  async config(tx: Pick<Tx, "select">, treasury: Treasury): Promise<SignerConfig> {
    const signers = await tx.select({ key: treasurySigners.publicKey, weight: treasurySigners.liveWeight }).from(treasurySigners)
      .where(eq(treasurySigners.treasuryId, treasury.id));
    return { threshold: treasury.medThreshold, signers: signers.filter((s) => s.weight > 0 && s.key !== treasury.accountId) };
  }

  async progress(tx: Pick<Tx, "select">, treasury: Treasury, proposalId: string): Promise<ApprovalProgress> {
    const list = await tx.select({ signerKey: decisions.signerKey, decision: decisions.decision }).from(decisions).where(eq(decisions.proposalId, proposalId));
    const config = await this.config(tx, treasury);
    return evaluateApprovals(list, { ...config, threshold: Math.max(1, config.threshold) });
  }

  async signedKeys(tx: Pick<Tx, "select">, envelopeId: string): Promise<{ key: string; signature: string }[]> {
    const rows = await tx.select({ key: signatures.signerKey, signature: signatures.signature }).from(signatures)
      .where(and(eq(signatures.envelopeId, envelopeId), isNotNull(signatures.signature)));
    return rows.map((r) => ({ key: r.key, signature: r.signature! }));
  }

  async setEnvelopeState(tx: Tx, envelope: Envelope, to: EnvelopeState, values: Partial<Envelope> = {}): Promise<Envelope> {
    assertEnvelopeTransition(envelope.state, to);
    const [row] = await tx.update(envelopes).set({ ...values, state: to }).where(eq(envelopes.id, envelope.id)).returning();
    return row!;
  }

  async setProposalStatus(tx: Tx, proposal: Proposal, to: ProposalStatus, reason: string | null = null): Promise<Proposal> {
    assertProposalTransition(proposal.status, to);
    const closed = to === "REJECTED" || to === "CANCELLED";
    const [row] = await tx.update(proposals).set({ status: to, closedAt: closed ? new Date() : null, closeReason: closed ? reason : null })
      .where(eq(proposals.id, proposal.id)).returning();
    return row!;
  }

  /** Stops an unsubmitted envelope and destroys the signature bytes we hold for it. */
  async voidEnvelope(tx: Tx, treasury: Treasury, envelope: Envelope, reason: string, actorKey: string | null): Promise<void> {
    await this.setEnvelopeState(tx, envelope, "VOID", { stateReason: reason, signedXdr: null, nextCheckAt: new Date() });
    await tx.update(signatures).set({ signature: null, purgedAt: new Date() }).where(eq(signatures.envelopeId, envelope.id));
    await this.audit.append(tx, { organizationId: treasury.organizationId, type: "envelope.voided", actorKey, treasuryId: treasury.id,
      proposalId: envelope.proposalId, envelopeId: envelope.id, data: { reason, hash: envelope.txHash } });
  }

  /** Moves an unsubmitted envelope between COLLECTING and READY to match live weights. */
  async refreshEnvelope(tx: Tx, treasury: Treasury, envelope: Envelope): Promise<Envelope> {
    if (envelope.state !== "COLLECTING" && envelope.state !== "READY") return envelope;
    const config = await this.config(tx, treasury);
    const weight = signedWeight((await this.signedKeys(tx, envelope.id)).map((s) => s.key), config);
    const target = config.threshold >= 1 && weight >= config.threshold ? "READY" : "COLLECTING";
    if (target === envelope.state) return envelope;
    const updated = await this.setEnvelopeState(tx, envelope, target);
    if (target === "READY") {
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "envelope.ready", treasuryId: treasury.id,
        proposalId: envelope.proposalId, envelopeId: envelope.id, data: { weight, threshold: config.threshold } });
    }
    return updated;
  }

  /** Re-evaluates a proposal against live weights. Submitted and landed payments are never touched. */
  async reevaluate(tx: Tx, treasury: Treasury, proposal: Proposal, actorKey: string | null = null): Promise<Proposal> {
    if (proposal.status !== "PENDING" && proposal.status !== "APPROVED") return proposal;
    let envelope = await this.activeEnvelope(tx, proposal.id);
    if (envelope && ["SUBMITTED", "SUCCESSFUL", "FAILED"].includes(envelope.state)) return proposal;

    const p = await this.progress(tx, treasury, proposal.id);
    const record = (type: string) => this.audit.append(tx, { organizationId: treasury.organizationId, type, actorKey, treasuryId: treasury.id,
      proposalId: proposal.id, data: { approvedWeight: p.approvedWeight, rejectedWeight: p.rejectedWeight, totalWeight: p.totalWeight, threshold: p.threshold } });

    let current = proposal;
    if (current.status === "APPROVED" && p.status !== "APPROVED") {
      if (envelope) { await this.voidEnvelope(tx, treasury, envelope, "Approval was lost after a signer change", actorKey); envelope = null; }
      current = await this.setProposalStatus(tx, current, "PENDING");
      await record("proposal.reopened");
    }
    if (current.status === "PENDING" && p.status === "APPROVED") {
      current = await this.setProposalStatus(tx, current, "APPROVED");
      await record("proposal.approved");
    } else if (current.status === "PENDING" && p.status === "REJECTED") {
      current = await this.setProposalStatus(tx, current, "REJECTED", "Approval can no longer reach the threshold");
      await record("proposal.rejected");
    }
    if (envelope) await this.refreshEnvelope(tx, treasury, envelope);
    return current;
  }

  async reevaluateOpen(tx: Tx, treasury: Treasury): Promise<void> {
    const open = await tx.select().from(proposals).where(and(eq(proposals.treasuryId, treasury.id), inArray(proposals.status, ["PENDING", "APPROVED"])))
      .orderBy(proposals.id).for("no key update");
    for (const proposal of open) await this.reevaluate(tx, treasury, proposal);
  }
}
