"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { decodeEnvelope, findMismatches, TESTNET_PASSPHRASE } from "@trezo/stellar";
import { parseAmount } from "@trezo/core";
import { Check, CircleCheck, CircleMinus, CircleX, Clock, TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, errorText } from "@/lib/api";
import { amount, dateTime, groups, ledgerNumber, timeLeft } from "@/lib/format";
import { useNow } from "@/lib/now";
import { getEnvelope, useAction, useAudit, useProposal } from "@/lib/queries";
import { SLOT, chip, eventLine, failure } from "@/lib/status";
import type { EnvelopeView, Proposal } from "@/lib/types";
import { wallet } from "@/lib/wallet";
import { Avatar, Ring } from "../bits";
import { useToast } from "../providers";
import { useWorkspace } from "./context";
import { Failed, Loading } from "./session";

export function Drawer({ openId, creating, onClose }: { openId: string | null; creating: Partial<Proposal> | null; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null), on = Boolean(openId || creating);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!on) return;
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close.current();
      if (e.key !== "Tab" || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled]),a[href],input,select,textarea")];
      if (f.length === 0) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1)!.focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0]!.focus(); }
    };
    addEventListener("keydown", key);
    return () => { removeEventListener("keydown", key); before?.focus?.({ preventScroll: true }); };
  }, [on]);
  return (
    <AnimatePresence>{on && (
      <motion.div key="shade" className="shade on" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
    )}{on && (
      <motion.section key="panel" ref={panel} className="drawer on" role="dialog" aria-modal="true" aria-label={creating ? "New proposal" : "Payment"} tabIndex={-1} initial={{ x: "106%" }} animate={{ x: 0 }} exit={{ x: "106%" }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
        {creating ? <Create prefill={creating} onClose={onClose} /> : openId ? <Detail key={openId} id={openId} onClose={onClose} /> : null}
      </motion.section>
    )}</AnimatePresence>
  );
}

const Close = ({ onClick, label = "Close" }: { onClick: () => void; label?: string }) => <button className="sq" onClick={onClick} aria-label={label}><X className="i" /></button>;

function money(p: Proposal): { bg: string; ink: string; icon: ReactNode; text: string } {
  if (p.moneyMoved === "YES") return { bg: "#e3f8e9", ink: "#127a39", icon: <CircleCheck className="i" />, text: `${amount(p.amount)} ${p.assetCode} paid on Stellar` };
  if (p.moneyMoved === "UNKNOWN") return { bg: "#fff2c9", ink: "#704800", icon: <Clock className="i" />, text: "Result not known yet" };
  if (p.displayStatus === "FAILED") return { bg: "#ffe5e3", ink: "#bb2417", icon: <CircleX className="i" />, text: `Payment not made. ${failure(p)}. The fee was charged.` };
  return { bg: "#f3f3f6", ink: "#4d4d55", icon: <CircleMinus className="i" />, text: "No money has moved" };
}

