"use client";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeftRight, ChevronDown, ChevronRight, ChevronsLeft, CircleCheck, CircleHelp, Coins, ExternalLink, Gauge, House, Inbox, Layers2, LogOut, PenLine, ScrollText, Search, TriangleAlert, Users, UsersRound, Vault } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { short } from "@/lib/format";
import { keys, useHealth, useMembers, useOrg, useProposals, useTreasury } from "@/lib/queries";
import { SIGNING, SLOT, needsViewer } from "@/lib/status";
import type { Proposal } from "@/lib/types";
import { Avatar, Mark } from "../bits";
import { WorkspaceContext, type Workspace } from "./context";
import { Drawer } from "./drawer";
import { Failed, Loading, useSession } from "./session";

const TITLES: Record<string, string> = { summary: "Summary", transactions: "Transactions", signers: "Signers", audit: "Audit history", members: "Members", setup: "Treasury setup" };

export function Shell({ orgId, children }: { orgId: string; children: ReactNode }) {
  const me = useSession(), org = useOrg(orgId), members = useMembers(orgId), router = useRouter(), path = usePathname(), params = useSearchParams(), client = useQueryClient(), health = useHealth();
  const [folded, setFolded] = useState(false), [search, setSearch] = useState(""), [filter, setFilter] = useState<Workspace["filter"]>(""), [chosen, setChosen] = useState<string | null>(null);
  const [creating, setCreating] = useState<Partial<Proposal> | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const list = org.data?.treasuries ?? [];
  const treasuryId = (list.find((t) => t.id === chosen) ?? list.find((t) => t.status !== "DRAFT" && t.status !== "CONFIGURING") ?? list[0])?.id;
  const treasury = useTreasury(treasuryId);
  const live = treasury.data !== undefined && treasury.data.status !== "DRAFT" && treasury.data.status !== "CONFIGURING";
  const proposals = useProposals(live ? treasuryId : undefined);
  const view = path.split("/")[3] ?? "";
  const base = `/app/${orgId}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); input.current?.focus(); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  // Until a treasury is confirmed on Stellar there is nothing to show but setup.
  const needsSetup = org.data !== undefined && (treasuryId === undefined || (treasury.data !== undefined && !live));
  useEffect(() => { if (needsSetup && !["setup", "members", "audit"].includes(view)) router.replace(`${base}/setup`); }, [needsSetup, view, base, router]);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of treasury.data?.signers ?? []) map.set(s.publicKey, s.displayName ?? s.title ?? short(s.publicKey));
    for (const m of members.data ?? []) if (m.displayName || m.title) map.set(m.publicKey, m.displayName ?? m.title!);
    return map;
  }, [treasury.data, members.data]);

  if (me.isError || org.isError) return <div className="trezo"><Failed error={me.error ?? org.error} retry={() => { me.refetch(); org.refetch(); }} /></div>;
  if (!me.data || !org.data) return <div className="trezo"><Loading /></div>;

  const all = proposals.data ?? [];
  const busy = all.some((p) => SLOT.includes(p.displayStatus));
  const role = treasury.data?.access ?? org.data.access;
  const openId = params.get("p");
  const go = (id: string | null) => { const q = new URLSearchParams(params); if (id) q.set("p", id); else q.delete("p"); router.replace(`${path}${q.size ? `?${q}` : ""}`, { scroll: false }); };
  const workspace: Workspace = {
    orgId, me: me.data, org: org.data, treasury: treasury.data ?? null, proposals: all, loading: proposals.isLoading || treasury.isLoading, search: search.trim().toLowerCase(), filter, setFilter,
    open: go, create: (p = {}) => setCreating(p), canPropose: live && (role.signer || role.role === "ADMIN" || role.role === "PROPOSER"),
    nameOf: (key) => key === null ? "Stellar" : key === me.data!.publicKey ? "You" : names.get(key) ?? short(key),
    fullName: (key) => names.get(key) ?? (key === me.data!.publicKey ? me.data!.displayName : null) ?? short(key),
  };
  const jump = (to: string, f: Workspace["filter"] = "") => { setFilter(f); router.push(to); };
  const on = (v: string, f: Workspace["filter"] = "") => view === v && (v !== "" || filter === f) ? "on" : "";
  const myName = me.data.displayName ?? "You";
  const logout = async () => { await api.post("/auth/logout").catch(() => undefined); client.clear(); router.replace("/"); };

  return (
    <WorkspaceContext.Provider value={workspace}>
      <div className="trezo"><div className={`app${folded ? " min" : ""}`}>
        <aside className="sb"><div className="in">
          <div className="brand"><Link href="/app">{<Mark />}<span>Trezo</span></Link><button className="sq" onClick={() => setFolded(!folded)} aria-label={folded ? "Expand sidebar" : "Collapse sidebar"}><ChevronsLeft className="i" /></button></div>
          <nav className="nav" aria-label="Main"><button className={on("")} onClick={() => jump(base)}><House className="i" /><span>Dashboard</span></button><button className={on("summary")} onClick={() => jump(`${base}/summary`)}><Gauge className="i" /><span>Summary</span></button></nav>
          <nav className="nav" aria-label="Payments"><div className="sec">Payments <ChevronDown className="i" /></div><button onClick={() => jump(base)}><Layers2 className="i" /><span>All proposals</span></button>
            <div className="tree">
              <button className={on("", "you")} onClick={() => jump(base, "you")}><Inbox className="i" /><span>Needs you</span><small>{all.filter((p) => needsViewer(p, busy)).length}</small></button>
              <button className={on("", "signing")} onClick={() => jump(base, "signing")}><PenLine className="i" /><span>Signing</span><small>{all.filter((p) => SIGNING.includes(p.displayStatus)).length}</small></button>
              <button className={on("", "paid")} onClick={() => jump(base, "paid")}><CircleCheck className="i" /><span>Paid</span><small>{all.filter((p) => p.displayStatus === "SUCCESSFUL").length}</small></button>
            </div>
            <button className={on("transactions")} onClick={() => jump(`${base}/transactions`)}><ArrowLeftRight className="i" /><span>Transactions</span></button></nav>
          <nav className="nav" aria-label="Treasury"><div className="sec">Treasury {list.length > 1 ? <select id="treasury" aria-label="Treasury" className="tsel" value={treasuryId} onChange={(e) => setChosen(e.target.value)}>{list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select> : <ChevronDown className="i" />}</div>
            <button onClick={() => jump(`${base}/summary`)}><i className="tile" style={{ background: "linear-gradient(#4a4a4f,#1c1c1f)" }}><Vault className="i" /></i><span>{treasury.data?.name ?? "Treasury"}</span>{treasury.data && treasury.data.status !== "ACTIVE" && <i className="dot" title="Needs attention" />}</button>
            <button className={on("signers")} onClick={() => jump(`${base}/signers`)}><i className="tile" style={{ background: "linear-gradient(#4a78ff,#2149e6)" }}><Users className="i" /></i><span>Signers</span></button>
            <button className={on("members")} onClick={() => jump(`${base}/members`)}><i className="tile" style={{ background: "linear-gradient(#ff8a3d,#f2600c)" }}><UsersRound className="i" /></i><span>Members</span></button>
            <button className={on("audit")} onClick={() => jump(`${base}/audit`)}><i className="tile" style={{ background: "linear-gradient(#2fb866,#128a41)" }}><ScrollText className="i" /></i><span>Audit history</span></button></nav>
          <div className="grow" />
          <nav className="nav help" aria-label="Help">{org.data.access.role === "ADMIN" && <button className={on("setup")} onClick={() => jump(`${base}/setup?new=1`)}><Coins className="i" /><span>Add treasury</span></button>}<Link href="/#faq"><CircleHelp className="i" /><span>Help Center</span></Link><button onClick={logout}><LogOut className="i" /><span>Log out</span></button></nav>
        </div><div className="me"><div><Avatar id={me.data.publicKey} name={myName} /><div><b>{myName}</b><small>{short(me.data.publicKey)}</small></div></div></div></aside>
        <main>
          <header className="bar"><div className="crumb"><i className="g" /><span>{org.data.name}</span><ChevronRight className="i" /><i className="o" /><b>{TITLES[view] ?? "Overview"}</b></div>
            <label className="find"><Search className="i" /><input id="q" ref={input} type="search" placeholder="Search payments..." aria-label="Search payments" value={search} onChange={(e) => { setSearch(e.target.value); if (view !== "" && view !== "transactions") router.push(base); }} /><kbd>⌘K</kbd></label>
            <a className="tb" href={`/api/v1/organizations/${orgId}/audit?format=csv&limit=500`} download="trezo-audit.csv"><Archive className="i" />Export</a>
            {treasury.data && <a className="tb" href={treasury.data.inspect.explorer} target="_blank" rel="noreferrer"><ExternalLink className="i" />Stellar</a>}
            {workspace.canPropose && <button className="add" onClick={() => workspace.create()}>New Proposal</button>}
          </header>
          {health.data && !health.data.stellar.reachable && <Banner text="Stellar cannot be reached right now. Balances and results may be out of date. No payment is marked failed because of this." />}
          {treasury.data?.status === "UNSAFE_CONFIG" && <Banner text="This account's signers or thresholds changed on Stellar and no longer meet the treasury rules. Payments are paused." />}
          {treasury.data?.status === "MISSING_ON_NETWORK" && <Banner text="This account is not on Testnet any more. Testnet may have been reset. History is kept, and payments are paused." />}
          <div className="body">{children}</div>
        </main>
      </div><Drawer openId={openId} creating={creating} onClose={() => { setCreating(null); if (openId) go(null); }} /></div>
    </WorkspaceContext.Provider>
  );
}

const Banner = ({ text }: { text: string }) => <div className="alert" role="alert"><TriangleAlert className="i" />{text}</div>;
