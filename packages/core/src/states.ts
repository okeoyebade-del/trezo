export const PROPOSAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const ENVELOPE_STATES = [
  "COLLECTING", "READY", "SUBMITTED", "SUCCESSFUL", "FAILED", "STALE", "VOID",
] as const;
export type EnvelopeState = (typeof ENVELOPE_STATES)[number];

/** Envelopes that hold the treasury's single signing slot. */
export const LIVE_ENVELOPE_STATES = ["COLLECTING", "READY", "SUBMITTED"] as const;
/** Envelopes whose transaction is on the ledger. */
export const LANDED_ENVELOPE_STATES = ["SUCCESSFUL", "FAILED"] as const;

const PROPOSAL_TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  PENDING: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["PENDING", "CANCELLED"],
  REJECTED: [],
  CANCELLED: [],
};

// COLLECTING and READY can reach a ledger result directly: signers are free to
// assemble and submit the transaction outside Trezo, and the ledger wins.
const ENVELOPE_TRANSITIONS: Record<EnvelopeState, readonly EnvelopeState[]> = {
  COLLECTING: ["READY", "STALE", "VOID", "SUCCESSFUL", "FAILED"],
  READY: ["COLLECTING", "SUBMITTED", "STALE", "VOID", "SUCCESSFUL", "FAILED"],
  SUBMITTED: ["SUCCESSFUL", "FAILED", "COLLECTING", "STALE"],
  SUCCESSFUL: [],
  FAILED: [],
  STALE: [],
  VOID: [],
};

export class TransitionError extends Error {}

export function assertProposalTransition(from: ProposalStatus, to: ProposalStatus): void {
  if (!PROPOSAL_TRANSITIONS[from].includes(to)) {
    throw new TransitionError(`Proposal cannot move from ${from} to ${to}`);
  }
}

export function assertEnvelopeTransition(from: EnvelopeState, to: EnvelopeState): void {
  if (!ENVELOPE_TRANSITIONS[from].includes(to)) {
    throw new TransitionError(`Envelope cannot move from ${from} to ${to}`);
  }
}

export const DISPLAY_STATUSES = [
  "PENDING_APPROVAL", "REJECTED", "CANCELLED", "APPROVED_QUEUED",
  "COLLECTING_SIGNATURES", "READY_TO_EXECUTE", "SUBMITTED", "SUCCESSFUL", "FAILED",
] as const;
export type DisplayStatus = (typeof DISPLAY_STATUSES)[number];

/**
 * The single status shown to users. A ledger result always wins, so a payment
 * that landed is never shown as merely approved, rejected or cancelled.
 */
export function displayStatus(proposal: ProposalStatus, envelope: EnvelopeState | null): DisplayStatus {
  if (envelope === "SUCCESSFUL" || envelope === "FAILED") return envelope;
  if (proposal === "PENDING") return envelope === "SUBMITTED" ? "SUBMITTED" : "PENDING_APPROVAL";
  if (proposal === "REJECTED" || proposal === "CANCELLED") return proposal;
  switch (envelope) {
    case "COLLECTING": return "COLLECTING_SIGNATURES";
    case "READY": return "READY_TO_EXECUTE";
    case "SUBMITTED": return "SUBMITTED";
    default: return "APPROVED_QUEUED";
  }
}