type Mode = "view" | "review" | "reject" | "cancel";

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const now = useNow(), w = useWorkspace(), toast = useToast(), query = useProposal(id), history = useAudit(w.orgId, id);
  const [mode, setMode] = useState<Mode>("view"), [reason, setReason] = useState("");
  const fail = (e: unknown) => toast(errorText(e));
  const decide = useAction((decision: "APPROVE" | "REJECT") => api.put<Proposal>(`/proposals/${id}/decision`, { decision, ...(decision === "REJECT" && reason.trim() ? { reason: reason.trim() } : {}) }), { onError: fail, onSuccess: (p, d) => { setMode("view"); setReason(""); toast(d === "REJECT" ? "You rejected this payment" : p.proposalStatus === "APPROVED" ? "Approved. No money has moved." : "You approved. More approvals are needed."); } });
  const cancel = useAction(() => api.post(`/proposals/${id}/cancel`, { reason: reason.trim() }), { onError: fail, onSuccess: () => { setMode("view"); setReason(""); toast("Cancelled. Any signatures were destroyed."); } });
  const start = useAction(() => api.post<EnvelopeView>(`/proposals/${id}/envelope`), { onError: fail, onSuccess: () => setMode("review") });
  const execute = useAction((envelope: string) => api.post<EnvelopeView>(`/envelopes/${envelope}/execute`), { onError: fail, onSuccess: () => toast("Sent to Stellar. Waiting for the ledger.") });

  const treasuryId = w.treasury?.id;
  // Announce the ledger's answer once, when it arrives while the panel is open.
  const client = useQueryClient(), last = useRef<string | null>(null), status = query.data?.displayStatus;
  useEffect(() => {
    if (last.current === "SUBMITTED" && status === "SUCCESSFUL") toast("Paid on Stellar");
    if (last.current === "SUBMITTED" && status === "FAILED") toast("Stellar failed the payment");
    // A ledger result changes balances, totals and history everywhere.
    if (last.current === "SUBMITTED" && status !== "SUBMITTED") { void client.invalidateQueries(); if (treasuryId) void api.post(`/treasuries/${treasuryId}/sync`).then(() => client.invalidateQueries()).catch(() => undefined); }
    if (status) last.current = status;
  }, [status, toast, client, treasuryId]);

  const p = query.data;
  if (query.isError && !p) return <><div className="dh"><span>Payment</span><Close onClick={onClose} /></div><Failed error={query.error} retry={() => query.refetch()} /></>;
  if (!p) return <><div className="dh"><span>Payment</span><Close onClick={onClose} /></div><Loading /></>;
  const envelope = p.execution;
  if (mode === "review" && envelope) return <Review proposal={p} envelopeId={envelope.id} onBack={() => setMode("view")} onSigned={() => { setMode("view"); toast("Signed"); }} />;

  const [label, tone] = chip(p), m = money(p), need = p.approval.threshold, paid = p.displayStatus === "SUCCESSFUL", failed = p.displayStatus === "FAILED";
  const stopped = p.displayStatus === "REJECTED" || p.displayStatus === "CANCELLED";
  const blocker = w.proposals.find((x) => x.id !== p.id && SLOT.includes(x.displayStatus));
  const active = envelope && ["COLLECTING", "READY", "SUBMITTED", "SUCCESSFUL", "FAILED"].includes(envelope.state) ? envelope : null;
  const signed = active?.signedWeight ?? 0;
  const open = p.displayStatus === "PENDING_APPROVAL" || p.displayStatus === "APPROVED_QUEUED" || p.displayStatus === "COLLECTING_SIGNATURES" || p.displayStatus === "READY_TO_EXECUTE";
  const mayCancel = open && (w.org.access.role === "ADMIN" || p.creator?.publicKey === w.me.publicKey);
  const busy = decide.isPending || start.isPending || execute.isPending || cancel.isPending;
  const mySign = p.viewer.isSigner && !p.viewer.signed && p.viewer.decision !== "REJECT";

  let actions: ReactNode = null;
  if (mode === "reject") actions = <><button className="add w s" onClick={() => setMode("view")}>Back</button><button className="add k" disabled={busy} onClick={() => decide.mutate("REJECT")}>Reject payment</button></>;
  else if (mode === "cancel") actions = <><button className="add w s" onClick={() => setMode("view")}>Keep it</button><button className="add k" disabled={busy || !reason.trim()} onClick={() => cancel.mutate(undefined)}>Cancel proposal</button></>;
  else if (p.displayStatus === "PENDING_APPROVAL" && p.viewer.isSigner) actions = <>{p.viewer.decision !== "REJECT" && <button className="add w s" disabled={busy} onClick={() => setMode("reject")}>Reject</button>}{p.viewer.decision !== "APPROVE" && <button className="add" disabled={busy} onClick={() => decide.mutate("APPROVE")}>{decide.isPending ? "Approving…" : p.viewer.decision === "REJECT" ? "Approve instead" : "Approve"}</button>}</>;
  else if (p.displayStatus === "APPROVED_QUEUED" && p.viewer.isSigner) actions = <button className="add" disabled={busy || Boolean(blocker)} onClick={() => start.mutate(undefined)}>{blocker ? `Waiting for ${blocker.reference}` : start.isPending ? "Preparing…" : envelope?.state === "STALE" ? "Sign again" : "Start signing"}</button>;
  else if (p.displayStatus === "COLLECTING_SIGNATURES" && mySign) actions = <button className="add" onClick={() => setMode("review")}>Review and sign</button>;
  else if (p.displayStatus === "READY_TO_EXECUTE" && p.viewer.isSigner) actions = <>{mySign && <button className="add w s" onClick={() => setMode("review")}>Sign too</button>}<button className="add" disabled={busy} onClick={() => execute.mutate(envelope!.id)}>{execute.isPending ? "Sending…" : "Execute payment"}</button></>;
  else if (failed && w.canPropose) actions = <button className="add k" onClick={() => { onClose(); w.create(p); }}>Duplicate as new proposal</button>;
  else if (envelope?.explorerUrl) actions = <a className="add k" href={envelope.explorerUrl} target="_blank" rel="noreferrer">Check on Stellar</a>;

  const people = new Map<string, { decision?: string; signed?: boolean }>();
  for (const s of w.treasury?.signers ?? []) if (s.active) people.set(s.publicKey, {});
  for (const d of p.approval.decisions ?? []) people.set(d.signerKey, { ...people.get(d.signerKey), decision: d.decision });
  for (const s of envelope?.signedBy ?? []) if (!s.discarded) people.set(s.key, { ...people.get(s.key), signed: true });

  return (
    <>
      <div className="dh"><span>{p.reference}</span><em className={`ch ${tone}`} style={{ fontStyle: "normal" }}>{label}</em><Close onClick={onClose} /></div>
      <div className="db">
        <div><div className="amt">{amount(p.amount)} <small>{p.assetCode}</small></div><div style={{ marginTop: 10, color: "var(--mid)", overflowWrap: "anywhere" }}>{p.purpose}</div></div>
        {p.outsideWorkflow && <div className="money" style={{ background: "#fff2c9", color: "#704800" }}><TriangleAlert className="i" />Signers sent this transaction outside Trezo</div>}
        <div className="rails">
          <div className="rail"><Ring className="q" total={need} filled={Math.min(need, p.approval.approvedWeight)} color="#f2600c" /><b>Trezo approval</b>{p.displayStatus === "REJECTED" ? "Rejected" : `${Math.min(need, p.approval.approvedWeight)} of ${need} approved`}{p.displayStatus === "PENDING_APPROVAL" && p.approval.remainingWeight > 0 && `, ${p.approval.remainingWeight} more needed`}</div>
          <div className="rail" style={paid ? { background: "#f2fbf5", borderColor: "#bfe8cd" } : undefined}><Ring className="q" total={need} filled={paid || failed ? need : Math.min(need, signed)} color={paid ? "#15a34a" : failed ? "#d92d20" : "#f2600c"} /><b>Stellar execution</b>
            {paid ? `Paid in ledger ${ledgerNumber(envelope!.ledger!)}` : failed ? `Failed in ledger ${ledgerNumber(envelope!.ledger!)}` : p.displayStatus === "SUBMITTED" ? "Waiting for a ledger" : stopped ? "Will not execute" : active ? `${Math.min(need, signed)} of ${need} signed, ${timeLeft(active.maxTime, now.getTime())}` : envelope?.state === "STALE" ? "Signatures expired" : blocker && p.displayStatus === "APPROVED_QUEUED" ? `After ${blocker.reference}` : "Not started"}</div>
        </div>
        <div className="money" role="status" style={{ background: m.bg, color: m.ink }}>{m.icon}{m.text}</div>
        {(mode === "reject" || mode === "cancel") && <label className="field">{mode === "reject" ? "Reason (optional)" : "Why cancel it?"}<textarea id="reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
        {p.closeReason && <div className="kv"><span>Closed because</span><b>{p.closeReason}</b></div>}
        <div><div className="cap">Recipient</div><div className="full">{groups(p.recipient)}</div></div>
        <div className="people">{[...people].map(([key, s]) => {
          const name = w.nameOf(key), [text, t] = s.signed ? ["Signed", "o"] : s.decision === "REJECT" ? ["Rejected", "r"] : s.decision === "APPROVE" ? ["Approved", "b"] : paid || failed || stopped ? ["Not needed", "n"] : ["Waiting", "n"];
          return <div key={key}><Avatar small id={key} name={w.fullName(key)} /><b>{name}</b><span className={`ch ${t}`}>{text}</span></div>;
        })}</div>
        <div>
          {p.assetIssuer && <div className="kv"><span>Issuer</span><b><code>{p.assetIssuer}</code></b></div>}
          <div className="kv"><span>Proposed by</span><b>{p.creator ? w.nameOf(p.creator.publicKey) : "Unknown"}, {dateTime(p.createdAt)}</b></div>
          <div className="kv"><span>Proposal ID</span><b><code>{p.id}</code></b></div>
          {envelope && <div className="kv"><span>Transaction</span><b>{envelope.explorerUrl ? <a className="lk" href={envelope.explorerUrl} target="_blank" rel="noreferrer"><code>{envelope.txHash}</code></a> : <code>{envelope.txHash}</code>}</b></div>}
        </div>
        <div><div className="cap">History</div><ol className="tl">{(history.data ?? []).map((e) => <li key={e.seq} className={e.source === "CHAIN" ? "c" : ""}><span>{[eventLine(e.type, e.actor ? w.nameOf(e.actor) : null).who, eventLine(e.type, null).text].filter(Boolean).join(" ")}{typeof e.data.reason === "string" && e.data.reason ? `: ${e.data.reason}` : ""}</span><small>{dateTime(e.at)}</small></li>)}</ol></div>
        {mayCancel && mode === "view" && <button className="lk" style={{ alignSelf: "flex-start" }} onClick={() => setMode("cancel")}>Cancel this proposal</button>}
      </div>
      {actions && <div className="act">{actions}</div>}
    </>
  );
}

