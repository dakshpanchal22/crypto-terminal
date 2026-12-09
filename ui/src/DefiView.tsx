import { useEffect, useMemo, useState } from "react";
import { categoryTotals, loadDefi, type DefiSnapshot } from "./defi";
import { pct, usdShort } from "./format";
import { ago } from "./news";

export function DefiView() {
  const [snap, setSnap] = useState<DefiSnapshot | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"protocols" | "chains" | "stables">("protocols");
  const [cat, setCat] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { loadDefi().then(setSnap).catch((e) => setErr(String(e.message ?? e))); }, []);
  const cats = useMemo(() => (snap ? categoryTotals(snap.protocols) : []), [snap]);
  const rows = useMemo(() => (snap ? snap.protocols.filter((p) => (!cat || p.category === cat) && (!q || p.name.toLowerCase().includes(q.toLowerCase()))) : []), [snap, cat, q]);
  const totalTvl = snap ? snap.chains.reduce((a, c) => a + c.tvl, 0) : 0;
  return (
    <div className="page">
      <div className="panel">
        <h3>DeFi centre <small>DefiLlama snapshot{snap ? `, ${ago(Date.parse(snap.generatedAt))}` : ""}</small></h3>
        {err && <div className="warn">DeFi snapshot unavailable: {err}</div>}
        {!snap && !err && <div className="dim">reading the DeFi snapshot...</div>}
        {snap && (<>
          <p className="dim small">Top {snap.protocols.length} protocols by TVL, {snap.chains.length} chains, {snap.stables.length} stablecoins. Refreshed daily at deploy, not live. TVL follows DefiLlama methodology. Entries categorised CEX are exchange reserves, not DeFi. Sources: {snap.sources.map((s) => `${s.id} ${s.ok ? "ok" : "FAILED"}`).join(", ")}.</p>
          {totalTvl > 0 && <p>Sum of listed chain TVL: <b>{usdShort(totalTvl)}</b></p>}
          <div className="toolbar">{(["protocols", "chains", "stables"] as const).map((t) => <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{t === "stables" ? "stablecoins" : t}</button>)}</div>
          {tab === "protocols" && (<>
            <div className="toolbar">
              <select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{cats.map((c) => <option key={c.category} value={c.category}>{c.category} ({c.count}, {usdShort(c.tvl)})</option>)}</select>
              <input aria-label="Filter protocols" placeholder="Filter by name" value={q} onChange={(e) => setQ(e.target.value)} />
              <span className="dim small">{rows.length} shown (max 100)</span>
            </div>
            <table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>TVL</th><th>1d</th><th>7d</th><th>Chains</th></tr></thead><tbody>
              {rows.slice(0, 100).map((p, i) => <tr key={p.slug || p.name}><td>{i + 1}</td><td>{p.url ? <a href={p.url} target="_blank" rel="noreferrer noopener">{p.name}</a> : p.name}</td><td className="dim">{p.category}</td><td>{usdShort(p.tvl)}</td>
                <td className={(p.d1 ?? 0) >= 0 ? "up" : "down"}>{pct(p.d1)}</td><td className={(p.d7 ?? 0) >= 0 ? "up" : "down"}>{pct(p.d7)}</td><td className="dim small">{p.chains.slice(0, 4).join(", ")}{p.chains.length > 4 ? ` +${p.chains.length - 4}` : ""}</td></tr>)}
            </tbody></table>
          </>)}
          {tab === "chains" && <table><thead><tr><th>#</th><th>Chain</th><th>TVL</th><th>Share</th></tr></thead><tbody>{snap.chains.map((c, i) => <tr key={c.name}><td>{i + 1}</td><td>{c.name}</td><td>{usdShort(c.tvl)}</td><td className="dim">{totalTvl ? ((c.tvl / totalTvl) * 100).toFixed(1) + "%" : ""}</td></tr>)}</tbody></table>}
          {tab === "stables" && <table><thead><tr><th>#</th><th>Stablecoin</th><th>Peg</th><th>Circulating</th><th>Price</th></tr></thead><tbody>{snap.stables.map((s, i) => <tr key={s.name}><td>{i + 1}</td><td>{s.name} <span className="dim">{s.symbol}</span></td><td className="dim">{s.pegType.replace("peggedUSD", "USD").replace("pegged", "")}</td><td>{usdShort(s.circulating)}</td><td className={s.price !== null && Math.abs(s.price - 1) > 0.005 ? "down" : ""}>{s.price === null ? "n/a" : "$" + s.price.toFixed(4)}</td></tr>)}</tbody></table>}
        </>)}
      </div>
    </div>
  );
}
