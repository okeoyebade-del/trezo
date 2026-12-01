"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useAudit } from "@/lib/queries";
import { eventLine } from "@/lib/status";
import { useWorkspace } from "./context";

export function Audit() {
  const { orgId, nameOf, proposals, open } = useWorkspace(), audit = useAudit(orgId), [kind, setKind] = useState("");
  const chain = useQuery({ queryKey: ["audit-verify", orgId], queryFn: () => api.get<{ valid: boolean; brokenAtSeq: string | null; events: number }>(`/organizations/${orgId}/audit/verify`) });
  const refs = new Map(proposals.map((p) => [p.id, p.reference]));
  const rows = (audit.data ?? []).filter((e) => !kind || (kind === "CHAIN" ? e.source === "CHAIN" : e.type.startsWith(kind)));
  return (
    <>
      <div className="hd"><div><h1>Audit history</h1><p role="status">{chain.data ? chain.data.valid ? `${chain.data.events} events. No gaps or edits found.` : `The record does not match from event ${chain.data.brokenAtSeq}. Someone may have changed it.` : "Checking the record…"}</p></div>
        <select id="kind" className="ob" aria-label="Event type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All events</option><option value="proposal">Decisions</option><option value="envelope">Signatures</option><option value="execution">Execution</option><option value="treasury">Treasury</option><option value="member">Members</option><option value="CHAIN">Confirmed by Stellar</option></select></div>
      <div className="tbl"><table><thead><tr><th>#</th><th>Source</th><th>Event</th><th>Proposal</th><th>When</th></tr></thead><tbody>
        {rows.map((e) => { const line = eventLine(e.type, e.actor ? nameOf(e.actor) : null), ref = e.proposalId ? refs.get(e.proposalId) : undefined; return <tr key={e.seq}><td><code>{e.seq}</code></td><td><span className={`ch ${e.source === "CHAIN" ? "g" : "b"}`}>{e.source === "CHAIN" ? "Stellar" : "Trezo"}</span></td><td>{line.who && <><b style={{ fontWeight: 500 }}>{line.who}</b> </>}{line.text}{typeof e.data.code === "string" && <small>{e.data.code}</small>}{typeof e.data.reason === "string" && <small>{e.data.reason}</small>}</td><td>{ref ? <button className="rowlink" onClick={() => open(e.proposalId!)}>{ref}</button> : ""}</td><td>{dateTime(e.at)}</td></tr>; })}
        {rows.length === 0 && <tr><td colSpan={5}><div className="none">{audit.isLoading ? "Loading…" : "Nothing here"}</div></td></tr>}
      </tbody></table></div>
    </>
  );
}
