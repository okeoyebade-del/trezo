import { afterAll, beforeAll, expect, it } from "vitest";
import { FakeStellar } from "./fake-stellar.js";
import { propose, ready, setupTreasury, startHarness, type Harness } from "./harness.js";

let h: Harness & { gateway: FakeStellar };
beforeAll(async () => { h = await startHarness() as typeof h; });
afterAll(async () => { await h.stop(); });

it("never deadlocks or fails while everything happens at once", async () => {
  const s = await setupTreasury(h);
  const { env } = await ready(h, s);
  const open = await Promise.all([1, 2, 3, 4].map((n) => propose(h, s, s.signers[0], { amount: `${n}` })));
  const bad: string[] = [];
  const note = (r: { status: number; body: unknown }) => { if (r.status >= 500) bad.push(JSON.stringify(r.body)); };
  let flip = 1;
  const drift = setInterval(() => { flip = flip === 1 ? 0 : 1; h.gateway.edit(s.account, (a) => { a.signers.find((x) => x.key === s.signers[2]!.pk)!.weight = flip; }); }, 15);
  const work: Promise<unknown>[] = [];
  for (let round = 0; round < 12; round++) {
    for (const who of s.signers) {
      work.push(who.as("post", `/treasuries/${s.treasury}/sync`).then(note), who.as("post", `/envelopes/${env.id}/execute`).then(note), who.as("get", `/treasuries/${s.treasury}/proposals`).then(note));
      for (const p of open) work.push(who.as("put", `/proposals/${p.id}/decision`, { decision: (round + p.reference.length) % 2 ? "APPROVE" : "REJECT" }).then(note));
    }
    work.push(h.execution.reconcile(env.id).catch((e) => bad.push(`reconcile: ${e.message} ${e.cause?.message ?? ""}`)), s.admin.as("post", `/proposals/${open[round % 4]!.id}/cancel`, { reason: "x" }).then(note));
    if (round % 3 === 0) work.push(propose(h, s, s.signers[1], { amount: `${round + 10}` }).catch((e) => { if (/INTERNAL/.test(e.message)) bad.push(e.message); }));
  }
  await Promise.all(work);
  clearInterval(drift);
  expect(bad).toEqual([]);
  expect((await s.admin.as("get", `/organizations/${s.org}/audit/verify`).expect(200)).body.valid).toBe(true);
}, 120_000);
