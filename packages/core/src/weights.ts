import type { ProposalStatus } from "./states.js";

export interface Signer { key: string; weight: number }
export interface SignerConfig { threshold: number; signers: readonly Signer[] }
export interface Decision { signerKey: string; decision: "APPROVE" | "REJECT" }

export interface ApprovalProgress {
  approvedWeight: number;
  rejectedWeight: number;
  totalWeight: number;
  threshold: number;
  remainingWeight: number;
  approvals: number;
  rejections: number;
  status: Extract<ProposalStatus, "PENDING" | "APPROVED" | "REJECTED">;
}

function weightMap(config: SignerConfig): Map<string, number> {
  return new Map(config.signers.filter((s) => s.weight > 0).map((s) => [s.key, s.weight]));
}

/** Evaluates decisions against live on-chain weights. Former signers count for nothing. */
export function evaluateApprovals(decisions: readonly Decision[], config: SignerConfig): ApprovalProgress {
  if (config.threshold < 1) throw new Error("Threshold must be at least 1");
  const weights = weightMap(config);
  let approvedWeight = 0, rejectedWeight = 0, approvals = 0, rejections = 0;
  const seen = new Set<string>();
  for (const d of decisions) {
    const weight = weights.get(d.signerKey);
    if (weight === undefined || seen.has(d.signerKey)) continue;
    seen.add(d.signerKey);
    if (d.decision === "APPROVE") { approvedWeight += weight; approvals++; }
    else { rejectedWeight += weight; rejections++; }
  }
  const totalWeight = [...weights.values()].reduce((a, b) => a + b, 0);
  const status =
    approvedWeight >= config.threshold ? "APPROVED"
    : totalWeight - rejectedWeight < config.threshold ? "REJECTED"
    : "PENDING";
  return {
    approvedWeight, rejectedWeight, totalWeight, threshold: config.threshold,
    remainingWeight: Math.max(0, config.threshold - approvedWeight), approvals, rejections, status,
  };
}

export function signedWeight(signedKeys: Iterable<string>, config: SignerConfig): number {
  const weights = weightMap(config);
  let total = 0;
  for (const key of new Set(signedKeys)) total += weights.get(key) ?? 0;
  return total;
}

/**
 * Picks signatures that meet the threshold with none left over.
 * Stellar fails a transaction carrying unused signatures (TX_BAD_AUTH_EXTRA),
 * so attaching everything we hold is not safe. Returns null if short.
 */
export function selectSigners(signedKeys: Iterable<string>, config: SignerConfig): string[] | null {
  if (config.threshold < 1) throw new Error("Threshold must be at least 1");
  const weights = weightMap(config);
  const candidates = [...new Set(signedKeys)]
    .filter((key) => weights.has(key))
    .map((key) => ({ key, weight: weights.get(key)! }))
    .sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1));

  const chosen: Signer[] = [];
  let total = 0;
  for (const c of candidates) {
    if (total >= config.threshold) break;
    chosen.push(c);
    total += c.weight;
  }
  if (total < config.threshold) return null;

  // Drop anything the rest can cover, smallest first, until every one is needed.
  for (let i = chosen.length - 1; i >= 0; i--) {
    if (total - chosen[i]!.weight >= config.threshold) {
      total -= chosen[i]!.weight;
      chosen.splice(i, 1);
    }
  }
  return chosen.map((c) => c.key);
}
