import { useEffect, useState } from "react";
import { cachedJson } from "./profile";
import { dexNetworksUrl, dexUrl, parseDexPools, parseNetworks, poolFlags, type DexPool } from "./dex";
import { pct, usdShort } from "./format";
import { networkLabel } from "./registry";
import { ago } from "./news";

export function DexView() {
  const [kind, setKind] = useState<"trending" | "new">("trending");
  const [net, setNet] = useState<string | null>(null);
  const [nets, setNets] = useState<{ id: string; name: string }[]>([]);
  const [pools, setPools] = useState<DexPool[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // A network list that silently empties leaves the selector looking like the venue has no chains.
  const [netErr, setNetErr] = useState<string | null>(null);

  useEffect(() => { cachedJson<unknown>(dexNetworksUrl, 3600_000).then(({ data }) => { setNets(parseNetworks(data)); setNetErr(null); }).catch((e) => setNetErr(String(e?.message ?? e))); }, []);
  useEffect(() => {
    let dead = false; setPools(null); setErr(null);
    cachedJson<unknown>(dexUrl(kind, net), 60_000).then(({ data }) => { if (!dead) setPools(parseDexPools(data)); }).catch((e) => { if (!dead) setErr(String(e.message ?? e)); });
    return () => { dead = true; };
  }, [kind, net]);

  return (
    <div className="page">
      <div className="panel">
        <h3>DEX pools <small>GeckoTerminal public data, cached 1 min</small></h3>
        <div className="warn">New and trending pools are where most token scams live. The flags below are simple rules of thumb, not a safety check. No flags does not mean safe.</div>
        <div className="toolbar">
          {(["trending", "new"] as const).map((k) => <button key={k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>{k}</button>)}
          <select aria-label="Network" value={net ?? ""} onChange={(e) => setNet(e.target.value || null)}>
            <option value="">All networks</option>{nets.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
        </div>
        {err && <div className="warn">Unavailable: {err}</div>}
        {nets.length === 0 && <div className="small dim">{netErr ? `GeckoTerminal\u2019s network list did not answer (${netErr}), so only "all networks" can be searched.` : "Reading GeckoTerminal networks..."}</div>}
        {!pools && !err && <div className="dim">reading GeckoTerminal pools...</div>}
        {pools && pools.length === 0 && <div className="dim">No pools returned.</div>}
        {pools && pools.length > 0 && <table><thead><tr><th>Pool</th><th>Network</th><th>DEX</th><th>Liquidity</th><th>24h volume</th><th>24h</th><th>Age</th><th>Flags</th></tr></thead><tbody>
          {pools.map((p) => { const fl = poolFlags(p); return (
            <tr key={p.network + p.address}><td>{p.name}</td><td>{networkLabel(p.network)}</td><td className="dim">{p.dex}</td><td>{usdShort(p.liquidityUsd)}</td><td>{usdShort(p.volume24hUsd)}</td>
              <td className={(p.change24hPct ?? 0) >= 0 ? "up" : "down"}>{pct(p.change24hPct)}</td><td className="dim">{p.createdAt ? ago(p.createdAt) : "n/a"}</td><td className={fl.length ? "down small" : "dim small"}>{fl.length ? fl.join("; ") : "none"}</td></tr>); })}
        </tbody></table>}
      </div>
    </div>
  );
}
