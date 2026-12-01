/** Stellar amounts are int64 counts of stroops: 1 unit = 10,000,000 stroops. */
const SCALE = 10_000_000n;
const MAX_INT64 = 9_223_372_036_854_775_807n;

export class AmountError extends Error {}

/** Parses a positive decimal string exactly. Never goes through a float. */
export function parseAmount(input: string): bigint {
  const match = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(input);
  if (!match) throw new AmountError("Use a positive number with at most 7 decimal places");
  const stroops = BigInt(match[1]!) * SCALE + BigInt((match[2] ?? "").padEnd(7, "0"));
  if (stroops <= 0n) throw new AmountError("Amount must be greater than zero");
  if (stroops > MAX_INT64) throw new AmountError("Amount is too large for Stellar");
  return stroops;
}

/** Parses a Horizon balance, which may be zero. */
export function parseBalance(input: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(input);
  if (!match) throw new AmountError(`Unexpected balance: ${input}`);
  return BigInt(match[1]!) * SCALE + BigInt((match[2] ?? "").padEnd(7, "0"));
}

export function formatAmount(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const body = `${abs / SCALE}.${(abs % SCALE).toString().padStart(7, "0")}`;
  return negative ? `-${body}` : body;
}