/** Decodes the exact bytes the wallet will sign and shows those, not the server's description of them. */
function Review({ proposal: p, envelopeId, onBack, onSigned }: { proposal: Proposal; envelopeId: string; onBack: () => void; onSigned: () => void }) {
  const w = useWorkspace(), [error, setError] = useState<string | null>(null);
  const envelope = useQuery({ queryKey: ["review", envelopeId], queryFn: () => getEnvelope(envelopeId), staleTime: Infinity, gcTime: 0, retry: false });
  const sign = useAction(async (e: EnvelopeView) => {
    const signedXdr = await wallet.sign(e.unsignedXdr, w.me.publicKey);
    return api.post(`/envelopes/${e.id}/signatures`, { signedXdr });
  }, { onSuccess: onSigned, onError: (e) => setError(errorText(e)) });

  const head = <div className="dh"><span>Check before signing</span><Close onClick={onBack} label="Back" /></div>;
  if (envelope.isError) return <>{head}<Failed error={envelope.error} retry={() => envelope.refetch()} /></>;
  if (!envelope.data || !w.treasury) return <>{head}<Loading /></>;

  let bad: string[] = [], d: ReturnType<typeof decodeEnvelope> | null = null;
  try {
    d = decodeEnvelope(envelope.data.unsignedXdr);
    bad = findMismatches(envelope.data.unsignedXdr, envelope.data.txHash, envelope.data.maxTime, { id: p.id, treasury: w.treasury.accountId, recipient: p.recipient, assetCode: p.assetCode, assetIssuer: p.assetIssuer, amountStroops: parseAmount(p.amount), purpose: p.purpose });
    if (envelope.data.networkPassphrase !== TESTNET_PASSPHRASE) bad.push("network");
    if (envelope.data.proposalId !== p.id) bad.push("proposal");
  } catch { bad = ["the whole transaction"]; }
  const op = d?.operations[0];
  const rows: [string, string][] = d && op ? [["Pay", `${amount(op.amount ?? "0")} ${op.assetCode ?? ""}`], ["From", `${w.treasury.name}, ${d.source.slice(0, 6)}…${d.source.slice(-4)}`], ["Purpose", bad.length ? p.purpose : `${p.purpose} (matches memo)`], ["Operations", d.operations.length === 1 ? "One payment" : `${d.operations.length} operations`], ["Expires", d.maxTime ? dateTime(new Date(Number(d.maxTime) * 1000).toISOString()) : "Never"], ["Network", "Stellar Testnet"]] : [];
  return (
    <>{head}
      <div className="db">
        <div><div className="amt" style={{ fontSize: 30, letterSpacing: "-.04em", fontWeight: 600 }}>{bad.length ? "Do not sign this" : "Is this right?"}</div><p style={{ color: "var(--mid)", margin: "8px 0 0" }}>{bad.length ? `The transaction does not match the proposal: ${bad.join(", ")}.` : "Your browser decoded the transaction and compared it with the proposal."}</p></div>
        <div>{rows.map(([k, v]) => <div className="kv" key={k}><span>{k}</span><b style={{ display: "flex", gap: 8, alignItems: "center" }}>{v}{bad.length === 0 && <Check className="i" style={{ color: "#a84300" }} />}</b></div>)}{op?.destination && <div className="kv" style={{ display: "block" }}><span>To</span><div className="full">{groups(op.destination)}</div></div>}<div className="kv" style={{ display: "block" }}><span>Transaction hash</span><div className="full">{d?.hash}</div></div></div>
        <div className="money" role={bad.length ? "alert" : undefined} style={bad.length ? { background: "#ffe5e3", color: "#bb2417" } : { background: "#fff2c9", color: "#704800" }}><TriangleAlert className="i" />{bad.length ? "Someone may have changed this transaction. Tell your team before signing anything." : "If your wallet shows anything different, decline."}</div>
        {error && <div className="err" role="alert">{error}</div>}
      </div>
      <div className="act"><button className="add w s" onClick={onBack}>Not now</button><button className="add" disabled={bad.length > 0 || sign.isPending} onClick={() => { setError(null); sign.mutate(envelope.data!); }}>{sign.isPending ? "Waiting for your wallet…" : "Sign in Freighter"}</button></div>
    </>
  );
}

