// Typed view of migrations/*.sql, which is the source of truth.
import { bigint, boolean, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { ENVELOPE_STATES, PROPOSAL_STATUSES } from "@trezo/core";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const big = (name: string) => bigint(name, { mode: "bigint" });

export const memberRole = pgEnum("member_role", ["ADMIN", "PROPOSER", "VIEWER"]);
export const treasuryStatus = pgEnum("treasury_status", ["DRAFT", "CONFIGURING", "ACTIVE", "UNSAFE_CONFIG", "MISSING_ON_NETWORK"]);
export const setupState = pgEnum("setup_state", ["BUILT", "SUBMITTED", "CONFIRMED", "FAILED", "STALE"]);
export const proposalStatus = pgEnum("proposal_status", PROPOSAL_STATUSES);
export const decisionKind = pgEnum("decision_kind", ["APPROVE", "REJECT"]);
export const envelopeState = pgEnum("envelope_state", ENVELOPE_STATES);

export const users = pgTable("users", {
  id: uuid().primaryKey(), publicKey: text("public_key").notNull(), displayName: text("display_name"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
export const authChallenges = pgTable("auth_challenges", {
  id: uuid().primaryKey(), publicKey: text("public_key").notNull(), challengeHash: text("challenge_hash").notNull(),
  expiresAt: ts("expires_at").notNull(), consumedAt: ts("consumed_at"),
});
export const sessions = pgTable("sessions", {
  id: uuid().primaryKey(), userId: uuid("user_id").notNull(), tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(), revokedAt: ts("revoked_at"), createdAt: ts("created_at").notNull().defaultNow(),
});
export const organizations = pgTable("organizations", {
  id: uuid().primaryKey(), name: text().notNull(), createdAt: ts("created_at").notNull().defaultNow(),
});
export const memberships = pgTable("memberships", {
  id: uuid().primaryKey(), organizationId: uuid("organization_id").notNull(), userId: uuid("user_id").notNull(),
  role: memberRole().notNull(), title: text(), createdAt: ts("created_at").notNull().defaultNow(), removedAt: ts("removed_at"),
});
export const treasuries = pgTable("treasuries", {
  id: uuid().primaryKey(), organizationId: uuid("organization_id").notNull(), name: text().notNull(),
  accountId: text("account_id").notNull(), status: treasuryStatus().notNull().default("DRAFT"),
  plannedThreshold: integer("planned_threshold"),
  lowThreshold: integer("low_threshold").notNull().default(0), medThreshold: integer("med_threshold").notNull().default(0),
  highThreshold: integer("high_threshold").notNull().default(0), sequence: big("sequence").notNull().default(0n),
  configHash: text("config_hash"), proposalCounter: integer("proposal_counter").notNull().default(0),
  lastSyncedLedger: integer("last_synced_ledger").notNull().default(0), lastSyncedAt: ts("last_synced_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
export const treasurySigners = pgTable("treasury_signers", {
  treasuryId: uuid("treasury_id").notNull(), publicKey: text("public_key").notNull(),
  plannedWeight: integer("planned_weight"), liveWeight: integer("live_weight").notNull().default(0),
  title: text(), keyVerifiedAt: ts("key_verified_at"),
}, (t) => [primaryKey({ columns: [t.treasuryId, t.publicKey] })]);
export const signerSnapshots = pgTable("signer_snapshots", {
  id: uuid().primaryKey(), treasuryId: uuid("treasury_id").notNull(), ledger: integer().notNull(),
  thresholds: jsonb().notNull(), signers: jsonb().notNull(), configHash: text("config_hash").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});
export const treasuryAssets = pgTable("treasury_assets", {
  treasuryId: uuid("treasury_id").notNull(), assetCode: text("asset_code").notNull(),
  assetIssuer: text("asset_issuer").notNull().default(""), balanceStroops: big("balance_stroops").notNull().default(0n),
  authorized: boolean().notNull().default(true),
}, (t) => [primaryKey({ columns: [t.treasuryId, t.assetCode, t.assetIssuer] })]);
export const treasurySetups = pgTable("treasury_setups", {
  id: uuid().primaryKey(), treasuryId: uuid("treasury_id").notNull(), unsignedXdr: text("unsigned_xdr").notNull(),
  signedXdr: text("signed_xdr"), txHash: text("tx_hash").notNull(), sequence: big("sequence").notNull(), maxTime: big("max_time").notNull(),
  state: setupState().notNull().default("BUILT"), ledger: integer(), resultCode: text("result_code"),
  deadSeenAt: ts("dead_seen_at"), createdAt: ts("created_at").notNull().defaultNow(),
});
export const proposals = pgTable("proposals", {
  id: uuid().primaryKey(), treasuryId: uuid("treasury_id").notNull(), reference: text().notNull(),
  createdBy: uuid("created_by").notNull(), recipient: text().notNull(), assetCode: text("asset_code").notNull(),
  assetIssuer: text("asset_issuer"), amountStroops: big("amount_stroops").notNull(), purpose: text().notNull(),
  contentHash: text("content_hash").notNull(), status: proposalStatus().notNull().default("PENDING"),
  thresholdAtCreation: integer("threshold_at_creation").notNull(), snapshotId: uuid("snapshot_id"),
  createdAt: ts("created_at").notNull().defaultNow(), closedAt: ts("closed_at"), closeReason: text("close_reason"),
});
export const decisions = pgTable("decisions", {
  id: uuid().primaryKey(), proposalId: uuid("proposal_id").notNull(), signerKey: text("signer_key").notNull(),
  decision: decisionKind().notNull(), reason: text(), weightAtDecision: integer("weight_at_decision").notNull(),
  decidedAt: ts("decided_at").notNull().defaultNow(),
});
export const envelopes = pgTable("envelopes", {
  id: uuid().primaryKey(), proposalId: uuid("proposal_id").notNull(), treasuryId: uuid("treasury_id").notNull(),
  attemptNo: integer("attempt_no").notNull(), unsignedXdr: text("unsigned_xdr").notNull(), signedXdr: text("signed_xdr"),
  txHash: text("tx_hash").notNull(), sequence: big("sequence").notNull(), maxTime: big("max_time").notNull(),
  state: envelopeState().notNull().default("COLLECTING"), stateReason: text("state_reason"),
  ledger: integer(), ledgerSuccessful: boolean("ledger_successful"), resultCode: text("result_code"),
  operationCodes: text("operation_codes").array(), feeCharged: big("fee_charged"),
  outsideWorkflow: boolean("outside_workflow").notNull().default(false),
  lastSentAt: ts("last_sent_at"), deadSeenAt: ts("dead_seen_at"), deadConfirmedAt: ts("dead_confirmed_at"),
  nextCheckAt: ts("next_check_at").notNull().defaultNow(), submittedAt: ts("submitted_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
export const signatures = pgTable("signatures", {
  id: uuid().primaryKey(), envelopeId: uuid("envelope_id").notNull(), signerKey: text("signer_key").notNull(),
  signature: text(), signatureDigest: text("signature_digest").notNull(),
  signedAt: ts("signed_at").notNull().defaultNow(), purgedAt: ts("purged_at"),
});
export const submissionAttempts = pgTable("submission_attempts", {
  id: uuid().primaryKey(), envelopeId: uuid("envelope_id").notNull(), requestedBy: uuid("requested_by"),
  sentAt: ts("sent_at").notNull().defaultNow(), responseStatus: text("response_status"), responseCode: text("response_code"),
});
export const idempotencyKeys = pgTable("idempotency_keys", {
  userId: uuid("user_id").notNull(), route: text().notNull(), key: text().notNull(),
  requestHash: text("request_hash").notNull(), resourceId: uuid("resource_id"), createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.route, t.key] })]);
export const auditHeads = pgTable("audit_heads", {
  organizationId: uuid("organization_id").primaryKey(), seq: big("seq").notNull(), hash: text().notNull(),
});
export const auditEvents = pgTable("audit_events", {
  id: uuid().primaryKey(), organizationId: uuid("organization_id").notNull(), seq: big("seq").notNull(), type: text().notNull(),
  actorKey: text("actor_key"), source: text().notNull(), treasuryId: uuid("treasury_id"), proposalId: uuid("proposal_id"),
  envelopeId: uuid("envelope_id"), data: jsonb().notNull(), createdAt: ts("created_at").notNull(),
  prevHash: text("prev_hash").notNull(), hash: text().notNull(),
});

export type Treasury = typeof treasuries.$inferSelect;
export type Proposal = typeof proposals.$inferSelect;
export type Envelope = typeof envelopes.$inferSelect;
export type User = typeof users.$inferSelect;
