"use client";
import { Check, Copy, TriangleAlert, Wallet as WalletIcon } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError, errorText } from "@/lib/api";
import { day, short } from "@/lib/format";
import { useAction } from "@/lib/queries";
import type { SetupTransaction, Treasury } from "@/lib/types";
import { wallet } from "@/lib/wallet";
import { Avatar, Ring } from "../bits";
import { useToast } from "../providers";
import { useWorkspace } from "./context";
import { Loading } from "./session";

export function Setup() {
  const w = useWorkspace(), router = useRouter(), fresh = useSearchParams().get("new") === "1";
  const t = w.treasury, pending = t && (t.status === "DRAFT" || t.status === "CONFIGURING") ? t : null;
  // Once Stellar confirms the setup, go straight to the board.
  const [watched, setWatched] = useState<string | null>(null);
  useEffect(() => { if (pending) setWatched(pending.id); }, [pending]);
  useEffect(() => { if (t && watched === t.id && t.status === "ACTIVE") router.replace(`/app/${w.orgId}`); }, [t, watched, router, w.orgId]);
  if (w.org.treasuries.length > 0 && !t) return <Loading />;
  if (w.org.access.role !== "ADMIN") return <div className="none" style={{ padding: 60 }}>An admin is setting up the treasury. This opens once Stellar confirms it.</div>;
  return (
    <div className="wiz"><div className="hd"><div><h1>{pending ? `Set up ${pending.name}` : "Add a treasury"}</h1><p>One transaction adds your signers and retires the treasury&apos;s own key. Stellar Testnet.</p></div></div>
      {pending && !fresh ? <Configure key={pending.id} treasury={pending} /> : <Start />}</div>
  );
}

const Step = ({ n, title, done, children }: { n: number; title: string; done?: boolean; children: ReactNode }) => <section className="wstep"><i className={done ? "done" : ""}>{done ? <Check className="i" /> : n}</i><div><h2>{title}</h2>{children}</div></section>;

