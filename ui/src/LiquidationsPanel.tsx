// Liquidations panel: forced closes on OKX and Gate (public data).
import { useEffect, useState } from "react";
import { Fresh, ReadFailed } from "./Fresh";
import { cascade, cascadeTone, fetchLiquidations, fetchLiquidationsMany, formatUsd, Liq, summarize, tone } from "./liquidations";
import { num0 } from "./format";
import { useOnScreen } from "./polling";

const WINDOWS: [string, number][] = [["1h", 3600e3], ["4h", 4 * 3600e3], ["24h", 24 * 3600e3]];
const MAJORS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];

export function LiquidationsPanel({ symbol }: { symbol: string }) {
  const [liqs, setLiqs] = useState<Liq[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [win, setWin] = useState(1);
  const [majors, setMajors] = useState<{ liqs: Liq[]; errors: string[] } | null>(null);
  const [seenAt, setSeenAt] = useState(0);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const onScreen = useOnScreen();

  useEffect(() => {
    let cancelled = false;
    setLiqs(null);
    if (!onScreen) return;
    const load = () =>
      fetchLiquidations(symbol)
        .then((r) => {
          if (cancelled) return;
          setLiqs(r.liqs);
          setErrors(r.errors);
        })
        .catch((e) => {
          // A rejected read used to leave the panel saying "reading liquidations" forever.
          if (cancelled) return;
          setLiqs([]);
          setErrors([String((e as Error)?.message ?? e).slice(0, 60)]);
          setFailAt(Date.now());
        });
    load();
    const loadMajors = () =>
      fetchLiquidationsMany(MAJORS)
        .then((r) => { if (!cancelled) { setMajors(r); setSeenAt(Date.now()); setFailAt(null); } })
        .catch((e) => {
          if (!cancelled) {
            setMajors({ liqs: [], errors: [String((e as Error)?.message ?? e).slice(0, 60)] });
            setFailAt(Date.now());
          }
        });
    loadMajors();
    const t = setInterval(load, 60000);
    const t2 = setInterval(loadMajors, 60000);
    return () => {
      cancelled = true;
      clearInterval(t);
      clearInterval(t2);
    };
  }, [symbol, retry, onScreen]);

  const s = liqs ? summarize(liqs, Date.now() - WINDOWS[win][1]) : null;
  const total = s ? s.longUsd + s.shortUsd : 0;
  return (
    <div className="panel liq">
      <h3>Liquidations <span className="dim">(OKX + Gate)</span></h3>
      {majors && (() => {
        const now = Date.now();
        const c = cascade(majors.liqs, now);
        const fresh = majors.liqs.length ? Math.round((now - Math.max(...majors.liqs.map((l) => l.time))) / 1000) : null;
        return (
          <div className="small" style={{ marginBottom: 6 }}>
            <b className={c.verdict === "forced" ? "down" : c.verdict === "elevated" ? undefined : "dim"}>Cascade read (BTC, ETH, SOL):</b>{" "}
            <span className={c.verdict === "forced" ? "down" : "dim"}>{cascadeTone(c, { unavailable: majors.errors })}</span>
            <div className="dim">
              Measured from {majors.liqs.length} venue events{seenAt ? `, newest ${fresh === null ? "none" : `${fresh}s`} old when last polled` : ""}
              {c.ratio === null ? "" : `, trailing pace ${formatUsd(c.baselinePerMin)}/min over ${Math.round(c.minutes)} min`}.
              OKX and Gate publish liquidations over REST, polled once a minute, so a cascade inside the last few seconds may not be in this count yet. Nothing is smoothed or filled in.
              {majors.errors.length ? ` Unavailable: ${majors.errors.join(", ")}.` : ""}
            </div>
          </div>
        );
      })()}
      <div className="toolbar">
        {WINDOWS.map(([n], i) => <button key={n} className={i === win ? "active" : ""} onClick={() => setWin(i)}>{n}</button>)}
      </div>
      {!s && failAt && <ReadFailed what="liquidations from the venues" why={errors.join(", ")} onRetry={() => setRetry((n) => n + 1)} />}
      {!s && !failAt && <p className="dim">reading liquidations from the venues...</p>}
      {s && (
        <>
          <div className="liq-bar" title="long vs short liquidated">
            <div className="down" style={{ width: total ? `${(s.longUsd / total) * 100}%` : "50%" }} />
            <div className="up" style={{ width: total ? `${(s.shortUsd / total) * 100}%` : "50%" }} />
          </div>
          <div className="small"><span className="down">Longs {formatUsd(s.longUsd)}</span> | <span className="up">Shorts {formatUsd(s.shortUsd)}</span> | {s.count} events</div>
          <p className="small dim">{tone(s)}</p>
          {s.biggest && <p className="small dim">Biggest: {formatUsd(s.biggest.usd)} {s.biggest.side} on {s.biggest.venue} at {num0(s.biggest.price)}</p>}
        </>
      )}
      {errors.length > 0 && <p className="small dim">Unavailable: {errors.join(", ")}.</p>}
      <Fresh at={seenAt || null} every="1 min" failedAt={failAt} />
      <p className="small dim">Venues return only their latest events, so long windows can be partial.</p>
    </div>
  );
}
