export interface AccountSigner { key: string; type: string; weight: number }
export interface AccountConfig {
  accountId: string;
  thresholds: { low: number; med: number; high: number };
  signers: readonly AccountSigner[];
}

export const MAX_SIGNERS = 20;

export interface RuleViolation { rule: string; message: string }

/** Rules an account must meet on-chain before Trezo will treat it as a treasury. */
export function checkTreasuryRules(config: AccountConfig): RuleViolation[] {
  const out: RuleViolation[] = [];
  const { low, med, high } = config.thresholds;
  const master = config.signers.find((s) => s.key === config.accountId)?.weight ?? 0;
  const active = config.signers.filter((s) => s.weight > 0 && s.key !== config.accountId);
  const total = active.reduce((sum, s) => sum + s.weight, 0);

  if (low !== med || med !== high) {
    out.push({ rule: "EQUAL_THRESHOLDS", message: "Low, medium and high thresholds must be equal" });
  }
  if (med < 2) out.push({ rule: "MIN_THRESHOLD", message: "Threshold must be at least 2" });
  if (master !== 0) out.push({ rule: "MASTER_DISABLED", message: "The master key must have weight 0" });
  if (active.some((s) => s.type !== "ed25519_public_key")) {
    out.push({ rule: "PLAIN_SIGNERS", message: "Only ordinary public-key signers are supported" });
  }
  if (active.length > MAX_SIGNERS) {
    out.push({ rule: "MAX_SIGNERS", message: `At most ${MAX_SIGNERS} signers are supported` });
  }
  if (total < Math.max(low, med, high)) {
    out.push({ rule: "REACHABLE", message: "Signers cannot reach the threshold" });
  }
  if (active.some((s) => s.weight >= Math.min(low, med, high))) {
    out.push({ rule: "NO_SOLE_SIGNER", message: "One signer alone must not reach the threshold" });
  }
  return out;
}
