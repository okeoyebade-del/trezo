"use client";
import { amount, dateTime, ledgerNumber } from "@/lib/format";
import { useTransactions } from "@/lib/queries";
import { failure } from "@/lib/status";
import { useWorkspace } from "./context";
import { Frame } from "./frame";

export function Transactions() {
  const { treasury, search, open } = useWorkspace(), tx = useTransactions(treasury?.id);
  const rows = (tx.data ?? []).filter((t) => !search || `${t.proposal.purpose} ${t.proposal.reference} ${t.txHash}`.toLowerCase().includes(search));
  return (
    <Frame><div className="tbl"><table><thead><tr><th>Result</th><th>Payment</th><th className="r">Amount</th><th>Hash</th><th className="r">Ledger</th><th>Sent</th></tr></thead><tbody>
      {rows.map((t) => {
        const tone = t.displayStatus === "SUCCESSFUL" ? "g" : t.displayStatus === "FAILED" ? "r" : "y";
        const label = t.displayStatus === "SUCCESSFUL" ? t.outsideWorkflow ? "Paid outside Trezo" : "Paid" : t.displayStatus === "FAILED" ? "Failed" : t.state === "STALE" ? "Never landed" : "Submitted";
        return <tr key={t.id}><td><span className={`ch ${tone}`}>{label}</span></td><td><button className="rowlink" onClick={() => open(t.proposal.id)}>{t.proposal.purpose}</button><small>{t.proposal.reference}{t.displayStatus === "FAILED" ? `, ${failure({ ...t.proposal, execution: t })}` : ""}</small></td><td className="r">{amount(t.proposal.amount)} {t.proposal.assetCode}</td><td>{t.explorerUrl ? <a href={t.explorerUrl} target="_blank" rel="noreferrer"><code>{t.txHash.slice(0, 8)}…{t.txHash.slice(-8)}</code></a> : <code>{t.txHash.slice(0, 8)}…{t.txHash.slice(-8)}</code>}</td><td className="r">{t.ledger === null ? "Not yet" : ledgerNumber(t.ledger)}</td><td>{t.submittedAt ? dateTime(t.submittedAt) : "Elsewhere"}</td></tr>;
      })}
      {rows.length === 0 && <tr><td colSpan={6}><div className="none">{tx.isLoading ? "Loading…" : search ? "Nothing matches" : "Payments appear here once they are sent to Stellar"}</div></td></tr>}
    </tbody></table></div></Frame>
  );
}
