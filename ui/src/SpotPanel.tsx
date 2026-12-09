// Spot comparison panel: the same coin on five exchanges (public data).
import { useEffect, useState } from "react";
import { compare, deviations, fetchSpot, Quote, verdict } from "./spot";

export function SpotPanel({ symbol }: { symbol: string }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    setQuotes(null);
    const load = () =>
      fetchSpot(symbol).then((r) => {
        if (cancelled) return;
        setQuotes(r.quotes);
        setErrors(r.errors);
      });
    load();
    const t = setInterval(load, 10000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [symbol]);

  const c = quotes ? compare(quotes) : null;
  const dev = c ? Object.fromEntries(deviations(c).map((d) => [d.venue, d.pct])) : {};
  return (
    <div className="panel spot">
      <h3>Spot across exchanges <span className="dim">(OKX, Gate, Bitget, Kraken, Coinbase)</span></h3>
      {!c && <p className="dim">reading the spot order book...</p>}
      {c && (
        <>
          <table className="small">
            <thead><tr><th>Venue</th><th>Bid</th><th>Ask</th><th>Last</th><th>vs median</th></tr></thead>
            <tbody>
              {[...c.quotes].sort((a, b) => a.last - b.last).map((x) => (
                <tr key={x.venue}>
                  <td>{x.venue}{x.quote === "USD" ? " (USD)" : ""}</td>
                  <td>{x.bid.toLocaleString("en-US")}</td>
                  <td>{x.ask.toLocaleString("en-US")}</td>
                  <td>{x.last.toLocaleString("en-US")}</td>
                  <td className={dev[x.venue] >= 0 ? "up" : "down"}>{dev[x.venue].toFixed(3)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small dim">{verdict(c)}</p>
        </>
      )}
      {errors.length > 0 && <p className="small dim">Unavailable: {errors.join(", ")}.</p>}
      <p className="small dim">Research only. Ignores fees, transfer time and depth.</p>
    </div>
  );
}
