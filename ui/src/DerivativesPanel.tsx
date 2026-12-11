// Derivatives panel: funding rates and open interest across exchanges.
// Funding is the fee perpetual futures pay every few hours to keep their price
// near spot. Open interest is how many contracts are open. Both show crowd
// positioning, which spot charts cannot see.

import { useEffect, useState } from "react";
import { Fresh } from "./Fresh";
import { dirClass } from "./format";
import { annualizeFunding, fetchDerivatives, formatOi, fundingSpread, fundingTone, VenueRow } from "./derivatives";

const pct = (x: number | null, d = 4) => (x === null ? "-" : (x * 100).toFixed(d) + "%");

export function DerivativesPanel({ symbol }: { symbol: string }) {
  const [rows, setRows] = useState<VenueRow[]>([]);
  const [when, setWhen] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // Funding and open interest belong to one coin. Drop the old rows on a switch, or a slow or failed read for the
    // new coin leaves the previous coin's numbers on screen under the new symbol.
    setRows([]); setWhen(null); setFailAt(null);
    const load = () => {
      fetchDerivatives(symbol)
        .then((r) => {
          if (cancelled) return;
          setRows(r);
          setWhen(Date.now());
          setFailAt(null);
        })
        .catch(() => {
          // The rows below are the last good read; say so instead of leaving the timestamp looking current.
          if (!cancelled) setFailAt(Date.now());
        });
    };
    load();
    const t = setInterval(load, 60000); // refresh once a minute
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [symbol, nonce]);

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
                // No raw error text: what the browser or the venue said is not a fact a reader can use, and the useful
                // part is that this venue is missing from the comparison.
                <td colSpan={4} className="dim small">{r.error.includes("restricted") || r.error.includes("country") || r.error.includes("451") ? "blocked in this region, so it is missing from this comparison" : "no answer, so it is missing from this comparison"}</td>
              ) : (
                <>
                  <td className={"r " + dirClass(r.fundingRate)}>{pct(r.fundingRate)}</td>
                  <td className="r">{r.fundingRate === null ? "-" : pct(annualizeFunding(r.fundingRate, r.intervalHours), 1)}</td>
                  <td className="r">{formatOi(r.openInterestBase)}</td>
                  <td className="r">{r.markPrice ? r.markPrice.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "-"}</td>
                </>
              )}
            </tr>
          ))}
          {/* A first read that failed used to sit on "Loading venues..." forever, which is the state this pass exists
              to remove. With nothing held, the state line below the table says what happened. */}
          {rows.length === 0 && !failAt && <tr><td colSpan={5} className="dim">Reading the venues...</td></tr>}
        </tbody>
      </table>
      {rows.length > 0 && rows.every((r) => r.error) && (
        <p className="small warn">
          No venue answered, so nothing here is current and nothing is a zero.{" "}
          <button onClick={() => setNonce((n) => n + 1)}>Try again</button>
        </p>
      )}
      {rows.length === 0 && failAt && (
        <p className="small warn">
          Could not read funding and open interest. The request did not come back, so nothing here is current and
          nothing is a zero. <button onClick={() => setNonce((n) => n + 1)}>Try again</button>
        </p>
      )}
      {best && <p className="small dim">Funding {pct(best.fundingRate)} on {best.venue}: {fundingTone(best.fundingRate!)}.</p>}
      {spread !== null && <p className="small dim">Cross-venue funding spread: {pct(spread)} (wide spreads can mean arbitrage or stress).</p>}
      {/* Age only: the failure is said once, above. */}
      <Fresh at={when} every="every minute" waiting="funding and open interest from the venues" onRetry={() => setNonce((n) => n + 1)} />
    </div>
  );
}
