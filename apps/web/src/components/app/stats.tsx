"use client";
import { ArrowUpRight, Users } from "lucide-react";
import { animate, motion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { amount, headline } from "@/lib/format";
import { useNow } from "@/lib/now";
import { useAudit, useTransactions } from "@/lib/queries";
import { useWorkspace } from "./context";

const DAYS = 40;
function perDay(stamps: string[], today: number): number[] {
  const out = new Array<number>(DAYS).fill(0);
  for (const s of stamps) { const i = DAYS - 1 - (today - Math.floor(Date.parse(s) / 86_400_000)); if (i >= 0 && i < DAYS) out[i]!++; }
  return out;
}

function Chart({ data, kind, label }: { data: number[]; kind: "dots" | "bars"; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const max = Math.max(1, ...data);
    const draw = (t: number) => {
      const r = devicePixelRatio || 1, w = canvas.clientWidth, h = 42;
      canvas.width = w * r; canvas.height = h * r;
      const g = canvas.getContext("2d");
      if (!g) return;
      g.scale(r, r);
      const step = w / data.length;
      data.forEach((v, i) => {
        const on = Math.max(0, Math.min(1, t * 1.6 - (i / data.length) * 0.6));
        g.globalAlpha = Math.min(1, (i + 1) / 4, (data.length - i + 2) / 4);
        if (kind === "dots") {
          const count = v === 0 ? 1 : Math.max(2, Math.ceil((v / max) * 4.4));
          for (let k = 0; k < count * on; k++) { g.fillStyle = v === 0 ? "#dcdce0" : "#f2600c"; g.beginPath(); g.arc(i * step + step / 2, h - 4 - k * 9, Math.min(2.7, step * 0.28), 0, 7); g.fill(); }
        } else {
          const height = (v === 0 ? 9 : 14 + (v / max) * 27) * on;
          g.fillStyle = v === 0 ? "#cfcfd4" : "#3a5cf0"; g.fillRect(i * step + step / 2 - 1.2, h - height, 2.4, height);
        }
      });
    };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const run = animate(0, 1, { duration: still ? 0 : 1.1, ease: "easeOut", onUpdate: draw, onComplete: () => draw(1) });
    const resize = () => draw(1);
    addEventListener("resize", resize);
    return () => { run.stop(); removeEventListener("resize", resize); };
  }, [data, kind]);
  return <canvas ref={ref} role="img" aria-label={label} />;
}

const rise = (i: number) => ({ initial: { opacity: 0, y: 22 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, delay: i * 0.08, ease: [0.22, 1, 0.36, 1] as const } });

export function Stats() {
  const { treasury, orgId } = useWorkspace(), tx = useTransactions(treasury?.id), audit = useAudit(orgId);
  const now = useNow(), today = Math.floor(now.getTime() / 86_400_000);
  const paid = useMemo(() => (tx.data ?? []).filter((t) => t.displayStatus === "SUCCESSFUL"), [tx.data]);
  const failed = (tx.data ?? []).filter((t) => t.displayStatus === "FAILED").length;
  const month = paid.filter((t) => { const d = new Date(t.submittedAt ?? t.proposal.createdAt); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
  // Summed in stroops, never as floats.
  const monthXlm = month.filter((t) => t.proposal.assetIssuer === null).reduce((s, t) => s + BigInt(t.proposal.amount.replace(".", "")), 0n).toString().padStart(8, "0");
  const total = `${monthXlm.slice(0, -7)}.${monthXlm.slice(-7)}`;
  const activity = useMemo(() => perDay((audit.data ?? []).map((e) => e.at), today), [audit.data, today]);
  const payments = useMemo(() => perDay(paid.map((t) => t.submittedAt ?? t.proposal.createdAt), today), [paid, today]);
  const xlm = treasury?.balances.find((b) => b.issuer === null);
  const [whole, cents] = headline(xlm?.balance ?? "0");
  const [paidWhole, paidCents] = headline(total);
  const sent = paid.length + failed, share = sent ? Math.round((paid.length / sent) * 100) : 0;
  const active = treasury?.signers.filter((s) => s.active) ?? [];
  return (
    <div className="stats">
      <motion.section className="stat" {...rise(0)}><div className="t"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="8" width="20" height="14" rx="4" fill="#f9470c" /><rect x="5" y="2" width="14" height="4" rx="2" fill="#f9470c" /><circle cx="12" cy="15" r="3" fill="#fff" /></svg><span>Treasury balance</span><em className="tag" style={{ fontStyle: "normal" }}><Users className="i" />{active.every((s) => s.weight === 1) ? `${treasury?.thresholds.med ?? 0} of ${active.length}` : `Weight ${treasury?.thresholds.med ?? 0}`}</em></div><div className="n">{whole}<small>.{cents} XLM</small></div><div className="d">{treasury && treasury.balances.length > 1 ? `And ${treasury.balances.filter((b) => b.issuer !== null).map((b) => `${amount(b.balance)} ${b.code}`).join(", ")}` : "Total balance"}</div><div className="c"><Chart data={activity} kind="dots" label={`Treasury activity per day over the last ${DAYS} days`} /></div></motion.section>
      <motion.section className="stat" {...rise(1)}><div className="t"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" fill="none" stroke="#2f55f5" strokeWidth="2.6" /><rect x="3" y="4" width="18" height="6" rx="2" fill="#2f55f5" /><path d="M8 2v4M16 2v4" stroke="#2f55f5" strokeWidth="2.6" strokeLinecap="round" /></svg><span>Paid this month</span></div><div className="n">{paidWhole}<small>.{paidCents} XLM</small></div><div className="d"><b style={{ color: "#12833c" }}>{month.length} {month.length === 1 ? "payment" : "payments"}</b> &nbsp;confirmed</div><div className="c"><Chart data={payments} kind="bars" label={`Confirmed payments per day over the last ${DAYS} days`} /></div></motion.section>
      <motion.section className="stat" {...rise(2)}><div className="t"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="3" width="22" height="18" rx="4" fill="#17a34a" /><rect x="1" y="8" width="22" height="2.5" fill="#fff" /><rect x="14" y="14" width="5" height="3" rx="1.5" fill="#fff" /></svg><span>Confirmed on Stellar</span>{treasury && <a className="rnd" href={treasury.inspect.explorer} target="_blank" rel="noreferrer" aria-label="Open on Stellar Expert"><ArrowUpRight className="i" /></a>}</div><div className="n">{paid.length} <small>of {sent}</small></div><div className="d">{sent ? <><b>{share}%</b> &nbsp;of sent payments</> : "No payments sent yet"}</div><div className="pb">{sent > 0 && <motion.i initial={{ width: "4%" }} animate={{ width: `${Math.max(5, share)}%` }} transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }} />}</div></motion.section>
    </div>
  );
}
