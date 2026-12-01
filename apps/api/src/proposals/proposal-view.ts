import { Inject, Injectable } from "@nestjs/common";
import { displayStatus, formatAmount, signedWeight } from "@trezo/core";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { explorerTx } from "../common/util.js";
import { Database } from "../database/database.module.js";
import { decisions, envelopes, proposals, signatures, treasurySigners, users, type Envelope, type Proposal, type Treasury } from "../database/schema.js";
import { WorkflowService } from "../workflow/workflow.service.js";

/** Builds what the API shows. Signature bytes and signed XDR never leave through here. */
@Injectable()
export class ProposalView {
  constructor(@Inject(Database) private readonly database: Database, @Inject(WorkflowService) private readonly workflow: WorkflowService) {}

  /** The envelope that decides what users see: a landed one first, then the newest. */
  private pick(list: Envelope[]): Envelope | null {
    return list.find((e) => e.ledger !== null) ?? list[0] ?? null;
  }

  private status(proposal: Proposal, envelope: Envelope | null) {
    // A voided transaction can still land if signers act outside Trezo. The ledger wins.
    const effective = envelope?.ledgerSuccessful === true ? "SUCCESSFUL" : envelope?.ledgerSuccessful === false ? "FAILED" : envelope?.state ?? null;
    return {
      displayStatus: displayStatus(proposal.status, effective),
      moneyMoved: effective === "SUCCESSFUL" ? "YES" : effective === "SUBMITTED" ? "UNKNOWN" : "NO",
      outsideWorkflow: envelope?.outsideWorkflow ?? false,
    };
  }

  private facts(p: Proposal) {
    return { id: p.id, reference: p.reference, treasuryId: p.treasuryId, recipient: p.recipient, assetCode: p.assetCode, assetIssuer: p.assetIssuer,
      amount: formatAmount(p.amountStroops), purpose: p.purpose, contentHash: p.contentHash, proposalStatus: p.status,
      createdAt: p.createdAt.toISOString(), closedAt: p.closedAt?.toISOString() ?? null, closeReason: p.closeReason };
  }

  private execution(e: Envelope) {
    return { id: e.id, attemptNo: e.attemptNo, state: e.state, stateReason: e.stateReason, txHash: e.txHash,
      explorerUrl: e.ledger !== null ? explorerTx(e.txHash) : null, sequence: e.sequence.toString(), maxTime: e.maxTime.toString(),
      ledger: e.ledger, resultCode: e.resultCode, operationCodes: e.operationCodes ?? [], feeCharged: e.feeCharged === null ? null : formatAmount(e.feeCharged),
      submittedAt: e.submittedAt?.toISOString() ?? null, outsideWorkflow: e.outsideWorkflow };
  }

  async detail(treasury: Treasury, proposal: Proposal, viewerKey: string) {
    const db = this.database.db;
    const [creator] = await db.select({ publicKey: users.publicKey, displayName: users.displayName }).from(users).where(eq(users.id, proposal.createdBy));
    const decisionRows = await db.select().from(decisions).where(eq(decisions.proposalId, proposal.id)).orderBy(asc(decisions.decidedAt));
    const progress = await this.workflow.progress(db, treasury, proposal.id);
    const list = await db.select().from(envelopes).where(eq(envelopes.proposalId, proposal.id)).orderBy(desc(envelopes.attemptNo));
    const envelope = this.pick(list);
    const titles = await db.select({ key: treasurySigners.publicKey, title: treasurySigners.title, weight: treasurySigners.liveWeight })
      .from(treasurySigners).where(eq(treasurySigners.treasuryId, treasury.id));
    const titleOf = new Map(titles.map((t) => [t.key, t.title]));

    let execution = null;
    if (envelope) {
      const rows = await db.select({ key: signatures.signerKey, at: signatures.signedAt, purgedAt: signatures.purgedAt }).from(signatures)
        .where(eq(signatures.envelopeId, envelope.id)).orderBy(asc(signatures.signedAt));
      const config = await this.workflow.config(db, treasury);
      const weight = signedWeight(rows.filter((r) => !r.purgedAt).map((r) => r.key), config);
      execution = { ...this.execution(envelope), signedWeight: weight, threshold: treasury.medThreshold,
        remainingWeight: Math.max(0, treasury.medThreshold - weight),
        signedBy: rows.map((r) => ({ key: r.key, title: titleOf.get(r.key) ?? null, signedAt: r.at.toISOString(), discarded: r.purgedAt !== null })) };
    }
    const weight = titles.find((t) => t.key === viewerKey)?.weight ?? 0;
    const viewer = { isSigner: weight > 0, decision: decisionRows.find((d) => d.signerKey === viewerKey)?.decision ?? null,
      signed: execution?.signedBy.some((s) => s.key === viewerKey && !s.discarded) ?? false };
    return { ...this.facts(proposal), ...this.status(proposal, envelope), creator, viewer,
      approval: { ...progress, thresholdAtCreation: proposal.thresholdAtCreation,
        decisions: decisionRows.map((d) => ({ signerKey: d.signerKey, title: titleOf.get(d.signerKey) ?? null, decision: d.decision, reason: d.reason,
          weightAtDecision: d.weightAtDecision, decidedAt: d.decidedAt.toISOString() })) },
      execution, attempts: list.map((e) => this.execution(e)) };
  }

  async list(treasury: Treasury, rows: Proposal[], viewerKey: string) {
    if (rows.length === 0) return [];
    const config = await this.workflow.config(this.database.db, treasury);
    const isSigner = config.signers.some((s) => s.key === viewerKey);
    const mine = await this.database.db.select({ proposalId: decisions.proposalId, decision: decisions.decision }).from(decisions)
      .where(and(eq(decisions.signerKey, viewerKey), inArray(decisions.proposalId, rows.map((r) => r.id))));
    const all = await this.database.db.select().from(envelopes).where(inArray(envelopes.proposalId, rows.map((r) => r.id))).orderBy(desc(envelopes.attemptNo));
    return Promise.all(rows.map(async (p) => {
      const envelope = this.pick(all.filter((e) => e.proposalId === p.id));
      const progress = await this.workflow.progress(this.database.db, treasury, p.id);
      const keys = envelope ? (await this.workflow.signedKeys(this.database.db, envelope.id)).map((s) => s.key) : [];
      return { ...this.facts(p), ...this.status(p, envelope), approval: progress,
        viewer: { isSigner, decision: mine.find((m) => m.proposalId === p.id)?.decision ?? null, signed: keys.includes(viewerKey) },
        execution: envelope ? { ...this.execution(envelope), signedWeight: signedWeight(keys, config), threshold: config.threshold } : null };
    }));
  }

  /** Transactions that were sent or landed. Nothing merely approved appears here. */
  async transactions(treasuryId: string, limit: number) {
    const rows = await this.database.db.select({ envelope: envelopes, proposal: proposals }).from(envelopes)
      .innerJoin(proposals, eq(proposals.id, envelopes.proposalId)).where(eq(envelopes.treasuryId, treasuryId)).orderBy(desc(envelopes.createdAt)).limit(limit * 3);
    return rows.filter((r) => r.envelope.submittedAt !== null || r.envelope.ledger !== null).slice(0, limit)
      .map((r) => ({ proposal: this.facts(r.proposal), ...this.status(r.proposal, r.envelope), ...this.execution(r.envelope) }));
  }
}
