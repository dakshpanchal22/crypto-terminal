// Spot comparison panel: the same coin on five exchanges (public data).
import { useEffect, useState } from "react";
import { Fresh, ReadFailed } from "./Fresh";
import { EmptyNote, Reading } from "./states";
import { compare, deviations, fetchSpot, Quote, verdict } from "./spot";
import { price, pct } from "./format";
import { useOnScreen } from "./polling";

export function SpotPanel({ symbol }: { symbol: string }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [silent, setSilent] = useState<string[]>([]);
  const [at, setAt] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const onScreen = useOnScreen();

  useEffect(() => {
    let cancelled = false;
    setQuotes(null);
    if (!onScreen) return;
    const load = () =>
      fetchSpot(symbol).then((r) => {
        if (cancelled) return;
        setQuotes(r.quotes);
        setAt(Date.now());
        setErrors(r.errors);
        setSilent(r.silent);
        setFailAt(null);
      })
      .catch((e) => {
        // A rejected read used to leave the panel looking current: name the failed attempt instead.
        if (cancelled) return;
        setFailAt(Date.now());
        setErrors([String((e as Error)?.message ?? e).slice(0, 60)]);
        setSilent([]);
      });
    load();
    const t = setInterval(load, 10000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [symbol, retry, onScreen]);

  const c = quotes ? compare(quotes) : null;
  const dev = c ? Object.fromEntries(deviations(c).map((d) => [d.venue, d.pct])) : {};
  return (
    <div className="panel spot">
      <h3>Spot across exchanges <span className="dim">(OKX, Gate, Bitget, Kraken, Coinbase)</span></h3>
      {/* An empty table is not an answer: when no venue replied, say so and offer the retry. */}
      {(!c || c.quotes.length === 0) && (errors.length > 0 || failAt) && (
        errors.length >= 5
          ? <ReadFailed what="any of the five spot venues" onRetry={() => setRetry((n) => n + 1)} />
          : <p className="small warn">Some venues did not answer this time ({errors.join(", ")}). The rest of the table is read from the venues that did. <button onClick={() => setRetry((n) => n + 1)}>Try again</button></p>
      )}
      {(!c || c.quotes.length === 0) && errors.length === 0 && silent.length === 0 && !failAt && (
        <Reading what="the spot order book from five venues" onRetry={() => setRetry((n) => n + 1)} />
      )}
      {c && c.quotes.length === 0 && errors.length === 0 && silent.length > 0 && !failAt && <EmptyNote what={`All five spot venues (${silent.join(", ")})`} />}
      {c && c.quotes.length > 0 && (
        <>
          <table className="small fit-table">
            <thead><tr><th>Venue</th><th>Bid</th><th>Ask</th><th>Last</th><th>vs median</th></tr></thead>
            <tbody>
              {[...c.quotes].sort((a, b) => a.last - b.last).map((x) => (
                <tr key={x.venue}>
                  <td>{x.venue}{x.quote === "USD" ? " (USD)" : ""}</td>
                  <td>{price(x.bid)}</td>
                  <td>{price(x.ask)}</td>
                  <td>{price(x.last)}</td>
                  <td className={dev[x.venue] >= 0 ? "up" : "down"}>{pct(dev[x.venue])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small dim">{verdict(c)}</p>
        </>
      )}
      {errors.length > 0 && (
        <p className="small dim">
          {errors.join(" and ")} did not answer this time. The table above is read from the venues that did, so a missing row is that venue, not a gap in the market. <button onClick={() => setRetry((n) => n + 1)}>Try again</button>
        </p>
      )}
      <Fresh at={at} every="10 s" failedAt={failAt} />
            <p className="small dim">Research only. Ignores fees, transfer time and depth.</p>
    </div>
  );
}
