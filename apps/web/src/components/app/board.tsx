"use client";
import { Calendar, CircleCheck, CircleX, Inbox, PenLine } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { amount, day, ledgerNumber } from "@/lib/format";
import { SIGNING, SLOT, STOPPED, chip, failure, needsViewer } from "@/lib/status";
import type { Proposal } from "@/lib/types";
import { useWorkspace } from "./context";
import { Frame } from "./frame";

const COLUMNS = [
  { name: "Needs Approval", icon: Inbox, has: (p: Proposal) => p.displayStatus === "PENDING_APPROVAL" },
  { name: "Signing", icon: PenLine, has: (p: Proposal) => SIGNING.includes(p.displayStatus) },
  { name: "Paid", icon: CircleCheck, has: (p: Proposal) => p.displayStatus === "SUCCESSFUL" },
  { name: "Stopped", icon: CircleX, has: (p: Proposal) => STOPPED.includes(p.displayStatus) },
];

function Card({ p, onOpen }: { p: Proposal; onOpen: () => void }) {
  const [label, tone] = chip(p);
  const signing = p.displayStatus === "COLLECTING_SIGNATURES" || p.displayStatus === "READY_TO_EXECUTE";
  const bar = signing || p.displayStatus === "PENDING_APPROVAL" || p.displayStatus === "APPROVED_QUEUED";
  const have = signing ? p.execution?.signedWeight ?? 0 : p.approval.approvedWeight, need = p.approval.threshold;
  const color = signing ? "#7c3aed" : "#f2600c";
  const note = bar ? `${Math.min(have, need)} of ${need} ${signing ? "signed" : "approved"}`
    : p.displayStatus === "SUCCESSFUL" ? p.outsideWorkflow ? "Outside Trezo" : `Ledger ${ledgerNumber(p.execution?.ledger ?? 0)}`
    : p.displayStatus === "SUBMITTED" ? "Waiting for a ledger" : p.displayStatus === "FAILED" ? failure(p) : p.displayStatus === "REJECTED" ? "By signers" : p.closeReason ?? "Stopped";
  return (
    <motion.button layout layoutId={p.id} className="pc" onClick={onOpen} data-id={p.reference} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
      <span className="a">{signing ? <PenLine className="i" /> : p.displayStatus === "SUCCESSFUL" ? <CircleCheck className="i" /> : STOPPED.includes(p.displayStatus) ? <CircleX className="i" /> : <Inbox className="i" />}<span>{p.reference}</span><em className={`ch ${tone}`} style={{ fontStyle: "normal" }}>{label}</em></span>
      <div className="x">{p.purpose}</div><div className="m">{amount(p.amount)} <small>{p.assetCode}</small></div>
      {bar && <div className="sl"><i style={{ width: `${Math.max(4, Math.min(100, (have / need) * 100))}%`, background: color, color }} /></div>}
      <div className="f"><span><Calendar className="i" />{day(p.createdAt)}</span><em title={note}>{note}</em></div>
    </motion.button>
  );
}

export function Board() {
  const { proposals, search, filter, open, create, canPropose } = useWorkspace();
  const busy = proposals.some((p) => SLOT.includes(p.displayStatus));
  const shown = proposals.filter((p) => (!search || `${p.purpose} ${p.reference} ${p.amount} ${p.recipient} ${p.execution?.txHash ?? ""}`.toLowerCase().includes(search))
    && (filter === "you" ? needsViewer(p, busy) : filter === "signing" ? SIGNING.includes(p.displayStatus) : filter === "paid" ? p.displayStatus === "SUCCESSFUL" : true));
  return (
    <Frame><div className="board">{COLUMNS.map((c, i) => {
      const list = shown.filter(c.has);
      return <section className="col" key={c.name} aria-label={c.name}><header><c.icon className="i" /><b>{c.name}</b><em>{list.length}</em></header>
        <AnimatePresence mode="popLayout" initial={false}>{list.map((p) => <Card key={p.id} p={p} onOpen={() => open(p.id)} />)}</AnimatePresence>
        {list.length === 0 && <div className="none">{search || filter ? "Nothing matches" : i === 0 ? "No proposals waiting" : i === 1 ? "Nothing being signed" : i === 2 ? "No payments yet" : "Nothing stopped"}</div>}
        {i === 0 && canPropose && <button className="more" onClick={() => create()}>+ New proposal</button>}</section>;
    })}</div></Frame>
  );
}
