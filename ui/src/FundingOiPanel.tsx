// Funding rate and open interest panel. Every number here is reported by an exchange; nothing is modelled.
// Rows marked "live" are fetched from that exchange in your browser right now.
// Rows marked "agg" come from CoinGecko's public derivatives list, which republishes several venues and can lag a few minutes.

import { useEffect, useState } from "react";
import { annualizeFunding, countdown, fetchFundingOi, fundingSpread, type FundingVenue } from "./derivdata";

const pct = (x: number | null, d = 4) => (x === null || !Number.isFinite(x) ? "-" : (x * 100).toFixed(d) + "%");
const num = (x: number | null, d = 0) => (x === null || !Number.isFinite(x) ? "-" : x.toLocaleString("en-US", { maximumFractionDigits: d }));
const usd = (x: number | null) => (x === null || !Number.isFinite(x) ? "-" : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : `$${num(x)}`);

function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return <span className="dim small">no history</span>;
  const w = 74, h = 18, min = Math.min(...data, 0), max = Math.max(...data, 0), span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / span) * h}`).join(" ");
  const zero = h - ((0 - min) / span) * h;
  return (
    <svg width={w} height={h} role="img" aria-label="Recent funding readings">
      <line x1={0} x2={w} y1={zero} y2={zero} stroke="#555" strokeWidth="1" strokeDasharray="2 2" />
      <polyline points={pts} fill="none" stroke="#ffa21f" strokeWidth="1.4" />
    </svg>
  );
}

export function FundingOiPanel({ symbol }: { symbol: string }) {
  const base = symbol.replace(/(USDT|USDC|USD)$/i, "");
  const [rows, setRows] = useState<FundingVenue[]>([]);
  const [when, setWhen] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let dead = false;
    const load = () => fetchFundingOi(base).then((r) => { if (!dead) { setRows(r); setWhen(Date.now()); setBusy(false); } }).catch(() => { if (!dead) setBusy(false); });
    load();
    const t = setInterval(load, 60000);
    return () => { dead = true; clearInterval(t); };
  }, [base]);

  const spread = fundingSpread(rows);
  const totalOi = rows.reduce((a, r) => a + (r.oiUsd ?? 0), 0);
  const missing = rows.filter((r) => r.funding === null && r.oiUsd === null && r.oiCcy === null);

  return (
    <div className="panel deriv">
      <h3>Funding &amp; open interest <span className="dim">({base} perpetuals)</span></h3>
      <table className="deriv-table">
        <thead>
          <tr><th>Venue</th><th className="r">Funding</th><th className="r">Ann.</th><th className="r">Next</th><th className="r">Open interest</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.venue + r.source}>
              <td title={`${r.venue}: ${r.source === "direct" ? "fetched from the exchange just now" : "CoinGecko's public derivatives list, cached upstream"}${r.mark !== null ? `, last ${num(r.mark, 1)}` : ""}`}>{r.venue}<span className="dim small">{r.source === "direct" ? " ·live" : " ·agg"}</span></td>
              <td className={"r " + ((r.funding ?? 0) >= 0 ? "up" : "down")}>{pct(r.funding)}</td>
              <td className="r">{r.funding === null ? "-" : pct(annualizeFunding(r.funding, r.intervalHours), 1)}</td>
              <td className="r">{countdown(r.nextFunding, when ?? Date.now())}</td>
              <td className="r">{r.oiUsd !== null ? usd(r.oiUsd) : r.oiCcy !== null ? num(r.oiCcy, 0) + " " + base : "-"}{r.oiUsd !== null && r.oiCcy !== null && <span className="dim small" style={{ display: "block" }}>{num(r.oiCcy, 0)} {base}</span>}</td>
            </tr>
          ))}
          {busy && rows.length === 0 && <tr><td colSpan={5} className="dim">Loading funding and open interest...</td></tr>}
          {!busy && rows.length === 0 && <tr><td colSpan={5} className="dim">No venue answered. Nothing is filled in when a source does not report.</td></tr>}
        </tbody>
      </table>
      <div className="small" style={{ display: "grid", gap: 2, marginTop: 4 }}>
        <b>Funding history (last 24 readings, oldest left)</b>
        {rows.filter((r) => r.source === "direct").map((r) => {
          const h = r.history, lo = h.length ? Math.min(...h) : null, hi = h.length ? Math.max(...h) : null, avg = h.length ? h.reduce((a, b) => a + b, 0) / h.length : null;
          return (<div key={r.venue} style={{ display: "flex", gap: 6, alignItems: "center" }}><span style={{ width: 46 }}>{r.venue}</span><Spark data={h} /><span className="dim">{h.length ? `${pct(lo)} to ${pct(hi)}, mean ${pct(avg)}` : "not reported"}</span></div>);
        })}
      </div>
      {spread && <p className="small dim">Funding spread {pct(spread.spread)}: {spread.high.venue} pays the most ({pct(spread.high.funding)}), {spread.low.venue} the least ({pct(spread.low.funding)}). A wide spread is a positioning difference, not a trade signal.</p>}
      {totalOi > 0 && <p className="small dim">Open interest across the {rows.filter((r) => r.oiUsd !== null).length} rows that report it: {usd(totalOi)}. Sum of the venues shown, not the whole market.</p>}
      {missing.length > 0 && <p className="small dim">No data from {missing.map((m) => m.venue).join(", ")} right now{missing.some((m) => m.error) ? ` (${missing.filter((m) => m.error).map((m) => `${m.venue}: ${m.error}`).join("; ")})` : ""}.</p>}
      <p className="small dim">Live rows are read straight from that exchange in your browser. Agg rows are CoinGecko's republished figures and can lag. Funding is per interval as the venue reports it; annualised just repeats that rate, so it is an assumption, not a forecast. Open interest is the current snapshot only: none of these free feeds publish open interest history, so there is no change-over-time line here.</p>
      {when && <p className="small dim">Updated {new Date(when).toLocaleTimeString()}, refreshes every minute. Public market data, research only.</p>}
    </div>
  );
}
