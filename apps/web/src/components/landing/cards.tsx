"use client";
import { ArrowUpRight, BookOpen, Check, Clock, Globe, Info, LockKeyhole, Nfc, Palette, PenLine, Server, Users } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { Mark, Ring } from "../bits";
import { TiltCard } from "./motion";

const STEPS = [
  { name: "Approve", filled: 1, text: "1 of 2 approvals", note: "24h left", icon: Clock, line: "Waiting for one more signer", color: "#8a5a00", ring: "#ff5c00" },
  { name: "Sign", filled: 1, text: "1 of 2 signatures", note: "21h left", icon: PenLine, line: "Approved, no money has moved", color: "#b54200", ring: "#ff5c00" },
  { name: "Paid", filled: 2, text: "Ledger 6,006,102", note: "Final", icon: Check, line: "Confirmed by Stellar", color: "#0a8a43", ring: "#0a8a43" },
] as const;

function StepsCard() {
  const calm = useReducedMotion();
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (calm) return;
    const timer = setInterval(() => setAt((n) => (n + 1) % STEPS.length), 2800);
    return () => clearInterval(timer);
  }, [calm, at]);
  const step = STEPS[at]!;
  return (
    <TiltCard className="c1" index={0}>
      <div className="in p1 panel"><div className="ghosts two" /><div className="ghosts" />
        <div className="who"><span className="av" style={{ background: "linear-gradient(140deg,#5b7bd5,#1f2a56)" }}>A</span><div><b>Server hosting</b><small>Proposal 0007</small></div><em><s>120</s>.00 XLM</em></div>
        <div className="seg" role="group" aria-label="Payment step"><u style={{ transform: `translateX(${at * 100}%)` }} />{STEPS.map((s, i) => <button key={s.name} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{s.name}</button>)}</div>
        <div className="slot"><Ring total={2} filled={step.filled} color={step.ring} base="#d5d2cd" width={6} /><span>{step.text}</span><small>{step.note}</small></div>
        <motion.div key={at} className="ok" style={{ color: step.color }} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}><step.icon className="i" />{step.line}</motion.div>
      </div>
    </TiltCard>
  );
}

const PAYMENTS = [
  { name: "Domain renewal", amount: "-12.00", color: "#ff4a1c", icon: Globe }, { name: "Server hosting", amount: "-120.00", color: "#1db954", icon: Server },
  { name: "Design retainer", amount: "-45.00", color: "#c026d3", icon: Palette }, { name: "Community grant", amount: "-60.00", color: "#2563eb", icon: Users }, { name: "Bookkeeping", amount: "-30.00", color: "#f59e0b", icon: BookOpen },
];

function FeedCard() {
  const calm = useReducedMotion();
  const [head, setHead] = useState(2);
  useEffect(() => {
    if (calm) return;
    const timer = setInterval(() => setHead((n) => n + 1), 2400);
    return () => clearInterval(timer);
  }, [calm]);
  const rows = [0, 1, 2, 3].map((back) => head - back).filter((n) => n >= 0);
  return (
    <TiltCard className="c2" index={1}>
      <div className="in p2 panel"><label>BALANCE</label><div className="big">9,984<s>.34</s></div>
        <div className="acts"><span><i><ArrowUpRight className="i" /></i>Propose</span><span><i><PenLine className="i" /></i>Sign</span><span><i><Info className="i" /></i>Details</span></div>
        <div className="feed">{rows.map((n, back) => {
          const p = PAYMENTS[n % PAYMENTS.length]!;
          return <motion.div key={n} className="r" initial={{ y: 50, opacity: 0 }} animate={{ y: -14 - back * 50, opacity: back > 2 ? 0 : 1 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}><i style={{ background: p.color }}><p.icon className="i" /></i><div>{p.name}<small>Just now</small></div><em>{p.amount}</em></motion.div>;
        })}</div>
      </div>
    </TiltCard>
  );
}

export function HeroCards() {
  return (
    <div className="cards">
      <StepsCard /><FeedCard />
      <TiltCard className="c3" index={2}><Ring className="in ringbig" total={3} filled={2} color="#fff" base="rgba(255,255,255,.32)" width={3.6} /><div className="in p3"><p>No one moves the money alone. Not the founder, not the treasurer, and not Trezo.</p><span><Mark color="#fff" />2 of 3 signers, every payment</span></div></TiltCard>
      <TiltCard className="c4" index={3}><div className="in p4"><div className="row"><Nfc className="i" /><LockKeyhole className="i" /></div><div className="chip"><i /></div><div className="ft"><div>•••• QEAM<small>Main treasury · 2 of 3</small></div><Mark /></div></div></TiltCard>
    </div>
  );
}
