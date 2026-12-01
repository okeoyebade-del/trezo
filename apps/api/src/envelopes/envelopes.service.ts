import { Inject, Injectable } from "@nestjs/common";
import { checkDead } from "@trezo/core";
import { buildPaymentEnvelope, extractSignature, type StellarGateway } from "@trezo/stellar";
import { and, count, eq, inArray } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { AccessService } from "../access/access.service.js";
import { AuditService } from "../audit/audit.service.js";
import { AppError, isUniqueViolation } from "../common/errors.js";
import { sha256 } from "../common/util.js";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { Database } from "../database/database.module.js";
import { decisions, envelopes, signatures, type User } from "../database/schema.js";
import { ProposalView } from "../proposals/proposal-view.js";
import { STELLAR } from "../stellar/stellar.module.js";
import { assertNoProblems, checkFunds, checkRecipient } from "../workflow/preflight.js";
import { SyncService } from "../workflow/sync.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";

@Injectable()
export class EnvelopesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(STELLAR) private readonly stellar: StellarGateway,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SyncService) private readonly sync: SyncService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(ProposalView) private readonly view: ProposalView,
  ) {}

  /** Starts signing: creates the one live envelope, or returns it if it already exists. */
  async build(user: User, proposalId: string) {
    const found = await this.access.proposal(user, proposalId);
    const { account } = await this.sync.refreshActive(found.treasury.id);
    await this.access.requireSigner(user, found.treasury.id);

    const { proposal: facts } = await this.access.proposal(user, proposalId);
    if (facts.status !== "APPROVED") throw new AppError("INVALID_STATE", `This proposal is ${facts.status.toLowerCase()}, so it cannot be signed`);
    const active = await this.activeFor(proposalId);
    if (active?.state === "SUCCESSFUL" || active?.state === "FAILED") throw new AppError("INVALID_STATE", "This payment already has a result on Stellar");
    const network = await this.stellar.getNetwork();
    await this.assertEarlierAttemptsCannotLand(proposalId, account, network);
    const maxTime = network.latestLedgerClosedAt + BigInt(Math.round(this.config.ENVELOPE_TTL_HOURS * 3600));

    if (!active) assertNoProblems([...checkRecipient(facts, account, await this.stellar.getAccount(facts.recipient)), ...checkFunds(facts, account)]);

    let id: string;
    try {
      id = await this.database.transaction(async (tx) => {
        const { treasury, proposal, envelope } = await this.workflow.lockProposal(tx, found.treasury.id, proposalId);
        if (envelope) {
          if (envelope.state === "SUCCESSFUL" || envelope.state === "FAILED") throw new AppError("INVALID_STATE", "This payment already has a result on Stellar");
          return envelope.id;
        }
        if (proposal.status !== "APPROVED") throw new AppError("INVALID_STATE", `This proposal is ${proposal.status.toLowerCase()}, so it cannot be signed`);
        if (treasury.status !== "ACTIVE") throw new AppError("TREASURY_NOT_ACTIVE", "This treasury is not active");
        const [busy] = await tx.select({ proposalId: envelopes.proposalId }).from(envelopes)
          .where(and(eq(envelopes.treasuryId, treasury.id), inArray(envelopes.state, ["COLLECTING", "READY", "SUBMITTED"])));
        if (busy) throw new AppError("SIGNING_SLOT_BUSY", "Another payment is being signed for this treasury", { proposalId: busy.proposalId });

        const built = buildPaymentEnvelope({ accountSequence: account.sequence, maxTime, content: {
          id: proposal.id, treasury: treasury.accountId, recipient: proposal.recipient, assetCode: proposal.assetCode,
          assetIssuer: proposal.assetIssuer, amountStroops: proposal.amountStroops, purpose: proposal.purpose } });
        const [{ value: attempts } = { value: 0 }] = await tx.select({ value: count() }).from(envelopes).where(eq(envelopes.proposalId, proposalId));
        const envelopeId = uuidv7();
        await tx.insert(envelopes).values({ id: envelopeId, proposalId, treasuryId: treasury.id, attemptNo: attempts + 1, unsignedXdr: built.xdr,
          txHash: built.hash, sequence: account.sequence + 1n, maxTime, nextCheckAt: new Date(Date.now() + 60_000) });
        await this.audit.append(tx, { organizationId: treasury.organizationId, type: "envelope.built", actorKey: user.publicKey, treasuryId: treasury.id,
          proposalId, envelopeId, data: { hash: built.hash, sequence: (account.sequence + 1n).toString(), maxTime: maxTime.toString(), attempt: attempts + 1 } });
        return envelopeId;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("SIGNING_SLOT_BUSY", "Another payment is being signed for this treasury");
      throw error;
    }
    return this.get(user, id);
  }

  private async activeFor(proposalId: string) {
    const [row] = await this.database.db.select({ state: envelopes.state }).from(envelopes)
      .where(and(eq(envelopes.proposalId, proposalId), inArray(envelopes.state, ["COLLECTING", "READY", "SUBMITTED", "SUCCESSFUL", "FAILED"])));
    return row ?? null;
  }

  /**
   * Signers could still submit a voided transaction themselves. A replacement is
   * safe only if the old one is proven dead, or if both use the same sequence
   * number so that Stellar can accept at most one of them.
   */
  private async assertEarlierAttemptsCannotLand(proposalId: string, account: { sequence: bigint; sequenceLedger: number }, network: { latestLedger: number; latestLedgerClosedAt: bigint }) {
    const earlier = await this.database.db.select().from(envelopes).where(and(eq(envelopes.proposalId, proposalId), eq(envelopes.state, "VOID")));
    for (const old of earlier) {
      if (old.deadConfirmedAt) continue;
      const landed = old.ledger !== null || (await this.stellar.getTransaction(old.txHash)) !== null;
      if (landed) throw new AppError("INVALID_STATE", "An earlier transaction for this proposal reached Stellar outside Trezo");
      if (old.sequence === account.sequence + 1n) continue;
      if (!checkDead({ envelope: old, foundOnLedger: false, account, network }).dead) {
        throw new AppError("INVALID_STATE", "An earlier transaction for this proposal could still execute. Try again shortly.");
      }
    }
  }

  async get(user: User, id: string) {
    const { envelope, proposal, treasury } = await this.access.envelope(user, id);
    const detail = await this.view.detail(treasury, proposal, user.publicKey);
    return { id: envelope.id, proposalId: proposal.id, state: envelope.state, txHash: envelope.txHash, unsignedXdr: envelope.unsignedXdr,
      maxTime: envelope.maxTime.toString(), networkPassphrase: this.config.STELLAR_NETWORK_PASSPHRASE, treasuryAccount: treasury.accountId, proposal: detail };
  }

  async addSignature(user: User, id: string, signedXdr: string) {
    const found = await this.access.envelope(user, id);
    await this.sync.refreshActive(found.treasury.id);
    await this.database.transaction(async (tx) => {
      const { treasury, proposal, envelope } = await this.workflow.lockEnvelope(tx, found.treasury.id, found.proposal.id, id);
      if (envelope.state !== "COLLECTING" && envelope.state !== "READY") throw new AppError("INVALID_STATE", "This transaction is no longer collecting signatures");
      if (proposal.status !== "APPROVED") throw new AppError("INVALID_STATE", "This proposal is not approved");
      if (BigInt(Math.floor(Date.now() / 1000)) >= envelope.maxTime) throw new AppError("ENVELOPE_STALE", "The signing window has closed");
      const config = await this.workflow.config(tx, treasury);
      if (!config.signers.some((s) => s.key === user.publicKey)) throw new AppError("NOT_A_SIGNER", "Your key is not a current signer of this treasury");
      const [decision] = await tx.select().from(decisions).where(and(eq(decisions.proposalId, proposal.id), eq(decisions.signerKey, user.publicKey)));
      if (decision?.decision === "REJECT") throw new AppError("FORBIDDEN", "You rejected this proposal, so you cannot sign it");

      const signature = extractSignature(signedXdr, envelope.txHash, user.publicKey);
      const added = await tx.insert(signatures).values({ id: uuidv7(), envelopeId: id, signerKey: user.publicKey, signature, signatureDigest: sha256(signature) })
        .onConflictDoNothing().returning({ id: signatures.id });
      if (added.length === 0) return;
      await this.audit.append(tx, { organizationId: treasury.organizationId, type: "envelope.signed_by", actorKey: user.publicKey, treasuryId: treasury.id,
        proposalId: proposal.id, envelopeId: id, data: { hash: envelope.txHash, signatureDigest: sha256(signature) } });
      await this.workflow.refreshEnvelope(tx, treasury, envelope);
    });
    return this.get(user, id);
  }
}
