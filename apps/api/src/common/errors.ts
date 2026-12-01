const STATUS = {
  VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_A_SIGNER: 403, BAD_ORIGIN: 403, NOT_FOUND: 404,
  INVALID_STATE: 409, SIGNING_SLOT_BUSY: 409, INSUFFICIENT_SIGNATURES: 409, ENVELOPE_STALE: 409,
  SIGNER_CONFIG_CHANGED: 409, IDEMPOTENCY_CONFLICT: 409, TREASURY_NOT_ACTIVE: 409, LAST_ADMIN: 409,
  SIGNATURE_INVALID: 422, TRANSACTION_MISMATCH: 422, PREFLIGHT_FAILED: 422, TREASURY_RULES: 422,
  TOO_MANY_REQUESTS: 429, INTERNAL: 500, HORIZON_UNAVAILABLE: 503,
} as const;
export type ErrorCode = keyof typeof STATUS;

export class AppError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, message: string, readonly details: unknown = null) {
    super(message);
    this.status = STATUS[code];
  }
}

export const notFound = () => new AppError("NOT_FOUND", "Not found");
export const isUniqueViolation = (error: unknown): boolean => {
  for (let e = error as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) if (e.code === "23505") return true;
  return false;
};
