"use client";
import { Bell, Calendar, FileText, Flame, Funnel, LandPlot } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { avatar } from "@/lib/format";
import { useNow } from "@/lib/now";
import { useWorkspace } from "./context";
import { Loading } from "./session";
import { Stats } from "./stats";

/** The dashboard frame shared by the treasury views: heading, stat cards and tabs. */
export function Frame({ children }: { children: ReactNode }) {
  const { treasury, orgId, filter, setFilter, loading } = useWorkspace(), path = usePathname(), base = `/app/${orgId}`;
  const now = useNow();
  if (!treasury || loading) return <Loading />;
  const signers = treasury.signers.filter((s) => s.active);
  const tab = (to: string, label: string, icon: ReactNode) => <Link className={`tab${path === to ? " on" : ""}`} href={to} onClick={() => setFilter("")}>{icon}{label}</Link>;
  return (
    <>
      <div className="hd"><div><h1>{treasury.name} overview</h1><p>{now.toLocaleDateString("en-US", { month: "long", year: "numeric" })} balance, payments and signatures. Stellar Testnet, no real value.</p></div>
        <div className="stack" aria-label={`Signers: ${signers.map((s) => s.displayName ?? s.title ?? s.publicKey).join(", ")}`}>{signers.slice(0, 4).map((s) => <i key={s.publicKey} style={{ background: avatar(s.publicKey) }}>{(s.displayName ?? s.title ?? "S")[0]!.toUpperCase()}</i>)}<i style={{ background: "#eeeef2", color: "#4d4d55" }}>{treasury.thresholds.med}/{signers.reduce((n, s) => n + s.weight, 0)}</i></div></div>
      <Stats />
      <div className="tabs"><h2>My Treasury</h2><i />
        {tab(`${base}/summary`, "Summary", <FileText className="i" />)}{tab(base, "Payment Board", <Flame className="i" />)}{tab(`${base}/transactions`, "Transactions", <Bell className="i" />)}{tab(`${base}/signers`, "Signers", <LandPlot className="i" />)}
        <span className="sp" />{path === base && <button className={`ob${filter === "you" ? " on" : ""}`} aria-pressed={filter === "you"} onClick={() => setFilter(filter === "you" ? "" : "you")}><Funnel className="i" />Needs you</button>}<span className="ob"><Calendar className="i" />{now.getFullYear()}</span></div>
      {children}
    </>
  );
}
