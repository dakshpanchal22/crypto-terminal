// Derivatives panel: funding rates and open interest across exchanges.
// Funding is the fee perpetual futures pay every few hours to keep their price
// near spot. Open interest is how many contracts are open. Both show crowd
// positioning, which spot charts cannot see.

import { useEffect, useState } from "react";
import { annualizeFunding, fetchDerivatives, formatOi, fundingSpread, fundingTone, VenueRow } from "./derivatives";

const pct = (x: number | null, d = 4) => (x === null ? "-" : (x * 100).toFixed(d) + "%");

export function DerivativesPanel({ symbol }: { symbol: string }) {
  const [rows, setRows] = useState<VenueRow[]>([]);
  const [when, setWhen] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchDerivatives(symbol).then((r) => {
        if (cancelled) return;
        setRows(r);
        setWhen(Date.now());
      });
    };
    load();
    const t = setInterval(load, 60000); // refresh once a minute
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [symbol]);

  const spread = fundingSpread(rows);
  const base = symbol.replace("USDT", "");
  const best = rows.find((r) => r.fundingRate !== null);

  return (
    <div className="panel deriv">
      <h3>Derivatives <span className="dim">(funding + open interest per venue)</span></h3>
      <table className="deriv-table">
        <thead>
          <tr><th>Venue</th><th className="r">Funding</th><th className="r">Annualized</th><th className="r">OI ({base})</th><th className="r">Mark</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.venue}>
              <td>{r.venue}</td>
              {r.error ? (
                <td colSpan={4} className="dim small">{r.error.includes("restricted") || r.error.includes("country") || r.error.includes("451") ? "blocked in this region" : r.error}</td>
              ) : (
                <>
                  <td className={"r " + ((r.fundingRate ?? 0) >= 0 ? "up" : "down")}>{pct(r.fundingRate)}</td>
                  <td className="r">{r.fundingRate === null ? "-" : pct(annualizeFunding(r.fundingRate, r.intervalHours), 1)}</td>
                  <td className="r">{formatOi(r.openInterestBase)}</td>
                  <td className="r">{r.markPrice ? r.markPrice.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "-"}</td>
                </>
              )}
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={5} className="dim">Loading venues...</td></tr>}
        </tbody>
      </table>
      {best && <p className="small dim">Funding {pct(best.fundingRate)} on {best.venue}: {fundingTone(best.fundingRate!)}.</p>}
      {spread !== null && <p className="small dim">Cross-venue funding spread: {pct(spread)} (wide spreads can mean arbitrage or stress).</p>}
      {when && <p className="small dim">Updated {new Date(when).toLocaleTimeString()}, refreshes every minute. Public data, research only.</p>}
    </div>
  );
}
