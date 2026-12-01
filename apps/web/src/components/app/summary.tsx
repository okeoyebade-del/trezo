"use client";
import { amount } from "@/lib/format";
import { Ring } from "../bits";
import { useWorkspace } from "./context";
import { Frame } from "./frame";

export function Summary() {
  const { treasury } = useWorkspace();
  if (!treasury) return <Frame>{null}</Frame>;
  const active = treasury.signers.filter((s) => s.active), equal = active.every((s) => s.weight === 1), t = treasury.thresholds;
  const total = active.reduce((n, s) => n + s.weight, 0);
  return (
    <Frame><div className="sum">
      <div><h3>Who can pay</h3><div style={{ display: "flex", gap: 18, alignItems: "center", marginBottom: 14 }}><Ring total={equal ? active.length : total} filled={t.med} color="#f2600c" style={{ width: 76, height: 76, flex: "none" }} /><div><b style={{ fontWeight: 500, fontSize: 20, letterSpacing: "-.03em" }}>{equal ? `Any ${t.med} of ${active.length} signers` : `Signers with a total weight of ${t.med}`}</b><div style={{ color: "var(--mid)" }}>Read from Stellar, not from Trezo</div></div></div>
        <div className="kv"><span>Low, medium, high threshold</span><b>{t.low}, {t.med}, {t.high}</b></div><div className="kv"><span>Master key</span><b>{treasury.status === "ACTIVE" ? "Retired" : "Check on Stellar"}</b></div><div className="kv"><span>Check it yourself</span><b><a className="lk" href={treasury.inspect.horizon} target="_blank" rel="noreferrer">Account on Horizon</a></b></div></div>
      <div><h3>{treasury.name}</h3><div className="kv"><span>Address</span><b><code>{treasury.accountId}</code></b></div>{treasury.balances.map((b) => <div className="kv" key={`${b.code}${b.issuer}`}><span>{b.code}{!b.authorized && " (not authorized)"}</span><b>{amount(b.balance)}</b></div>)}<div className="kv"><span>Network</span><b>Stellar Testnet</b></div>{treasury.setup?.explorerUrl && <div className="kv"><span>Setup</span><b><a className="lk" href={treasury.setup.explorerUrl} target="_blank" rel="noreferrer">Transaction on Stellar Expert</a></b></div>}</div>
    </div></Frame>
  );
}
