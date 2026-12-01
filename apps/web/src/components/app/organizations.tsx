"use client";
import { ArrowRight, Clock, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorText } from "@/lib/api";
import { useAction } from "@/lib/queries";
import { Avatar, Mark } from "../bits";
import { Failed, Loading, useSession } from "./session";

export function Organizations() {
  const me = useSession(), router = useRouter();
  const [name, setName] = useState(""), [display, setDisplay] = useState<string | null>(null);
  const create = useAction((n: string) => api.post<{ id: string }>("/organizations", { name: n }), { onSuccess: (o) => router.push(`/app/${o.id}/setup`) });
  const rename = useAction((n: string) => api.patch("/auth/me", { displayName: n }), { onSuccess: () => setDisplay(null) });
  if (me.isError) return <div className="trezo"><Failed error={me.error} retry={() => me.refetch()} /></div>;
  if (!me.data) return <div className="trezo"><Loading /></div>;
  const orgs = new Map<string, { name: string; note: string }>();
  for (const m of me.data.memberships) orgs.set(m.organizationId, { name: m.name, note: m.role === "ADMIN" ? "Admin" : m.role === "PROPOSER" ? "Proposer" : "Viewer" });
  for (const s of me.data.signerOf) orgs.set(s.organizationId, { name: s.organizationName, note: [orgs.get(s.organizationId)?.note, "Signer"].filter(Boolean).join(" and ") });
  return (
    <div className="trezo"><div className="pick">
      <Link className="plogo" href="/"><Mark />Trezo</Link>
      <h1>Your organizations</h1>
      {[...orgs].map(([id, o]) => <Link key={id} className="pickrow" href={`/app/${id}`}><Avatar id={id} name={o.name} /><span><b>{o.name}</b><small>{o.note}</small></span><ArrowRight className="i" /></Link>)}
      {me.data.invitedTo.map((i) => <div key={i.treasuryId} className="pickrow"><Avatar id={i.organizationId} name={i.organizationName} /><span><b>{i.organizationName}</b><small>Your key is verified for {i.treasuryName}. It opens once setup is confirmed on Stellar.</small></span><Clock className="i" /></div>)}
      {orgs.size === 0 && me.data.invitedTo.length === 0 && <p className="lead2">Create one to set up a treasury. If someone is adding you as a signer, send them your public key below.</p>}
      <form className="inline" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(name.trim()); }}><input id="org-name" aria-label="Organization name" placeholder="New organization name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /><button className="add" disabled={!name.trim() || create.isPending}><Plus className="i" />Create</button></form>
      {create.isError && <div className="err" role="alert">{errorText(create.error)}</div>}
      <div className="pickme">
        {display === null
          ? <span>{me.data.displayName ?? "No name yet"} <button className="lk" onClick={() => setDisplay(me.data!.displayName ?? "")}>{me.data.displayName ? "Change" : "Add your name"}</button></span>
          : <form className="inline" onSubmit={(e) => { e.preventDefault(); if (display.trim()) rename.mutate(display.trim()); }}><input id="my-name" aria-label="Your name" value={display} maxLength={40} onChange={(e) => setDisplay(e.target.value)} /><button className="add w" disabled={!display.trim() || rename.isPending}>Save</button></form>}
        <code title={me.data.publicKey}>{me.data.publicKey}</code>
      </div>
    </div></div>
  );
}
