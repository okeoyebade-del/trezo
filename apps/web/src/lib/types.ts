import type { DisplayStatus } from "@trezo/core";

export type Role = "ADMIN" | "PROPOSER" | "VIEWER";
export interface Access { role: Role | null; signer: boolean }
export interface Me {
  id: string; publicKey: string; displayName: string | null;
  memberships: { organizationId: string; name: string; role: Role; title: string | null }[];
  signerOf: { treasuryId: string; treasuryName: string; organizationId: string; organizationName: string; weight: number; title: string | null }[];
  invitedTo: { treasuryId: string; treasuryName: string; organizationId: string; organizationName: string }[];
}
export type TreasuryStatus = "DRAFT" | "CONFIGURING" | "ACTIVE" | "UNSAFE_CONFIG" | "MISSING_ON_NETWORK";
export interface Organization { id: string; name: string; access: Access; treasuries: { id: string; name: string; accountId: string; status: TreasuryStatus }[] }
export interface Signer { publicKey: string; weight: number; plannedWeight: number | null; title: string | null; keyVerifiedAt: string | null; displayName: string | null; active: boolean }
export interface Treasury {
  id: string; organizationId: string; name: string; accountId: string; status: TreasuryStatus; access: Access;
  thresholds: { low: number; med: number; high: number }; plannedThreshold: number | null; signers: Signer[];
  balances: { code: string; issuer: string | null; balance: string; authorized: boolean }[];
  setup: { id: string; state: "BUILT" | "SUBMITTED" | "CONFIRMED" | "FAILED" | "STALE"; txHash: string; ledger: number | null; resultCode: string | null; explorerUrl: string | null } | null;
  lastSyncedAt: string | null; lastSyncedLedger: number; inspect: { explorer: string; horizon: string };
}
export type EnvelopeState = "COLLECTING" | "READY" | "SUBMITTED" | "SUCCESSFUL" | "FAILED" | "STALE" | "VOID";
export interface Execution {
  id: string; attemptNo: number; state: EnvelopeState; stateReason: string | null; txHash: string; explorerUrl: string | null; maxTime: string;
  ledger: number | null; resultCode: string | null; operationCodes: string[]; feeCharged: string | null; submittedAt: string | null; outsideWorkflow: boolean;
  signedWeight?: number; threshold?: number; signedBy?: { key: string; title: string | null; signedAt: string; discarded: boolean }[];
}
export interface Approval {
  approvedWeight: number; rejectedWeight: number; totalWeight: number; threshold: number; remainingWeight: number; approvals: number; rejections: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  decisions?: { signerKey: string; title: string | null; decision: "APPROVE" | "REJECT"; reason: string | null; decidedAt: string }[];
}
export interface Proposal {
  id: string; reference: string; treasuryId: string; recipient: string; assetCode: string; assetIssuer: string | null; amount: string; purpose: string;
  contentHash: string; proposalStatus: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"; displayStatus: DisplayStatus; moneyMoved: "YES" | "NO" | "UNKNOWN"; outsideWorkflow: boolean;
  createdAt: string; closeReason: string | null; approval: Approval; viewer: { isSigner: boolean; decision: "APPROVE" | "REJECT" | null; signed: boolean };
  execution: Execution | null; creator?: { publicKey: string; displayName: string | null }; warnings?: { code: string; message: string }[];
}
export interface EnvelopeView { id: string; proposalId: string; state: EnvelopeState; txHash: string; unsignedXdr: string; maxTime: string; networkPassphrase: string; treasuryAccount: string; proposal: Proposal }
export interface Transaction extends Execution { proposal: Proposal; displayStatus: DisplayStatus; moneyMoved: "YES" | "NO" | "UNKNOWN" }
export interface AuditEvent { seq: string; at: string; type: string; actor: string | null; source: "APP" | "CHAIN"; proposalId: string | null; data: Record<string, unknown> }
export interface Member { id: string; publicKey: string; displayName: string | null; role: Role; title: string | null }
export interface SetupTransaction { unsignedXdr: string; txHash: string; maxTime: string; operations: number; requiredBalance: string; networkPassphrase: string }
