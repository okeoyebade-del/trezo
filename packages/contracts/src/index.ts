import { z } from "zod";

const name = z.string().trim().min(1).max(80);
const title = z.string().trim().min(1).max(60).nullable().optional();
const reason = z.string().trim().min(1).max(500);
export const publicKey = z.string().regex(/^G[A-Z2-7]{55}$/, "Must be a Stellar public key");
const signedXdr = z.string().min(1).max(20_000);
export const assetCode = z.string().regex(/^[A-Za-z0-9]{1,12}$/, "Asset codes use 1 to 12 letters or digits");

export const challengeRequest = z.strictObject({ publicKey });
export const verifyRequest = z.strictObject({ signedXdr });

export const updateProfile = z.strictObject({ displayName: name.max(40) });

export const createOrganization = z.strictObject({ name });
export const memberRole = z.enum(["ADMIN", "PROPOSER", "VIEWER"]);
export const addMember = z.strictObject({ publicKey, role: memberRole, title, displayName: name.nullable().optional() });
export const updateMember = z.strictObject({ role: memberRole.optional(), title });

export const createTreasury = z.strictObject({ mode: z.enum(["SETUP", "LINK"]), name, accountId: publicKey });
export const addSigner = z.strictObject({ publicKey, weight: z.int().min(1).max(255), title });
export const setupTransaction = z.strictObject({
  threshold: z.int().min(2).max(255),
  assets: z.array(z.strictObject({ code: assetCode, issuer: publicKey })).max(5).default([]),
});
export const submitSigned = z.strictObject({ signedXdr });

export const createProposal = z.strictObject({
  recipient: publicKey,
  assetCode,
  assetIssuer: publicKey.nullable(),
  amount: z.string().max(30),
  purpose: z.string().trim().min(1).max(500),
});
export const decisionRequest = z.strictObject({ decision: z.enum(["APPROVE", "REJECT"]), reason: reason.optional() });
export const cancelRequest = z.strictObject({ reason });
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, "Send an Idempotency-Key header of 8 to 100 characters");

export const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.uuid().optional(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]).optional(),
});
export const auditQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  beforeSeq: z.coerce.bigint().optional(),
  type: z.string().max(60).optional(),
  actor: publicKey.optional(),
  proposalId: z.uuid().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  format: z.enum(["json", "csv"]).default("json"),
});

export type AddMember = z.infer<typeof addMember>;
export type UpdateMember = z.infer<typeof updateMember>;
export type CreateTreasury = z.infer<typeof createTreasury>;
export type AddSigner = z.infer<typeof addSigner>;
export type SetupTransaction = z.infer<typeof setupTransaction>;
export type CreateProposal = z.infer<typeof createProposal>;
export type DecisionRequest = z.infer<typeof decisionRequest>;
export type ListQuery = z.infer<typeof listQuery>;
export type AuditQuery = z.infer<typeof auditQuery>;