function Start() {
  const w = useWorkspace(), toast = useToast(), router = useRouter();
  const [form, setForm] = useState({ name: "Main treasury", accountId: "", mode: "SETUP" as "SETUP" | "LINK" }), [error, setError] = useState<string | null>(null), [funding, setFunding] = useState(false);
  const create = useAction(() => api.post<Treasury>(`/organizations/${w.orgId}/treasuries`, { ...form, name: form.name.trim(), accountId: form.accountId.trim() }), { onSuccess: (t) => router.replace(t.status === "ACTIVE" ? `/app/${w.orgId}` : `/app/${w.orgId}/setup`), onError: (e) => setError(errorText(e)) });
  const valid = /^G[A-Z2-7]{55}$/.test(form.accountId.trim());
  async function read() {
    setError(null);
    try { const a = await wallet.connect(); if (a === w.me.publicKey) return setError("That is the account you signed in with. Create a new, separate account in Freighter for the treasury and select it."); setForm((f) => ({ ...f, accountId: a })); } catch (e) { setError(errorText(e)); }
  }
  async function fund() {
    setFunding(true); setError(null);
    try {
      const r = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(form.accountId.trim())}`);
      if (r.ok) toast("Funded with Testnet XLM");
      else setError(r.status === 400 ? "Friendbot could not fund it. It may already be funded, so try continuing." : "Friendbot is busy. Try again in a moment.");
    } catch { setError("Friendbot could not be reached"); } finally { setFunding(false); }
  }
  return (
    <form className="wform" onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate(undefined); }}>
      <div className="choice" role="radiogroup" aria-label="Treasury type"><label><input type="radio" name="mode" checked={form.mode === "SETUP"} onChange={() => setForm({ ...form, mode: "SETUP" })} /><span><b>New treasury</b><small>Use a new, dedicated account</small></span></label><label><input type="radio" name="mode" checked={form.mode === "LINK"} onChange={() => setForm({ ...form, mode: "LINK" })} /><span><b>Link a multisig account</b><small>Already set up, and you are a signer</small></span></label></div>
      <label className="field">Name<input id="tn" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label className="field">Treasury account<input id="ta" placeholder="G..." spellCheck={false} autoComplete="off" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} style={{ fontFamily: "var(--font-mono)", fontSize: 14 }} /></label>
      <div className="inline"><button type="button" className="add w" onClick={read}><WalletIcon className="i" />Use the account in Freighter</button>{form.mode === "SETUP" && <button type="button" className="add w" disabled={!valid || funding} onClick={fund}>{funding ? "Funding…" : "Fund on Testnet"}</button>}</div>
      {form.mode === "SETUP" && <p className="hint">Create a separate account in Freighter for this. Do not use a personal account, because its own key will stop working after setup.</p>}
      <div className="err" role="alert">{error}</div>
      <button className="add big" disabled={!valid || !form.name.trim() || create.isPending}>{create.isPending ? "Checking on Stellar…" : "Continue"}</button>
    </form>
  );
}

function Configure({ treasury: t }: { treasury: Treasury }) {
  const w = useWorkspace(), toast = useToast();
  const planned = t.signers.filter((s) => (s.plannedWeight ?? 0) > 0), total = planned.reduce((n, s) => n + s.plannedWeight!, 0);
  const [form, setForm] = useState({ key: "", title: "", weight: "1" }), [threshold, setThreshold] = useState(t.plannedThreshold ?? 2), [assets, setAssets] = useState<{ code: string; issuer: string }[]>([]), [asset, setAsset] = useState({ code: "", issuer: "" }), [built, setBuilt] = useState<SetupTransaction | null>(null), [understood, setUnderstood] = useState(false), [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => { const d = e instanceof ApiError && Array.isArray(e.details) ? (e.details as { message?: string }[]).map((x) => x.message).filter(Boolean).join(". ") : ""; setError(d || errorText(e)); };
  const changed = () => { setBuilt(null); setError(null); };
  const add = useAction(() => api.post(`/treasuries/${t.id}/signers`, { publicKey: form.key.trim(), weight: Number(form.weight) || 1, ...(form.title.trim() ? { title: form.title.trim() } : {}) }), { onSuccess: () => { setForm({ key: "", title: "", weight: "1" }); changed(); }, onError: fail });
  const remove = useAction((key: string) => api.del(`/treasuries/${t.id}/signers/${key}`), { onSuccess: changed, onError: fail });
  const build = useAction(() => api.post<SetupTransaction>(`/treasuries/${t.id}/setup-transaction`, { threshold, assets }), { onSuccess: (b) => { setError(null); setBuilt(b); }, onError: fail });
  const submit = useAction(async (b: SetupTransaction) => api.post(`/treasuries/${t.id}/setup-transaction/submit`, { signedXdr: await wallet.sign(b.unsignedXdr, t.accountId) }), { onSuccess: () => { setBuilt(null); toast("Sent to Stellar. Waiting for the ledger."); }, onError: fail });

  if (t.setup?.state === "SUBMITTED") return <div className="waiting" role="status"><Ring total={3} filled={2} color="#f2600c" className="spin" /><h2>Waiting for Stellar</h2><p>The setup was sent. This page moves on when the ledger confirms it.</p><code>{t.setup.txHash}</code></div>;
  const allProven = planned.length > 0 && planned.every((s) => s.keyVerifiedAt), max = Math.max(...planned.map((s) => s.plannedWeight!), 0);
  const sole = max >= threshold, unreachable = total < threshold, equal = planned.every((s) => s.plannedWeight === 1);
  const mine = !planned.some((s) => s.publicKey === w.me.publicKey);
  const link = typeof location === "undefined" ? "" : `${location.origin}/login`;
  return (
    <div className="wsteps">
      {t.setup?.state === "FAILED" && <div className="money" role="alert" style={{ background: "#ffe5e3", color: "#bb2417" }}><TriangleAlert className="i" />The last setup did not succeed ({t.setup.resultCode}). You can try again.</div>}
      <Step n={1} title="Treasury account" done><p className="full">{t.accountId}</p></Step>
      <Step n={2} title="Signers" done={allProven && planned.length >= 2}>
        <p className="hint">Each signer signs in once before setup. That catches a mistyped key before it can lock anyone out. <button type="button" className="lk" onClick={() => { void navigator.clipboard.writeText(link).then(() => toast("Link copied"), () => toast(link)); }}><Copy className="i" style={{ display: "inline" }} /> Copy the sign-in link</button></p>
        <div className="people">{planned.map((s) => <div key={s.publicKey}><Avatar small id={s.publicKey} name={s.displayName ?? s.title ?? "S"} /><b>{s.displayName ?? s.title ?? "Signer"}{s.publicKey === w.me.publicKey ? " (you)" : ""}<small className="sub">{short(s.publicKey, 8, 6)}, weight {s.plannedWeight}</small></b><span className={`ch ${s.keyVerifiedAt ? "b" : "y"}`}>{s.keyVerifiedAt ? `Key proven ${day(s.keyVerifiedAt)}` : "Waiting for sign-in"}</span><button className="lk" onClick={() => remove.mutate(s.publicKey)} aria-label={`Remove ${s.title ?? "signer"}`}>Remove</button></div>)}{planned.length === 0 && <div className="none">No signers yet</div>}</div>
        <form className="panelform" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}><label>Title<input id="st" placeholder="Treasurer" maxLength={60} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label><label>Public key<input id="sk" required placeholder="G..." spellCheck={false} value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} style={{ fontFamily: "var(--font-mono)", fontSize: 14 }} /></label><label>Weight<input id="sw" type="number" min={1} max={255} value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} /></label><button className="add w" disabled={add.isPending || !form.key.trim()}>Add signer</button></form>
        {mine && <button className="lk" onClick={() => setForm({ ...form, key: w.me.publicKey })}>Add me as a signer</button>}
      </Step>
      <Step n={3} title="How many must agree?" done={planned.length >= 2 && !sole && !unreachable}>
        <div className="thr"><Ring total={Math.max(2, equal ? planned.length : total)} filled={threshold} color="#f2600c" style={{ width: 92, height: 92 }} /><div><label className="field">{equal ? "Signatures needed" : "Weight needed"}<input id="th" type="number" min={2} max={255} value={threshold} onChange={(e) => { setThreshold(Math.max(2, Number(e.target.value) || 2)); changed(); }} /></label><p className="hint">{planned.length < 2 ? "Add at least two signers first." : unreachable ? "Your signers cannot reach this." : sole ? "One signer alone would reach this. Raise it." : equal ? threshold === planned.length ? `All ${planned.length} must sign. Losing one key locks the funds forever.` : `Any ${threshold} of ${planned.length}. You can lose ${planned.length - threshold} ${planned.length - threshold === 1 ? "key" : "keys"} and still act.` : `Signers with a total weight of ${threshold} out of ${total}.`}</p></div></div>
      </Step>
      <Step n={4} title="Assets (optional)">
        <p className="hint">XLM is always available. Add other assets now, because adding one later needs a multi-signature transaction.</p>
        {assets.map((a) => <div className="kv" key={a.code + a.issuer}><span>{a.code}, {short(a.issuer)}</span><button className="lk" onClick={() => { setAssets(assets.filter((x) => x !== a)); changed(); }}>Remove</button></div>)}
        <form className="panelform" onSubmit={(e) => { e.preventDefault(); const code = asset.code.trim(), issuer = asset.issuer.trim(); if (!/^[A-Za-z0-9]{1,12}$/.test(code) || !/^G[A-Z2-7]{55}$/.test(issuer)) return setError("Enter an asset code and a full issuer address"); if (!assets.some((x) => x.code === code && x.issuer === issuer)) setAssets([...assets, { code, issuer }]); setAsset({ code: "", issuer: "" }); changed(); }}><label>Code<input id="ac" maxLength={12} value={asset.code} onChange={(e) => setAsset({ ...asset, code: e.target.value })} /></label><label>Issuer<input id="ai" placeholder="G..." spellCheck={false} value={asset.issuer} onChange={(e) => setAsset({ ...asset, issuer: e.target.value })} style={{ fontFamily: "var(--font-mono)", fontSize: 14 }} /></label><button className="add w">Add asset</button></form>
      </Step>
      <Step n={5} title="Review and sign">
        <div className="money" style={{ background: "#fff2c9", color: "#704800", alignItems: "flex-start" }}><TriangleAlert className="i" style={{ marginTop: 2 }} /><span>This retires the treasury&apos;s own key. After setup only the signers above can act. If too many keys are lost, nobody can recover the funds, including Trezo.</span></div>
        {built && <div className="built2">{assets.map((a) => <div className="kv" key={a.code + a.issuer}><span>Trust asset</span><b>{a.code}</b></div>)}{planned.map((s) => <div className="kv" key={s.publicKey}><span>Add signer, weight {s.plannedWeight}</span><b><code>{short(s.publicKey, 8, 6)}</code></b></div>)}<div className="kv"><span>Set every threshold to</span><b>{threshold}</b></div><div className="kv"><span>Treasury&apos;s own key</span><b>Retired</b></div><div className="kv"><span>Balance needed</span><b>{Number(built.requiredBalance).toFixed(2)} XLM</b></div><label className="agree"><input id="agree" type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />I understand the treasury&apos;s own key will stop working</label></div>}
        <div className="err" role="alert">{error}</div>
        {!built ? <button className="add big" disabled={!allProven || planned.length < 2 || sole || unreachable || build.isPending} onClick={() => build.mutate(undefined)}>{build.isPending ? "Preparing…" : !allProven && planned.length > 0 ? "Waiting for signers to sign in" : "Review setup"}</button>
          : <><button className="add big" disabled={!understood || submit.isPending} onClick={() => { setError(null); submit.mutate(built); }}>{submit.isPending ? "Waiting for Freighter…" : "Sign with the treasury account"}</button><p className="hint">Select {short(t.accountId)} in Freighter first.</p></>}
      </Step>
    </div>
  );
}
