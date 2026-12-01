import type { DisplayStatus } from "@trezo/core";
import type { Proposal } from "./types";

export type Tone = "g" | "y" | "r" | "p" | "n" | "o" | "b";

export function needsViewer(p: Proposal, slotBusy = false): boolean {
  const v = p.viewer;
  if (!v.isSigner) return false;
  switch (p.displayStatus) {
    case "PENDING_APPROVAL": return v.decision === null;
    case "APPROVED_QUEUED": return !slotBusy;
    case "COLLECTING_SIGNATURES": return !v.signed && v.decision !== "REJECT";
    case "READY_TO_EXECUTE": return true;
    default: return false;
  }
}

export function chip(p: Proposal): [string, Tone] {
  const map: Record<DisplayStatus, [string, Tone]> = {
    PENDING_APPROVAL: needsViewer(p) ? ["Needs you", "y"] : ["Pending", "n"],
    APPROVED_QUEUED: p.execution?.state === "STALE" ? ["Sign again", "y"] : ["Approved", "o"],
    COLLECTING_SIGNATURES: ["Signing", "p"],
    READY_TO_EXECUTE: ["Ready", "o"],
    SUBMITTED: ["Submitted", "y"],
    SUCCESSFUL: ["Paid", "g"],
    FAILED: ["Failed", "r"],
    REJECTED: ["Rejected", "r"],
    CANCELLED: ["Cancelled", "n"],
  };
  return map[p.displayStatus];
}

export const SLOT: DisplayStatus[] = ["COLLECTING_SIGNATURES", "READY_TO_EXECUTE", "SUBMITTED"];
export const SIGNING: DisplayStatus[] = [...SLOT, "APPROVED_QUEUED"];
export const STOPPED: DisplayStatus[] = ["FAILED", "REJECTED", "CANCELLED"];

const REASONS: Record<string, string> = {
  paymentNoDestination: "The recipient account does not exist", paymentNoTrust: "The recipient has no trustline for this asset",
  paymentUnderfunded: "The treasury balance was too low", paymentLineFull: "The recipient cannot hold this much",
  paymentNotAuthorized: "The recipient is not authorized for this asset", paymentSrcNotAuthorized: "The treasury is not authorized for this asset",
};
export const failure = (p: Proposal): string => p.execution?.operationCodes.map((c) => REASONS[c]).find(Boolean) ?? p.execution?.operationCodes[0] ?? p.execution?.resultCode ?? "Stellar refused the payment";

const EVENTS: Record<string, string> = {
  "proposal.created": "proposed a payment", "proposal.approved_by": "approved", "proposal.rejected_by": "rejected", "proposal.approved": "Approval threshold met",
  "proposal.rejected": "Approval can no longer be reached", "proposal.cancelled": "cancelled the proposal", "proposal.reopened": "Approval lost after a signer change",
  "envelope.built": "started signing", "envelope.signed_by": "signed", "envelope.ready": "Enough signatures collected", "envelope.voided": "Signatures discarded", "envelope.stale": "Transaction can no longer execute",
  "execution.submitted": "sent it to Stellar", "execution.blocked": "tried to execute, and Trezo refused", "execution.refused": "Stellar refused the submission", "execution.successful": "Stellar confirmed the payment",
  "execution.failed": "Stellar failed the payment", "execution.outside_workflow": "Submitted outside Trezo", "member.added": "added a member", "member.changed": "changed a member", "member.removed": "removed a member",
  "signer.key_verified": "proved their key", "treasury.created": "created the treasury", "treasury.signer_planned": "added a signer to the plan", "treasury.signer_unplanned": "removed a signer from the plan",
  "treasury.setup_submitted": "submitted the setup", "treasury.setup_failed": "Setup failed", "treasury.configured": "Treasury confirmed on Stellar", "treasury.drift_detected": "Signers or thresholds changed on Stellar", "treasury.missing": "Account not found on Testnet",
};
// These read as whole sentences, so no name goes in front of them.
const SENTENCES = new Set(["proposal.approved", "proposal.rejected", "proposal.reopened", "envelope.ready", "envelope.voided", "envelope.stale"]);
/** One line of history, for example "Ben approved" or "Enough signatures collected". */
export function eventLine(type: string, actor: string | null): { who: string | null; text: string } {
  return { who: SENTENCES.has(type) ? null : actor, text: EVENTS[type] ?? type };
}
