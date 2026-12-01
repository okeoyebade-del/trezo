export interface LivenessInput {
  envelope: { sequence: bigint; maxTime: bigint };
  foundOnLedger: boolean;
  account: { sequence: bigint; sequenceLedger: number } | null;
  network: { latestLedger: number; latestLedgerClosedAt: bigint };
}

export type LivenessResult = { dead: false } | { dead: true; reason: "EXPIRED" | "SEQUENCE_CONSUMED" };

/**
 * A transaction can be abandoned only when it can never reach the ledger.
 * Only ledger time is used, never our own clock.
 */
export function checkDead(input: LivenessInput): LivenessResult {
  if (input.foundOnLedger) return { dead: false };
  if (input.network.latestLedgerClosedAt > input.envelope.maxTime) return { dead: true, reason: "EXPIRED" };
  if (
    input.account &&
    input.account.sequence >= input.envelope.sequence &&
    input.network.latestLedger > input.account.sequenceLedger
  ) {
    return { dead: true, reason: "SEQUENCE_CONSUMED" };
  }
  return { dead: false };
}