function Create({ prefill, onClose }: { prefill: Partial<Proposal>; onClose: () => void }) {
  const w = useWorkspace(), toast = useToast(), balances = w.treasury?.balances ?? [];
  const find = () => Math.max(0, balances.findIndex((b) => b.code === (prefill.assetCode ?? "XLM") && b.issuer === (prefill.assetIssuer ?? null)));
  const [form, setForm] = useState({ amount: prefill.amount ? amount(prefill.amount).replaceAll(",", "") : "", asset: find(), recipient: prefill.recipient ?? "", purpose: prefill.purpose ?? "" });
  const [local, setLocal] = useState<string | null>(null);
  // One key per form. Retrying the same form cannot create a second proposal.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const create = useAction(() => { const b = balances[form.asset]!; return api.post<Proposal>(`/treasuries/${w.treasury!.id}/proposals`, { amount: form.amount.trim(), assetCode: b.code, assetIssuer: b.issuer, recipient: form.recipient.trim(), purpose: form.purpose.trim() }, { "idempotency-key": key }); },
    { onSuccess: (p) => { onClose(); const warning = p.warnings?.[0]; toast(warning ? `${p.reference} created. ${warning.message}.` : `${p.reference} created`); } });
  const edit = (change: Partial<typeof form>) => { setForm({ ...form, ...change }); setKey(crypto.randomUUID()); setLocal(null); create.reset(); };
  function submit() {
    try { parseAmount(form.amount.trim()); } catch (e) { return setLocal(errorText(e)); }
    if (!/^G[A-Z2-7]{55}$/.test(form.recipient.trim())) return setLocal("Enter a full Stellar address. It starts with G and has 56 characters.");
    if (!form.purpose.trim()) return setLocal("Say what the payment is for.");
    create.mutate(undefined);
  }
  const problems = create.error instanceof ApiError && Array.isArray(create.error.details) ? (create.error.details as { message?: string }[]).map((d) => d.message).filter(Boolean) as string[] : [];
  const error = local ?? (create.isError ? problems.length ? problems.join(". ") : errorText(create.error) : null);
  return (
    <><div className="dh"><span>New proposal</span><Close onClick={onClose} /></div>
      <form noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label>Amount<input id="fa" inputMode="decimal" placeholder="0.00" autoComplete="off" value={form.amount} onChange={(e) => edit({ amount: e.target.value })} /></label>
        <label>Asset<select id="fs" value={form.asset} onChange={(e) => edit({ asset: Number(e.target.value) })}>{balances.map((b, i) => <option key={`${b.code}${b.issuer}`} value={i}>{b.code} ({amount(b.balance)} held)</option>)}</select></label>
        <label>Recipient address<input id="ft" placeholder="G..." autoComplete="off" spellCheck={false} value={form.recipient} onChange={(e) => edit({ recipient: e.target.value })} style={{ fontFamily: "var(--font-mono)", fontSize: 14 }} /></label>
        <label>Purpose<textarea id="fp" rows={3} maxLength={500} value={form.purpose} onChange={(e) => edit({ purpose: e.target.value })} /></label>
        <p style={{ margin: 0, color: "var(--mid)", fontSize: 14.5 }}>Signers see the purpose. Only a fingerprint of it goes on the public ledger. Nothing is paid until enough signers sign.</p>
        <div className="err" role="alert">{error}</div>
        <button className="add" style={{ minHeight: 46 }} disabled={create.isPending}>{create.isPending ? "Checking with Stellar…" : "Create proposal"}</button>
      </form></>
  );
}
