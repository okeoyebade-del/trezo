"use client";
import { useState } from "react";
import { api, errorText } from "@/lib/api";
import { useAction, useMembers } from "@/lib/queries";
import type { Member, Role } from "@/lib/types";
import { Avatar } from "../bits";
import { useToast } from "../providers";
import { useWorkspace } from "./context";
import { Loading } from "./session";

export function Members() {
  const { orgId, org, treasury, me } = useWorkspace(), members = useMembers(orgId), toast = useToast(), admin = org.access.role === "ADMIN";
  const [adding, setAdding] = useState(false), [form, setForm] = useState({ publicKey: "", displayName: "", role: "PROPOSER" as Role });
  const add = useAction(() => api.post(`/organizations/${orgId}/members`, { publicKey: form.publicKey.trim(), role: form.role, ...(form.displayName.trim() ? { displayName: form.displayName.trim() } : {}) }), { onSuccess: () => { setAdding(false); setForm({ publicKey: "", displayName: "", role: "PROPOSER" }); toast("Member added"); } });
  const change = useAction((v: { m: Member; role: Role }) => api.patch(`/organizations/${orgId}/members/${v.m.id}`, { role: v.role }), { onSuccess: () => toast("Role changed"), onError: (e) => toast(errorText(e)) });
  const remove = useAction((m: Member) => api.del(`/organizations/${orgId}/members/${m.id}`), { onSuccess: () => toast("Member removed"), onError: (e) => toast(errorText(e)) });
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!members.data) return <Loading />;
  const signer = (key: string) => treasury?.signers.find((s) => s.publicKey === key && s.active);
  return (
    <>
      <div className="hd"><div><h1>Members</h1><p>A role here decides what people can do in Trezo. It never lets anyone sign. Signing comes only from Stellar.</p></div>{admin && <button className="add" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add member"}</button>}</div>
      {adding && <form className="panelform" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}><label>Name<input id="mn" value={form.displayName} maxLength={80} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label><label>Public key<input id="mk" required pattern="G[A-Z2-7]{55}" title="A Stellar public key starts with G and has 56 characters" value={form.publicKey} onChange={(e) => setForm({ ...form, publicKey: e.target.value })} style={{ fontFamily: "var(--font-mono)", fontSize: 14 }} /></label><label>Role<select id="mr" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}><option value="PROPOSER">Proposer</option><option value="VIEWER">Viewer</option><option value="ADMIN">Admin</option></select></label><button className="add" disabled={add.isPending}>Add</button>{add.isError && <div className="err" role="alert">{errorText(add.error)}</div>}</form>}
      <div className="tbl"><table><thead><tr><th>Person</th><th>Role in Trezo</th><th>Signer on Stellar</th><th /></tr></thead><tbody>{members.data.map((m) => { const name = m.displayName ?? m.title ?? "Member"; const s = signer(m.publicKey); return <tr key={m.id}><td><span className="pp"><Avatar small id={m.publicKey} name={name} /><span>{name}{m.publicKey === me.publicKey ? " (you)" : ""}<small><code>{m.publicKey.slice(0, 8)}…{m.publicKey.slice(-6)}</code></small></span></span></td><td>{admin ? <select aria-label={`Role for ${name}`} className="ob" value={m.role} onChange={(e) => change.mutate({ m, role: e.target.value as Role })}><option value="ADMIN">Admin</option><option value="PROPOSER">Proposer</option><option value="VIEWER">Viewer</option></select> : m.role.toLowerCase()}</td><td><span className={`ch ${s ? "b" : "n"}`}>{s ? `Yes, weight ${s.weight}` : "No"}</span></td><td className="r">{admin && (confirm === m.id ? <span className="inline"><button className="lk" onClick={() => { remove.mutate(m); setConfirm(null); }}>Remove</button><button className="lk" onClick={() => setConfirm(null)}>Keep</button></span> : <button className="lk" onClick={() => setConfirm(m.id)}>Remove</button>)}</td></tr>; })}</tbody></table></div>
    </>
  );
}
