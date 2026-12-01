import { Inject, Injectable, Logger } from "@nestjs/common";
import { checkDead, selectSigners } from "@trezo/core";
import { HorizonUnavailableError, assembleEnvelope, verifySignature, type LedgerTransaction, type StellarGateway, type SubmitResponse } from "@trezo/stellar";
import { eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { AccessService } from "../access/access.service.js";
import { AuditService } from "../audit/audit.service.js";
import { AppError, type ErrorCode } from "../common/errors.js";
import { Database, type Tx } from "../database/database.module.js";
import { envelopes, proposals, signatures, submissionAttempts, treasuries, type Envelope, type User } from "../database/schema.js";
import { EnvelopesService } from "../envelopes/envelopes.service.js";
import { STELLAR } from "../stellar/stellar.module.js";
import { assertNoProblems, checkFunds, checkRecipient } from "../workflow/preflight.js";
import { SyncService } from "../workflow/sync.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";

const RESEND_AFTER_MS = 10_000;
export const DEAD_RECHECK_MS = 15_000;
const soon = (ms: number) => new Date(Date.now() + ms);

type Prepared =
  | { kind: "send"; attemptId: string; signedXdr: string }
  | { kind: "already" }
  | { kind: "blocked"; code: ErrorCode; message: string; details?: unknown };

@Injectable()
export class ExecutionService {
  private readonly logger = new Logger("Execution");

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(STELLAR) private readonly stellar: StellarGateway,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SyncService) private readonly sync: SyncService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(EnvelopesService) private readonly envelopesService: EnvelopesService,
  ) {}

  /** Safe to call any number of times: the envelope can be handed to Stellar only as one transaction. */
  async execute(user: User, id: string) {
    const { envelope, proposal, treasury } = await this.access.envelope(user, id);
    const done = () => this.envelopesService.get(user, id);
    await this.access.requireSigner(user, treasury.id);
    if (["SUBMITTED", "SUCCESSFUL", "FAILED"].includes(envelope.state)) return done();

    const { account } = await this.sync.refreshActive(treasury.id);
    await this.access.requireSigner(user, treasury.id);
    if (account.sequence + 1n !== envelope.sequence) {
      await this.database.db.update(envelopes).set({ nextCheckAt: new Date() }).where(eq(envelopes.id, id));
      await this.reconcile(id);
      const [now] = await this.database.db.select().from(envelopes).where(eq(envelopes.id, id));
      if (now!.state === "SUCCESSFUL" || now!.state === "FAILED" || now!.state === "SUBMITTED") return done();
      throw new AppError("ENVELOPE_STALE", "Another transaction used this treasury's sequence number, so this one can no longer execute");
    }

    const prepared = await this.database.transaction((tx) => this.checkAllowed(tx, user, treasury.id, proposal.id, id));
    if (prepared.kind === "blocked") throw new AppError(prepared.code, prepared.message, prepared.details ?? null);
    if (prepared.kind === "already") return done();
    assertNoProblems([...checkRecipient(proposal, account, await this.stellar.getAccount(proposal.recipient)), ...checkFunds(proposal, account)]);

    const final = await this.database.transaction((tx) => this.markSubmitted(tx, user, treasury.id, proposal.id, id));
    if (final.kind === "blocked") throw new AppError(final.code, final.message, final.details ?? null);
    if (final.kind === "send") await this.send(id, final.attemptId, final.signedXdr);
    return done();
  }

  private async checkAllowed(tx: Tx, user: User, treasuryId: string, proposalId: string, id: string):
    Promise<{ kind: "ok"; signedXdr: string } | Exclude<Prepared, { kind: "send" }>> {
    const { treasury, proposal, envelope } = await this.workflow.lockEnvelope(tx, treasuryId, proposalId, id);
    if (["SUBMITTED", "SUCCESSFUL", "FAILED"].includes(envelope.state)) return { kind: "already" };
    const block = async (code: ErrorCode, message: string, details?: unknown) => {
      // Recorded, and kept, even though the request is refused.
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "execution.blocked", actorKey: user.publicKey, treasuryId, proposalId, envelopeId: id, data: { code } });
      return { kind: "blocked" as const, code, message, details };
    };
    if (proposal.status !== "APPROVED") return block("INVALID_STATE", `This proposal is ${proposal.status.toLowerCase()} and cannot execute`);
    if (treasury.status !== "ACTIVE") return block("TREASURY_NOT_ACTIVE", "This treasury is not active");
    if (envelope.state === "VOID" || envelope.state === "STALE") return block("INVALID_STATE", "This transaction can no longer execute");

    const config = await this.workflow.config(tx, treasury);
    const valid = (await this.workflow.signedKeys(tx, id)).filter((s) => verifySignature(envelope.txHash, s.key, s.signature));
    const chosen = selectSigners(valid.map((s) => s.key), config);
    if (!chosen) {
      const progress = { signed: valid.length, threshold: config.threshold };
      return block("INSUFFICIENT_SIGNATURES", "Not enough valid signatures to meet the threshold on Stellar", progress);
    }
    return { kind: "ok", signedXdr: assembleEnvelope(envelope.unsignedXdr, valid.filter((s) => chosen.includes(s.key))) };
  }

  /** The hash and exact signed bytes are committed before anything is sent. */
  private async markSubmitted(tx: Tx, user: User, treasuryId: string, proposalId: string, id: string): Promise<Prepared> {
    const allowed = await this.checkAllowed(tx, user, treasuryId, proposalId, id);
    if (allowed.kind !== "ok") return allowed;
    const { treasury, envelope } = await this.workflow.lockEnvelope(tx, treasuryId, proposalId, id);
    const ready = await this.workflow.refreshEnvelope(tx, treasury, envelope);
    const now = new Date();
    await this.workflow.setEnvelopeState(tx, ready, "SUBMITTED", { signedXdr: allowed.signedXdr, submittedAt: now, lastSentAt: now, nextCheckAt: soon(3000), deadSeenAt: null, stateReason: null });
    const attemptId = uuidv7();
    await tx.insert(submissionAttempts).values({ id: attemptId, envelopeId: id, requestedBy: user.id });
    await this.audit.append(tx, { organizationId: treasury.organizationId, type: "execution.submitted", actorKey: user.publicKey, treasuryId, proposalId, envelopeId: id, data: { hash: envelope.txHash } });
    return { kind: "send", attemptId, signedXdr: allowed.signedXdr };
  }

  /** A response here never proves success or failure. Only the ledger does, in reconcile(). */
  private async send(id: string, attemptId: string, signedXdr: string): Promise<void> {
    let response: SubmitResponse | null = null;
    try { response = await this.stellar.submit(signedXdr); }
    catch (error) {
      if (!(error instanceof HorizonUnavailableError)) throw error;
      this.logger.warn(`Submission outcome unknown for envelope ${id}`);
    }
    const code = response?.result?.transaction ?? null;
    await this.database.db.update(submissionAttempts).set({ responseStatus: response?.status ?? "UNKNOWN", responseCode: code }).where(eq(submissionAttempts.id, attemptId));
    if (response?.status === "ERROR") await this.onRefused(id, code);
  }

  private async onRefused(id: string, code: string | null): Promise<void> {
    const [row] = await this.database.db.select().from(envelopes).where(eq(envelopes.id, id));
    if (!row || (await this.stellar.getTransaction(row.txHash))) return;
    const badAuth = code === "txBadAuth" || code === "txBadAuthExtra";
    if (badAuth) await this.sync.refresh(row.treasuryId);
    await this.database.transaction(async (tx) => {
      const { treasury, proposal, envelope } = await this.workflow.lockEnvelope(tx, row.treasuryId, row.proposalId, id);
      if (envelope.state !== "SUBMITTED") return;
      if (envelope.stateReason !== code) {
        await this.audit.append(tx, { organizationId: treasury.organizationId, type: "execution.refused", source: "CHAIN", treasuryId: treasury.id,
          proposalId: proposal.id, envelopeId: id, data: { hash: envelope.txHash, code } });
      }
      if (!badAuth) { await tx.update(envelopes).set({ stateReason: code }).where(eq(envelopes.id, id)); return; }
      // Same envelope, same hash: it simply needs different signatures.
      await this.workflow.setEnvelopeState(tx, envelope, "COLLECTING", { signedXdr: null, stateReason: code });
      await this.workflow.reevaluate(tx, treasury, proposal);
    });
  }

  /** Brings one envelope into line with the ledger. */
  async reconcile(id: string): Promise<void> {
    const [row] = await this.database.db.select().from(envelopes).where(eq(envelopes.id, id));
    if (!row || row.state === "SUCCESSFUL" || row.state === "FAILED" || row.state === "STALE") return;
    if (row.state === "VOID" && (row.ledger !== null || row.deadConfirmedAt)) return;

    // Account and network first, transaction last. If the account shows the sequence
    // was used, a lookup made afterwards will see our transaction if it was the one.
    const accountId = await this.accountOf(row.treasuryId);
    const network = await this.stellar.getNetwork();
    const account = await this.stellar.getAccount(accountId);
    const landed = await this.stellar.getTransaction(row.txHash);
    if (landed) return this.recordLanded(row, landed);

    const liveness = checkDead({ envelope: row, foundOnLedger: false, account, network });
    if (liveness.dead) return this.recordDead(row, liveness.reason);

    if (row.state !== "SUBMITTED") {
      await this.database.db.update(envelopes).set({ deadSeenAt: null, nextCheckAt: soon(row.state === "VOID" ? 300_000 : 60_000) }).where(eq(envelopes.id, id));
      return;
    }
    const resend = await this.database.transaction(async (tx) => {
      const { envelope } = await this.workflow.lockEnvelope(tx, row.treasuryId, row.proposalId, id);
      if (envelope.state !== "SUBMITTED" || !envelope.signedXdr) return null;
      const due = !envelope.lastSentAt || Date.now() - envelope.lastSentAt.getTime() >= RESEND_AFTER_MS;
      await tx.update(envelopes).set({ deadSeenAt: null, nextCheckAt: soon(5000), ...(due ? { lastSentAt: new Date() } : {}) }).where(eq(envelopes.id, id));
      if (!due) return null;
      const attemptId = uuidv7();
      await tx.insert(submissionAttempts).values({ id: attemptId, envelopeId: id });
      return { attemptId, signedXdr: envelope.signedXdr };
    });
    if (resend) await this.send(id, resend.attemptId, resend.signedXdr);
  }

  private async accountOf(treasuryId: string): Promise<string> {
    const [t] = await this.database.db.select({ accountId: treasuries.accountId }).from(treasuries).where(eq(treasuries.id, treasuryId));
    return t!.accountId;
  }

  private async recordLanded(row: Envelope, landed: LedgerTransaction): Promise<void> {
    await this.database.transaction(async (tx) => {
      const { treasury, envelope } = await this.workflow.lockEnvelope(tx, row.treasuryId, row.proposalId, row.id);
      if (envelope.ledger !== null) return;
      const outside = envelope.state !== "SUBMITTED";
      const result = { ledger: landed.ledger, ledgerSuccessful: landed.successful, resultCode: landed.result.transaction,
        operationCodes: landed.result.operations, feeCharged: landed.feeCharged, outsideWorkflow: outside, stateReason: null };
      if (envelope.state === "VOID") await tx.update(envelopes).set(result).where(eq(envelopes.id, envelope.id));
      else if (envelope.state === "STALE") return void this.logger.error(`Stale envelope ${envelope.id} was found on the ledger`);
      else await this.workflow.setEnvelopeState(tx, envelope, landed.successful ? "SUCCESSFUL" : "FAILED", result);
      const entry = { organizationId: treasury.organizationId, source: "CHAIN" as const, treasuryId: treasury.id, proposalId: envelope.proposalId, envelopeId: envelope.id,
        data: { hash: envelope.txHash, ledger: landed.ledger, result: landed.result.transaction, operations: landed.result.operations, feeStroops: landed.feeCharged.toString() } };
      if (outside) await this.audit.append(tx, { ...entry, type: "execution.outside_workflow" });
      await this.audit.append(tx, { ...entry, type: landed.successful ? "execution.successful" : "execution.failed" });
    });
    await this.sync.refresh(row.treasuryId).catch(() => undefined);
  }

  /** Two checks, spaced apart, before giving a transaction up for dead. */
  private async recordDead(row: Envelope, reason: string): Promise<void> {
    await this.database.transaction(async (tx) => {
      const { treasury, envelope } = await this.workflow.lockEnvelope(tx, row.treasuryId, row.proposalId, row.id);
      if (envelope.state !== row.state || envelope.ledger !== null) return;
      if (!envelope.deadSeenAt || Date.now() - envelope.deadSeenAt.getTime() < DEAD_RECHECK_MS) {
        await tx.update(envelopes).set({ deadSeenAt: envelope.deadSeenAt ?? new Date(), nextCheckAt: soon(DEAD_RECHECK_MS) }).where(eq(envelopes.id, envelope.id));
        return;
      }
      if (envelope.state === "VOID") { await tx.update(envelopes).set({ deadConfirmedAt: new Date() }).where(eq(envelopes.id, envelope.id)); return; }
      await this.workflow.setEnvelopeState(tx, envelope, "STALE", { stateReason: reason, deadConfirmedAt: new Date(), signedXdr: null });
      await tx.update(signatures).set({ signature: null, purgedAt: new Date() }).where(eq(signatures.envelopeId, envelope.id));
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "envelope.stale", source: "CHAIN", treasuryId: treasury.id,
        proposalId: envelope.proposalId, envelopeId: envelope.id, data: { hash: envelope.txHash, reason } });
      const [proposal] = await tx.select().from(proposals).where(eq(proposals.id, envelope.proposalId));
      await this.workflow.reevaluate(tx, treasury, proposal!);
    });
  }
}
