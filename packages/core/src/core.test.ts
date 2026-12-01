import { describe, expect, it } from "vitest";
import * as core from "./index.js";

const cfg = (threshold: number, ...weights: number[]): core.SignerConfig => ({
  threshold, signers: weights.map((weight, i) => ({ key: `K${i}`, weight })),
});
const yes = (k: string) => ({ signerKey: k, decision: "APPROVE" as const });
const no = (k: string) => ({ signerKey: k, decision: "REJECT" as const });

describe("money", () => {
  it("parses exactly", () => {
    expect(core.parseAmount("1.5")).toBe(15_000_000n);
    expect(core.parseAmount("0.0000001")).toBe(1n);
    expect(core.parseAmount("922337203685.4775807")).toBe(9_223_372_036_854_775_807n);
    expect(core.formatAmount(1n)).toBe("0.0000001");
  });
  it.each(["0", "0.0", "-1", "1.00000001", "", "1e5", " 1", "NaN", "1,000", "922337203685.4775808", "+1", ".5"])(
    "rejects %j", (v) => expect(() => core.parseAmount(v)).toThrow(core.AmountError));
});

describe("approvals", () => {
  it("tracks 2-of-3", () => {
    expect(core.evaluateApprovals([], cfg(2, 1, 1, 1)).status).toBe("PENDING");
    expect(core.evaluateApprovals([yes("K0")], cfg(2, 1, 1, 1))).toMatchObject({ status: "PENDING", remainingWeight: 1 });
    expect(core.evaluateApprovals([yes("K0"), yes("K1")], cfg(2, 1, 1, 1)).status).toBe("APPROVED");
  });
  it("rejects only once the threshold is unreachable", () => {
    expect(core.evaluateApprovals([no("K0")], cfg(2, 1, 1, 1)).status).toBe("PENDING");
    expect(core.evaluateApprovals([no("K0"), no("K1")], cfg(2, 1, 1, 1)).status).toBe("REJECTED");
  });
  it("ignores removed signers, zero weights and repeats", () => {
    expect(core.evaluateApprovals([yes("GONE"), yes("K0"), yes("K0")], cfg(2, 1, 1)).approvedWeight).toBe(1);
    expect(core.evaluateApprovals([yes("K1")], cfg(2, 1, 0, 1)).approvedWeight).toBe(0);
  });
});

describe("signature selection", () => {
  it("returns null when short", () => {
    expect(core.selectSigners(["K0"], cfg(2, 1, 1, 1))).toBeNull();
    expect(core.selectSigners(["X", "Y"], cfg(2, 1, 1, 1))).toBeNull();
  });
  it("is always sufficient and never carries a spare, for every subset", () => {
    const configs = [cfg(2, 1, 1, 1), cfg(3, 1, 2, 3), cfg(5, 3, 2, 2, 2), cfg(6, 5, 4, 3, 2, 1), cfg(255, 200, 100, 55, 55), cfg(10, 4, 4, 3, 3, 3)];
    for (const c of configs) {
      for (let mask = 0; mask < 1 << c.signers.length; mask++) {
        const keys = c.signers.filter((_, i) => mask & (1 << i)).map((s) => s.key);
        const chosen = core.selectSigners(keys, c);
        if (core.signedWeight(keys, c) < c.threshold) { expect(chosen).toBeNull(); continue; }
        const total = core.signedWeight(chosen!, c);
        expect(total).toBeGreaterThanOrEqual(c.threshold);
        for (const k of chosen!) {
          expect(total - c.signers.find((s) => s.key === k)!.weight).toBeLessThan(c.threshold);
        }
      }
    }
  });
});

