"use client";
import { dateTime, day, ledgerNumber } from "@/lib/format";
import { api, errorText } from "@/lib/api";
import { useAction } from "@/lib/queries";
import { Avatar } from "../bits";
import { useToast } from "../providers";
import { useWorkspace } from "./context";
import { Frame } from "./frame";

export function Signers() {
  const { treasury, me } = useWorkspace(), toast = useToast();
  const sync = useAction(() => api.post(`/treasuries/${treasury!.id}/sync`), { onSuccess: () => toast("Read from Stellar just now"), onError: (e) => toast(errorText(e)) });
  if (!treasury) return <Frame>{null}</Frame>;
  return (
    <Frame><div className="tbl"><table><thead><tr><th>Signer</th><th>Public key</th><th className="r">Weight on Stellar</th><th>Key proven</th><th>Can sign</th></tr></thead><tbody>
      {treasury.signers.map((s) => { const name = s.displayName ?? s.title ?? "Signer"; return <tr key={s.publicKey}><td><span className="pp"><Avatar small id={s.publicKey} name={name} /><span>{name}{s.publicKey === me.publicKey ? " (you)" : ""}{s.displayName && s.title && <small>{s.title}</small>}</span></span></td><td><code title={s.publicKey}>{s.publicKey.slice(0, 8)}…{s.publicKey.slice(-6)}</code></td><td className="r">{s.weight}</td><td>{s.keyVerifiedAt ? day(s.keyVerifiedAt) : "Not in Trezo"}</td><td><span className={`ch ${s.active ? "b" : "n"}`}>{s.active ? "Yes" : "Removed"}</span></td></tr>; })}
    </tbody></table></div>
    <div className="under"><span>{treasury.lastSyncedAt ? `Read from Stellar ${dateTime(treasury.lastSyncedAt)}. Account last changed in ledger ${ledgerNumber(treasury.lastSyncedLedger)}.` : "Not read yet"}</span><button className="add w" onClick={() => sync.mutate(undefined)} disabled={sync.isPending}>{sync.isPending ? "Reading…" : "Refresh"}</button></div></Frame>
  );
}
