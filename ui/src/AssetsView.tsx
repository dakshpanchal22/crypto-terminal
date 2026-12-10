import { useMemo, useState } from "react";
import { searchRegistry, registryStats, networkLabel, kindLabel, type Registry } from "./registry";
import { assetHref } from "./router";

export function AssetsView({ reg, err }: { reg: Registry | null; err: string | null }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "coin" | "token">("all");
  const stats = useMemo(() => (reg ? registryStats(reg) : null), [reg]);
  const rows = useMemo(() => {
    if (!reg) return [];
    if (q.trim()) return searchRegistry(reg, q, 100).filter((h) => kind === "all" || h.asset.kind === kind).map((h) => ({ a: h.asset, why: h.reason, net: h.network }));
    return reg.assets.filter((a) => a.rank !== null && (kind === "all" || a.kind === kind)).sort((x, y) => (x.rank as number) - (y.rank as number)).slice(0, 100).map((a) => ({ a, why: "", net: undefined as string | undefined }));
  }, [reg, q, kind]);
  return (
    <div className="page">
      <div className="panel">
        <h3>Asset registry <small>snapshot {reg ? reg.generatedAt.slice(0, 10) : ""}</small></h3>
        {err && <div className="warn">Registry snapshot unavailable: {err}</div>}
        {!reg && !err && <div className="dim">Loading registry...</div>}
        {stats && <p className="dim">{stats.total.toLocaleString()} assets from CoinGecko, {stats.withContracts.toLocaleString()} with contract addresses on {stats.networks} networks. Assets with the same ticker are kept separate. {stats.withSecondSource.toLocaleString()} are cross-referenced to a second provider by exact name and ticker, unverified, and every other row says so instead of leaving the column blank. This is a snapshot, not a complete list of every asset that exists.</p>}
        <div className="toolbar">
          <input aria-label="Filter registry" placeholder="Search name, ticker or contract address" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 340 }} />
          {(["all", "coin", "token"] as const).map((k) => <button key={k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>{k}</button>)}
          <span className="dim small">{q.trim() ? `${rows.length} matches (max 100 shown)` : "top 100 by market-cap rank"}</span>
        </div>
        <table><thead><tr><th>#</th><th>Ticker</th><th>Name</th><th>Type</th><th>Networks</th><th>Match / second source</th></tr></thead>
          <tbody>{rows.map(({ a, why, net }) => (
            <tr key={a.id}><td>{a.rank ?? ""}</td><td><b>{a.symbol.toUpperCase()}</b></td><td><a href={assetHref(a.id)}>{a.name}</a> <span className="dim small">{a.id}</span></td><td>{kindLabel(a)}</td>
              <td className="dim">{a.platforms.length === 0 ? "native / none listed" : a.platforms.slice(0, 3).map((p) => networkLabel(p.network)).join(", ") + (a.platforms.length > 3 ? ` +${a.platforms.length - 3}` : "")}</td>
              <td className="dim small">{why ? `${why}${net ? ` (${networkLabel(net)})` : ""} · ` : ""}{a.xref ? `second source ${a.xref}` : "no second source"}</td></tr>))}</tbody></table>
      </div>
    </div>
  );
}
