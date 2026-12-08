// Liquidations panel: forced closes on OKX and Gate (public data).
import { useEffect, useState } from "react";
import { fetchLiquidations, formatUsd, Liq, summarize, tone } from "./liquidations";

const WINDOWS: [string, number][] = [["1h", 3600e3], ["4h", 4 * 3600e3], ["24h", 24 * 3600e3]];

export function LiquidationsPanel({ symbol }: { symbol: string }) {
  const [liqs, setLiqs] = useState<Liq[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [win, setWin] = useState(1);

  useEffect(() => {
    let cancelled = false;
    setLiqs(null);
    const load = () =>
      fetchLiquidations(symbol).then((r) => {
        if (cancelled) return;
        setLiqs(r.liqs);
        setErrors(r.errors);
      });
    load();
    const t = setInterval(load, 60000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [symbol]);

  const s = liqs ? summarize(liqs, Date.now() - WINDOWS[win][1]) : null;
  const total = s ? s.longUsd + s.shortUsd : 0;
  return (
    <div className="panel liq">
      <h3>Liquidations <span className="dim">(OKX + Gate)</span></h3>
      <div className="toolbar">
        {WINDOWS.map(([n], i) => <button key={n} className={i === win ? "active" : ""} onClick={() => setWin(i)}>{n}</button>)}
      </div>
      {!s && <p className="dim">Loading...</p>}
      {s && (
        <>
          <div className="liq-bar" title="long vs short liquidated">
            <div className="down" style={{ width: total ? `${(s.longUsd / total) * 100}%` : "50%" }} />
            <div className="up" style={{ width: total ? `${(s.shortUsd / total) * 100}%` : "50%" }} />
          </div>
          <div className="small"><span className="down">Longs {formatUsd(s.longUsd)}</span> | <span className="up">Shorts {formatUsd(s.shortUsd)}</span> | {s.count} events</div>
          <p className="small dim">{tone(s)}</p>
          {s.biggest && <p className="small dim">Biggest: {formatUsd(s.biggest.usd)} {s.biggest.side} on {s.biggest.venue} at {s.biggest.price.toLocaleString("en-US")}</p>}
        </>
      )}
      {errors.length > 0 && <p className="small dim">Unavailable: {errors.join(", ")}.</p>}
      <p className="small dim">Venues return only their latest events, so long windows can be partial.</p>
    </div>
  );
}
