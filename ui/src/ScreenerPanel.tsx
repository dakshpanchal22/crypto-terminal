// Screener + heatmap panel: all OKX spot USDT pairs (public data).
import { useEffect, useState } from "react";
import { Fresh, ReadFailed } from "./Fresh";
import { EmptyNote, Reading } from "./states";
import { useProviderRetry } from "./retry";
import { breadth, fetchScreener, formatUsd, heatColor, heatmap, PRESETS, Preset, Row, screen, UnreadableAnswer } from "./screener";
import { pct, pctOf } from "./format";
import { useOnScreen } from "./polling";

const FLOORS: [string, number][] = [["$100K", 1e5], ["$1M", 1e6], ["$10M", 1e7]];

export function ScreenerPanel() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [shape, setShape] = useState(false);
  const [preset, setPreset] = useState<Preset>("gainers");
  const [floor, setFloor] = useState(1);
  const [view, setView] = useState<"table" | "map">("table");
  const [nonce, setNonce] = useState(0);
  const retry = useProviderRetry(!!err, () => setNonce((n) => n + 1));
  const onScreen = useOnScreen();

  useEffect(() => {
    let cancelled = false;
    if (!onScreen) return;
    const load = () =>
      fetchScreener()
        .then((r) => {
          if (cancelled) return;
          setRows(r);
          setAt(Date.now());
          setErr(null);
          setShape(false);
          setFailAt(null);
        })
        .catch((e) => {
          if (cancelled) return;
          if (e instanceof UnreadableAnswer) { setShape(true); setErr(null); }
          else { setErr(String(e?.message ?? e)); setShape(false); }
          setFailAt(Date.now());
        });
    load();
    const t = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [nonce, onScreen]);

  const list = rows ? screen(rows, preset, FLOORS[floor][1]) : [];
  const tiles = rows ? heatmap(rows.filter((r) => r.volUsd >= FLOORS[floor][1]), 30) : [];
  const b = rows ? breadth(tiles.map((t) => t.row)) : null;
  return (
    <div className="panel screener">
      <h3>Screener <span className="dim">(OKX spot, USDT pairs)</span></h3>
      <div className="toolbar">
        <button className={view === "table" ? "active" : ""} onClick={() => setView("table")}>Table</button>
        <button className={view === "map" ? "active" : ""} onClick={() => setView("map")}>Heatmap</button>
        <span className="dim small">min volume</span>
        {FLOORS.map(([n], i) => <button key={n} className={i === floor ? "active" : ""} onClick={() => setFloor(i)}>{n}</button>)}
      </div>
      {err && <ReadFailed what="OKX tickers" why={err} onRetry={retry.retryNow} retry={retry} />}
      {shape && (
        <p className="small warn">
          OKX answered, but not in a shape this panel can read. Nothing here is a number, and that is not the same as an empty market.{" "}
          <button onClick={retry.retryNow}>Retry</button>
        </p>
      )}
      {!rows && !err && !shape && <Reading what="OKX tickers" onRetry={retry.retryNow} />}
      {rows && rows.length === 0 && !err && <EmptyNote what="OKX" />}
      {rows && view === "table" && (
        <>
          <div className="toolbar screener-presets">
            {PRESETS.map(([k, n]) => <button key={k} className={k === preset ? "active" : ""} onClick={() => setPreset(k)}>{n}</button>)}
          </div>
          <table className="small">
            <thead><tr><th>Coin</th><th>Last</th><th>24h</th><th>Volume</th><th>Range</th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.symbol}>
                  <td>{r.symbol}</td>
                  <td>{r.last.toLocaleString("en-US", { maximumSignificantDigits: 6 })}</td>
                  <td className={r.changePct >= 0 ? "up" : "down"}>{pct(r.changePct)}</td>
                  <td>{formatUsd(r.volUsd)}</td>
                  <td title="where the price sits between the 24h low (0) and high (100)">{pctOf(r.rangePos * 100, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <p className="small dim">Nothing matches this volume floor.</p>}
        </>
      )}
      {rows && view === "map" && (
        <>
          <div className="heatmap">
            {tiles.map(({ row, weight }) => (
              <div key={row.symbol} className="heat-tile" style={{ flexGrow: weight, flexBasis: Math.max(48, weight / 40), background: heatColor(row.changePct) }} title={`${row.symbol} ${pct(row.changePct)} | vol ${formatUsd(row.volUsd)}`}>
                <b>{row.symbol}</b>
                <span>{pct(row.changePct)}</span>
              </div>
            ))}
          </div>
          {b && <p className="small dim">{b.up} up, {b.down} down ({pctOf(b.pctUp, 0)} up) among the {tiles.length} biggest coins by volume. Tile size is roughly volume, color is the 24h move (full color at 10%).</p>}
        </>
      )}
      {at !== null && <Fresh at={at} every="30 s" failedAt={failAt} />}
            <p className="small dim">Research only. Small coins on thin volume can swing a lot. Not advice.</p>
    </div>
  );
}