describe("treasury rules", () => {
  const good = (): core.AccountConfig => ({
    accountId: "M", thresholds: { low: 2, med: 2, high: 2 },
    signers: [{ key: "M", type: "ed25519_public_key", weight: 0 },
      ...["A", "B", "C"].map((key) => ({ key, type: "ed25519_public_key", weight: 1 }))],
  });
  it("accepts 2-of-3 with master disabled", () => expect(core.checkTreasuryRules(good())).toEqual([]));
  const broken: [string, (c: any) => void][] = [
    ["EQUAL_THRESHOLDS", (c) => { c.thresholds.low = 1; }],
    ["MASTER_DISABLED", (c) => { c.signers[0].weight = 1; }],
    ["MIN_THRESHOLD", (c) => { c.thresholds = { low: 1, med: 1, high: 1 }; }],
    ["REACHABLE", (c) => { c.thresholds = { low: 4, med: 4, high: 4 }; }],
    ["NO_SOLE_SIGNER", (c) => { c.signers[1].weight = 2; }],
    ["PLAIN_SIGNERS", (c) => { c.signers[1].type = "sha256_hash"; }],
  ];
  it.each(broken)("flags %s", (rule, mutate) => {
    const c = good(); mutate(c);
    expect(core.checkTreasuryRules(c).map((v) => v.rule)).toContain(rule);
  });
});

describe("proven dead", () => {
  const base = {
    envelope: { sequence: 11n, maxTime: 1000n }, foundOnLedger: false,
    account: { sequence: 10n, sequenceLedger: 50 }, network: { latestLedger: 60, latestLedgerClosedAt: 900n },
  };
  it("is alive while it could still land", () => expect(core.checkDead(base).dead).toBe(false));
  it("is alive at the exact max time", () =>
    expect(core.checkDead({ ...base, network: { ...base.network, latestLedgerClosedAt: 1000n } }).dead).toBe(false));
  it("expires on ledger time", () =>
    expect(core.checkDead({ ...base, network: { ...base.network, latestLedgerClosedAt: 1001n } })).toEqual({ dead: true, reason: "EXPIRED" }));
  it("dies when the sequence is used", () =>
    expect(core.checkDead({ ...base, account: { sequence: 11n, sequenceLedger: 59 } })).toEqual({ dead: true, reason: "SEQUENCE_CONSUMED" }));
  it("waits for Horizon to pass that ledger", () =>
    expect(core.checkDead({ ...base, account: { sequence: 11n, sequenceLedger: 60 } }).dead).toBe(false));
  it("is never dead if found", () =>
    expect(core.checkDead({ ...base, foundOnLedger: true, network: { latestLedger: 99, latestLedgerClosedAt: 5000n } }).dead).toBe(false));
});

describe("states", () => {
  it("keeps final states final", () => {
    for (const from of ["SUCCESSFUL", "FAILED", "STALE", "VOID"] as const)
      for (const to of core.ENVELOPE_STATES) expect(() => core.assertEnvelopeTransition(from, to)).toThrow();
    for (const from of ["REJECTED", "CANCELLED"] as const)
      for (const to of core.PROPOSAL_STATUSES) expect(() => core.assertProposalTransition(from, to)).toThrow();
  });
  it("never voids a submitted envelope", () => expect(() => core.assertEnvelopeTransition("SUBMITTED", "VOID")).toThrow());
  it("shows success only from the ledger", () => {
    for (const p of core.PROPOSAL_STATUSES) for (const e of [null, ...core.ENVELOPE_STATES]) {
      expect(core.displayStatus(p, e) === "SUCCESSFUL").toBe(e === "SUCCESSFUL");
    }
  });
});

describe("content encoding", () => {
  const c = { id: "1", treasury: "T", recipient: "R", assetCode: "XLM", assetIssuer: null, amountStroops: 5n, purpose: "a" };
  it("changes with every field", () => {
    const variants = [c, { ...c, id: "2" }, { ...c, treasury: "U" }, { ...c, recipient: "S" }, { ...c, assetCode: "USD" },
      { ...c, assetIssuer: "I" }, { ...c, amountStroops: 6n }, { ...c, purpose: 'a","' }];
    expect(new Set(variants.map(core.encodeProposalContent)).size).toBe(variants.length);
  });
});
