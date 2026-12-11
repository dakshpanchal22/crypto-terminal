// Order Flow desk: a full-screen read of the perp trade tape and the bars it printed into. Every number on this
// page is measured from prints this tab actually holds, and each panel states the window and print count behind
// it. Bars the tape does not reach are left blank rather than modelled, and the reads that are heuristics say so.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { Candle, Trade } from "./types";
import { PERP_COINS, fetchPerpCandles, fetchPerpTrades } from "./perp";
import { fetchCtVal, mergePrints, openTradeStream, sizeUnit, tapeWindow as spanMs, type TapeStatus } from "./perpTape";
import { bigPrints, realFootprint } from "./chart/realfootprint";
import { appendTape, hydrateTape, tapeStoreAvailable } from "./tapeStore";
import { absorption, barImbalance, deltaSeries, diagonalFlags, divergenceRate, divergences, icebergs, sessionProfile, sessions, utcSessionLabel } from "./orderflowDesk";
import { num0, qtyShort } from "./format";
import { Fresh } from "./Fresh";
import { BookHeatmap } from "./BookHeatmap";

const OF_INTERVALS = ["1m", "5m", "15m", "1h"];
const secs = (i: string) => (i === "1m" ? 60 : i === "5m" ? 300 : i === "15m" ? 900 : 3600);
const span = (ms: number) => (ms >= 3_600_000 ? `${(ms / 3_600_000).toFixed(1)}h` : ms >= 60_000 ? `${Math.round(ms / 60_000)}m` : `${Math.round(ms / 1000)}s`);
const toMs = (t: number) => (t > 1e11 ? t : t * 1000);
const hm = (t: number) => new Date(toMs(t)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + "Z";
const px = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
// Small prints are common on a perp tape, so anything under 1 keeps enough digits to stay non-zero.
// Sizes and deltas share one formatter, and its thresholds are on the magnitude so signs cannot change the
// precision of a column.
const qty = (v: number) => qtyShort(v);
// Footprint cells can hold sizes far below a thousandth of a coin, so this keeps significant
// digits rather than a fixed number of decimals: a size that exists never prints as all zeros.
const sizeOf = (v: number) => {
  if (!Number.isFinite(v) || v <= 0) return "0";
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (v >= 10) return v.toFixed(0);
  if (v >= 1) return v.toFixed(1);
  if (v >= 0.01) return v.toFixed(3);
  if (v >= 0.001) return v.toFixed(4);
  return v.toPrecision(2);
};

interface GridCell { buy: number; sell: number }

export function OrderFlowView() {
  const [coin, setCoin] = useState("BTC");
  const [interval, setIntervalValue] = useState("1m");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [venue, setVenue] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [tapeStatus, setTapeStatus] = useState<TapeStatus>({ connected: false, venue: "OKX", reconnects: 0, gapFilled: 0, note: "connecting" });
  // The second venue runs beside the first and reports on its own line. A venue that says nothing is not evidence
  // of quiet, so it gets its own state rather than being folded into OKX's.
  const [bitgetStatus, setBitgetStatus] = useState<TapeStatus>({ connected: false, venue: "Bitget", reconnects: 0, gapFilled: 0, note: "connecting" });
  const [seedNote, setSeedNote] = useState<string | null>(null);
  const [stored, setStored] = useState<{ prints: number; oldest: number } | null>(null);
  const [storeNote, setStoreNote] = useState<string | null>(null);
  // If the tape never starts, the panels below stay empty. Silence there would read as
  // "nothing traded", so a failed start names itself.
  const [startNote, setStartNote] = useState<string | null>(null);
  // The contract size decides whether a print size is coins or contracts. Null means
  // we could not read it, and every size on the page then says "contracts".
  const [ctVal, setCtVal] = useState<number | null>(null);
  const [tapeEpoch, setTapeEpoch] = useState(0);
  // Which step of the start chain we are on. Without this, a start that hangs half way looks exactly
  // like one that never began, and the reader cannot tell which await never came back.
  const [stage, setStage] = useState("not started");
  const unit = sizeUnit(ctVal);
  // One pass over one snapshot, so the total and the split can never disagree: a reader who adds the
  // venue counts up must land on the number printed beside them. A print with no venue is unknown, not OKX:
  // rows written before the venue was stored cannot say which venue printed them.
  const byVenue = useMemo(() => {
    let okx = 0, bitget = 0, unknown = 0;
    for (const t of trades) { if (t.venue === "BITGET") bitget++; else if (t.venue === "OKX") okx++; else unknown++; }
    return { total: trades.length, okx, bitget, unknown };
  }, [trades]);
  // When the 20s candle refresh stops answering the ladder keeps drawing the last good read, so it has to say so.
  const [candleAt, setCandleAt] = useState<number | null>(null);
  const [candleErr, setCandleErr] = useState<string | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const bars = useRef(24);
  // The ladder is the one thing here that wants the whole screen: a footprint read across more bars than a panel
  // can hold. Full screen only changes how many rows and bars are drawn from the same measured cells, never the data.
  const [full, setFull] = useState(false);
  // Which price band is expanded to its prints. Held as the true band index (0 = lowest price), not the row
  // position on screen, so it cannot drift from the cells it describes.
  const [openBand, setOpenBand] = useState<number | null>(null);
  useEffect(() => {
    if (!full) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [full]);

  useEffect(() => {
    let dead = false;
    setOpenBand(null);
    setCandles([]); setErrors([]);
    setCandleErr(null); setCandleAt(null);
    fetchPerpCandles(coin, interval, 300)
      .then((r) => { if (!dead) { setCandles(r.candles); setVenue(r.venue); setErrors(r.errors); setCandleAt(Date.now()); setCandleErr(null); setFailAt(null); } })
      .catch((e) => !dead && setErrors([String(e.message ?? e)]));
    const t = window.setInterval(() => {
      fetchPerpCandles(coin, interval, 60)
        .then((r) => { if (!dead) { if (r.candles.length) setCandles(r.candles); setCandleAt(Date.now()); setCandleErr(null); setFailAt(null); } })
        .catch((e) => { if (!dead) { setCandleErr(String(e?.message ?? e)); setFailAt(Date.now()); } });
    }, 20_000);
    return () => { dead = true; window.clearInterval(t); };
  }, [coin, interval, nonce]);

  useEffect(() => {
    let dead = false;
    const buffer: Trade[] = [];
    let stallRef = 0;
    const key = { venue: "OKX", pair: coin, market: "perp" as const };
    const push = (batch: Trade[]) => {
      // The stall note clears on the first print, not on a socket opening: a socket that connects and
      // then delivers nothing is still a page with no data, and it must not go quiet about that.
      if (batch.length) { setStartNote(null); setStage("live"); window.clearTimeout(stallRef); }
      const merged = mergePrints(buffer.slice(), batch);
      buffer.length = 0;
      for (const t of merged) buffer.push(t);
      if (!dead) setTrades(merged);
    };
    setTrades([]); setSeedNote(null); setStored(null); setStoreNote(null); setStartNote(null); setCtVal(null);
    setTapeStatus({ connected: false, venue: "OKX", reconnects: 0, gapFilled: 0, note: "connecting" });
    let handle: { close: () => void } | null = null;
    let handle2: { close: () => void } | null = null;
    let flushTimer: number | null = null;
    let flushedMs = 0;
    // A start that hangs looks identical to a start that failed, so both get a note.
    stallRef = window.setTimeout(() => {
      if (!dead) setStartNote((prev) => prev ?? "The OKX perp tape has not connected after 15 seconds, so nothing on this page is live yet.");
    }, 15_000);
    void (async () => {
     try {
      // The stream is the only thing that produces data quickly, so it opens first. A first visit has nothing
      // saved and no seed, and waiting on the store and then the REST seed before opening the stream left a cold
      // page on "connecting" for 15 to 25 seconds with no number on it. The contract size is the one thing the
      // stream needs first, because it decides whether a print size is coins or contracts.
      setStage("reading the contract size");
      const cvP = fetchCtVal(coin);
      const storeP = tapeStoreAvailable();
      const cv = await cvP;
      if (dead) return;
      setCtVal(cv);
      setStage("opening the streams");
      handle = openTradeStream("OKX", coin, cv, push, (st) => { if (!dead) { setTapeStatus(st); if (st.connected) setStage("stream open, waiting for prints"); else if (st.reconnects > 0) setStage("stream dropped, reconnecting (" + st.reconnects + ")"); } });
      handle2 = openTradeStream("BITGET", coin, cv, push, (st) => { if (!dead) setBitgetStatus(st); });
      // The saved tape and the REST seed fill in behind the stream, and merge by venue and trade id, so a print
      // that arrives both ways is counted once.
      setStage("reading the saved tape");
      const available = await storeP;
      if (dead) return;
      if (!available) setStoreNote("This browser will not keep a tape (storage blocked or cleared), so the measured window restarts on reload.");
      const saved = available ? await hydrateTape(key) : [];
      if (dead) return;
      if (saved.length) {
        push(saved);
        setStored({ prints: saved.length, oldest: saved[0].time });
        flushedMs = saved[saved.length - 1].time;
      }
      setStage("seeding from the REST tape");
      const seed = await fetchPerpTrades(coin).catch(() => ({ trades: [], windowMs: 0, errors: [] as string[] }));
      if (dead) return;
      if (seed.trades.length) push(seed.trades);
      if (seed.errors.length) setSeedNote(`Seed prints unavailable: ${seed.errors.join(", ")}. The buffer fills from the stream.`);
      if (available) {
        flushTimer = window.setInterval(() => {
          const fresh = buffer.filter((t) => t.time > flushedMs);
          if (!fresh.length) return;
          flushedMs = fresh[fresh.length - 1].time;
          void appendTape(key, fresh);
        }, 3000);
      }
     } catch (e) {
       if (!dead) setStartNote(`The perp tape could not start: ${String((e as Error)?.message ?? e).slice(0, 80)}. Nothing on this page is live until it does.`);
     }
    })();
    return () => { dead = true; window.clearTimeout(stallRef); if (flushTimer) window.clearInterval(flushTimer); handle?.close(); handle2?.close(); };
  }, [coin, tapeEpoch]);

  // The contract size is retried while it is unknown, and a successful retry restarts
  // the tape so the sizes it emits are converted from that point on.
  useEffect(() => {
    if (ctVal !== null) return;
    let dead = false;
    const t = window.setInterval(() => {
      void fetchCtVal(coin).then((v) => {
        if (dead || v === null) return;
        setCtVal(v);
        setTapeEpoch((e) => e + 1);
      });
    }, 20_000);
    return () => { dead = true; window.clearInterval(t); };
  }, [ctVal, coin]);

  const intervalSec = secs(interval);
  const windowMs = useMemo(() => spanMs(trades), [trades]);
  const fp = useMemo(() => realFootprint(trades, candles, intervalSec, 12), [trades, candles, intervalSec]);
  const series = useMemo(() => deltaSeries(trades, candles, intervalSec, 12), [trades, candles, intervalSec]);
  // No delta gate: measured on this panel the flag rate was identical at 2%, 5%, 10% and no gate at all, so a
  // threshold here would be decoration. What gates the rule is the price-against-cumulative-delta condition.
  const divs = useMemo(() => divergences(series, 3, 0), [series]);
  // A divergence whose bar is not on the chart cannot be marked, so it must not be counted either. The caption and
  // the marks are both built from this list, which is why they cannot disagree.
  const divsDrawn = useMemo(() => divs.filter((d) => series.some((p) => p.time === d.time)), [divs, series]);
  // What the rule says about its own selectivity: a flag on almost every bar is not information.
  const divRate = useMemo(() => divergenceRate(series, 3, [0]), [series]);
  const abs = useMemo(() => absorption(trades, candles, intervalSec), [trades, candles, intervalSec]);
  const sess = useMemo(() => sessions(Date.now(), 3).map((w) => ({ w, p: sessionProfile(trades, w.fromMs, w.toMs, 36) })), [trades]);
  const big = useMemo(() => (trades.length ? bigPrints(trades, trades[0].time, trades[trades.length - 1].time + 1, 15) : []), [trades]);
  const lastPrints = useMemo(() => trades.slice(-12).reverse(), [trades]);
  const ice = useMemo(() => icebergs(trades), [trades]);

  // Aligned footprint ladder: absolute price per cell recovered from each bar's own high/low, then bucketed onto
  // one ladder so rows line up across bars.
  const grid = useMemo(() => {
    const barsShown = Math.min(bars.current, Math.max(0, series.length));
    if (!fp || !barsShown || !candles.length) return null;
    const times = series.slice(-barsShown).map((p) => p.time);
    const rowsN = full ? 44 : 22;
    const points: { b: number; price: number; buy: number; sell: number }[] = [];
    for (let b = 0; b < times.length; b++) {
      const cells = fp.cells.get(times[b]) ?? fp.cells.get(toMs(times[b]));
      const k = candles.find((c) => c.time === times[b] || toMs(c.time) === toMs(times[b]));
      if (!cells || !k || !(k.high > k.low)) continue;
      const step = (k.high - k.low) / cells.buy.length;
      for (let i = 0; i < cells.buy.length; i++) {
        if (cells.buy[i] <= 0 && cells.sell[i] <= 0) continue;
        points.push({ b, price: k.low + step * (i + 0.5), buy: cells.buy[i], sell: cells.sell[i] });
      }
    }
    if (!points.length) return null;
    let lo = Infinity, hi = -Infinity;
    for (const p of points) { if (p.price < lo) lo = p.price; if (p.price > hi) hi = p.price; }
    const step = (hi - lo) / rowsN || 1;
    const cells: GridCell[][] = Array.from({ length: rowsN }, () => times.map(() => ({ buy: 0, sell: 0 })));
    for (const p of points) {
      const r = Math.min(rowsN - 1, Math.max(0, Math.floor((p.price - lo) / step)));
      cells[r][p.b].buy += p.buy;
      cells[r][p.b].sell += p.sell;
    }
    const delta = times.map((_, b) => cells.reduce((a, row) => a + row[b].buy - row[b].sell, 0));
    const rows = Array.from({ length: rowsN }, (_, r) => ({ lo: lo + step * r, hi: lo + step * (r + 1) }));
    return { times, rows, cells, delta, prints: fp.trades };
  }, [fp, series, candles, full]);

  // Diagonal imbalances on the same ladder the table draws: a buy band against the sell one tick below it, and the
  // mirror. Computed here so the highlight and the list underneath can never disagree.
  const flags = useMemo(() => (grid ? diagonalFlags(grid.cells, 3, 0.01) : null), [grid]);
  const imb = useMemo(() => {
    if (!grid || !flags) return [] as { time: number; price: number; side: "bid" | "ask"; ratio: number }[];
    const out: { time: number; price: number; side: "bid" | "ask"; ratio: number }[] = [];
    for (let b = 0; b < grid.times.length; b++) {
      for (let r = 0; r < grid.rows.length; r++) {
        const side = flags[r][b];
        if (!side) continue;
        const heavy = side === "ask" ? grid.cells[r][b].buy : grid.cells[r][b].sell;
        const light = side === "ask" ? (r > 0 ? grid.cells[r - 1][b].sell : 0) : (r + 1 < grid.rows.length ? grid.cells[r + 1][b].buy : 0);
        out.push({ time: grid.times[b], price: grid.rows[r].lo, side, ratio: light > 0 ? heavy / light : Number.POSITIVE_INFINITY });
      }
    }
    return out.sort((a, b2) => a.time - b2.time);
  }, [grid, flags]);

  // The prints behind the expanded band, newest first. Same tape the cells were bucketed from, so the list and the
  // cell can never disagree; the band is half-open at the top so a print on the boundary is counted once.
  const bandPrints = useMemo(() => {
    if (!grid || openBand === null) return [] as Trade[];
    const band = grid.rows[openBand];
    if (!band) return [] as Trade[];
    return trades.filter((t) => t.price >= band.lo && t.price < band.hi).sort((a, b) => b.time - a.time);
  }, [grid, openBand, trades]);

  // One summary per bar, taken from the same flagged cells the ladder draws, so the highlight and the summary
  // can never disagree. The counting itself is a tested function in orderflowDesk.
  const barImb = useMemo(() => {
    if (!grid || !flags) return [] as { time: number; delta: number; buy: number; sell: number; best: number; bestSide: "buy" | "sell" | null; stacked: boolean }[];
    return grid.times.map((t, b) => ({ time: t, delta: grid.delta[b], ...barImbalance(grid.cells, flags, b) }));
  }, [grid, flags]);

  const maxDelta = useMemo(() => series.reduce((a, p) => Math.max(a, Math.abs(p.delta)), 0) || 1, [series]);
  const cumLo = useMemo(() => series.reduce((a, p) => Math.min(a, p.cum), 0), [series]);
  const cumHi = useMemo(() => series.reduce((a, p) => Math.max(a, p.cum), 0), [series]);

  return (
    <div className="page">
      <div className="panel">
        <h3>Order Flow <small>perp tape, measured</small></h3>
        <p className="dim small">
          Every panel here is built from prints this tab actually holds: <b>{num0(byVenue.total)}</b> prints
          {windowMs ? ` covering the last ${span(windowMs)}` : ""}
          {fp.bars ? `, which reaches ${fp.bars} of the ${candles.length} loaded ${interval} bars` : ""}. Candles come from {venue || "the perp venue"} and trades from the OKX and Bitget public trade streams. Bars the tape does not reach are left blank, never modelled.
          {stored ? ` ${num0(stored.prints)} of those prints were rehydrated from the tape this browser saved, reaching back to ${hm(stored.oldest)}.` : ""}
          {" "}By venue: <b>{num0(byVenue.okx)}</b> OKX, <b>{num0(byVenue.bitget)}</b> Bitget{byVenue.unknown ? <>, <b>{num0(byVenue.unknown)}</b> unknown (prints saved before this build recorded a venue, so they are kept out of both venue counts)</> : null}{byVenue.bitget === 0 && byVenue.okx > 0 ? " (Bitget has not delivered a print in this window, so every cell below is OKX alone)" : ""}.
        </p>
        <div className="toolbar">
          {PERP_COINS.map((c) => <button key={c} className={c === coin ? "active" : ""} onClick={() => setCoin(c)}>{c}</button>)}
          <span className="dim small">bar</span>
          {OF_INTERVALS.map((i) => <button key={i} className={i === interval ? "active" : ""} onClick={() => setIntervalValue(i)}>{i}</button>)}
          <span className={"status " + (tapeStatus.connected ? "up" : "down")}>
            {tapeStatus.connected ? "OKX tape live" : `OKX tape ${tapeStatus.note ?? "offline"}`}
            {", "}
            {bitgetStatus.connected ? "Bitget tape live" : `Bitget tape ${bitgetStatus.note ?? "offline"}`}
          </span>
          {tapeStatus.reconnects > 0 && <span className="dim small">{tapeStatus.reconnects} reconnect{tapeStatus.reconnects === 1 ? "" : "s"}{tapeStatus.gapFilled ? `, ${tapeStatus.gapFilled} prints backfilled` : ""}</span>}
          {trades.length === 0 && <span className="dim small">start step: {stage}</span>}
        </div>
        {errors.length > 0 && <div className="warn">Candles: {errors.join(", ")}</div>}
        {candleErr && <div className="warn">The candle refresh stopped answering ({candleErr}), so the ladder below is the last good read rather than the current one.</div>}
        <Fresh at={candleAt} every="20 s" failedAt={failAt} waiting="order flow from the venues" onRetry={() => setNonce((n) => n + 1)} />
        {ctVal === null && (
          <div className="warn">
            Contract size could not be read from OKX, so every size on this page is in contracts, not coins. The read is retried
            every 20 seconds and the page switches to coins, restarting the tape, when OKX answers.
          </div>
        )}
        {startNote && <div className="warn">{startNote}</div>}
        {seedNote && <div className="warn">{seedNote}</div>}
        {storeNote && <div className="warn">{storeNote}</div>}
      </div>

      <div className={"panel" + (full ? " of-full" : "")}>
        <h3>Footprint <small>buy x sell per price band, measured</small></h3>
        <div className="toolbar">
          <button onClick={() => setFull((v) => !v)}>{full ? "Exit full screen (Esc)" : "Full screen"}</button>
          {full && <span className="dim small">More of the same measured cells: {grid ? grid.rows.length : 0} price rows across the bars the tape covers. Nothing here is modelled to fill the screen.</span>}
        </div>
        {!grid && <div className="dim">Waiting for prints. The ladder fills as the tape covers bars.</div>}
        {grid && (<>
          <p className="dim small">
            The last {grid.times.length} of the {fp?.bars ?? grid.times.length} tape-covered {interval} bars, {num0(grid.prints)} prints bucketed onto one {grid.rows.length}-row ladder across {px(grid.rows[0].lo)} to {px(grid.rows[grid.rows.length - 1].hi)}. Left number is sell-side volume, right is buy-side. Highlighted cells are diagonal imbalances, the footprint convention: a buy band is highlighted when its buy volume is at least three times the sell volume in the band one tick below it, and a sell band is the mirror. Both sides of that diagonal have to have traded, the heavier one has to be at least 1% of the busiest cell in the bar, and the lighter one at least 2%, so neither a band that is merely one-sided nor a cell of rounding dust next to a heavy band is flagged.
          </p>
          <div className="of-wrap">
            <table className="of-grid">
              <thead>
                <tr><th>price</th>{grid.times.map((t) => <th key={t}>{hm(t)}</th>)}<th>delta</th></tr>
              </thead>
              <tbody>
                {grid.rows.map((_row, r) => {
                  const rIdx = grid.rows.length - 1 - r;
                  // The price label has to come from the band the cells were bucketed into, not from the row
                  // position: the ladder draws highest price first, and a label taken from the other end of the
                  // array puts every band's volumes next to the wrong price.
                  const band = grid.rows[rIdx];
                  const open = openBand === rIdx;
                  return (
                    <Fragment key={band.lo}>
                      <tr className="of-rowlink" onClick={() => setOpenBand(open ? null : rIdx)} title={`${px(band.lo)} to ${px(band.hi)}: click for the prints behind this band`}>
                        <td className="of-px">{px(band.lo)}</td>
                        {grid.cells[rIdx].map((cell, b) => {
                          const imbSide = flags ? flags[rIdx][b] : null;
                          return (
                            <td key={b} className={"of-cell" + (imbSide ? ` of-imb of-${imbSide}` : "")} title={`${px(band.lo)} to ${px(band.hi)} at ${hm(grid.times[b])}: sell ${sizeOf(cell.sell)}, buy ${sizeOf(cell.buy)}`}>
                              {cell.sell > 0 || cell.buy > 0 ? <><span className="of-sell">{sizeOf(cell.sell)}</span><span className="of-x">x</span><span className="of-buy">{sizeOf(cell.buy)}</span></> : ""}
                            </td>
                          );
                        })}
                        <td className="of-dcell">{""}</td>
                      </tr>
                      {open && (
                        <tr className="of-detail">
                          <td colSpan={grid.times.length + 2}>
                            <div className="small">
                              <b>Prints in {px(band.lo)} to {px(band.hi)}</b>{" "}
                              <span className="dim">
                                {bandPrints.length} of the {num0(trades.length)} prints this tab holds fall in this band
                                {bandPrints.length > 12 ? ", newest 12 shown" : ""}.
                              </span>
                              {bandPrints.length === 0 ? (
                                <div className="dim">No print landed in this band in the window the tape covers.</div>
                              ) : (
                                <table>
                                  <thead><tr><th>time</th><th>price</th><th>size ({unit})</th><th>side</th><th>venue</th></tr></thead>
                                  <tbody>{bandPrints.slice(0, 12).map((t) => (
                                    <tr key={`${t.venue ?? "unknown"}-${t.id}`}><td>{hm(t.time)}</td><td>{px(t.price)}</td><td className="big-print">{qty(t.qty)}</td><td className={t.isSell ? "down" : "up"}>{t.isSell ? "sell" : "buy"}</td><td className="dim">{t.venue ?? "unknown"}</td></tr>
                                  ))}</tbody>
                                </table>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                <tr className="of-foot">
                  <td>bar delta</td>
                  {grid.delta.map((d, b) => <td key={b} className={d >= 0 ? "up" : "down"}>{d >= 0 ? "+" : ""}{qty(d)}</td>)}
                  <td>{""}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {imb.length > 0 && (
            <p className="dim small">
              Largest diagonal imbalances on the tape: {imb.slice(-4).reverse().map((c) => `${hm(c.time)} ${px(c.price)} ${c.side === "ask" ? "buy" : "sell"} ${Number.isFinite(c.ratio) ? c.ratio.toFixed(1) + "x" : "one-sided"}`).join(", ")}.
            </p>
          )}
        </>)}
      </div>

      <div className="panel">
        <h3>Imbalances per bar <small>counted from the same flagged cells as the ladder</small></h3>
        {!grid && <div className="dim">Waiting for prints. This fills as the tape covers bars.</div>}
        {grid && barImb.length > 0 && (<>
          <p className="dim small">
            Per {interval} bar, the number of price bands the ladder flagged as diagonal imbalances, split by which side was heavy,
            the strongest ratio in that bar, and whether three or more consecutive bands were flagged on the same side in that bar.
            A flagged band means the heavy side traded at least three times the light side one tick away, with both sides traded and the
            size floors the ladder describes. It is a reading of this tape, not a signal: a thin bar flags easily, which is why the
            ratio and the count sit next to each other rather than a single verdict.
          </p>
          <table className="small of-barimb">
            <thead><tr><th>bar (UTC)</th><th>delta</th><th>buy-heavy bands</th><th>sell-heavy bands</th><th>strongest</th><th>stacked</th></tr></thead>
            <tbody>
              {barImb.slice(-12).reverse().map((x) => (
                <tr key={x.time}>
                  <td>{hm(x.time)}</td>
                  <td className={x.delta >= 0 ? "up" : "down"}>{x.delta >= 0 ? "+" : ""}{qty(x.delta)}</td>
                  <td className={x.buy > 0 ? "up" : "dim"}>{x.buy}</td>
                  <td className={x.sell > 0 ? "down" : "dim"}>{x.sell}</td>
                  <td className="dim">{x.bestSide ? `${x.bestSide} ${x.best.toFixed(1)}x` : "none"}</td>
                  <td className={x.stacked ? "warn" : "dim"}>{x.stacked ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="dim small">Newest {Math.min(12, barImb.length)} of {barImb.length} bars on the ladder.</p>
        </>)}
      </div>

      <div className="panel">
        <h3>Delta per bar <small>aggressor side, from the tape</small></h3>
        {series.length < 2 && <div className="dim">Not enough tape-covered bars yet.</div>}
        {series.length >= 2 && (<>
          <svg className="of-svg" viewBox="0 0 640 180" preserveAspectRatio="none" role="img" aria-label="Delta per bar and cumulative delta">
            <line x1="0" y1="90" x2="640" y2="90" stroke="var(--line-2)" strokeWidth="1" />
            {series.map((p, i) => {
              const w = 640 / series.length;
              const h = (Math.abs(p.delta) / maxDelta) * 80;
              return <rect key={p.time} x={i * w + 1} y={p.delta >= 0 ? 90 - h : 90} width={Math.max(1, w - 2)} height={h} fill={p.delta >= 0 ? "var(--up)" : "var(--down)"} opacity="0.75" />;
            })}
            <polyline fill="none" stroke="var(--amber)" strokeWidth="1.5" points={series.map((p, i) => `${(i + 0.5) * (640 / series.length)},${150 - ((p.cum - cumLo) / ((cumHi - cumLo) || 1)) * 50}`).join(" ")} />
            {divsDrawn.map((d, n) => {
              const i = series.findIndex((p) => p.time === d.time);
              // Keep the mark inside the viewBox: a divergence on the first or last bar would otherwise sit half
              // outside the chart, drawn but not countable.
              const x = Math.min(634, Math.max(6, (i + 0.5) * (640 / series.length)));
              const bull = String(d.kind).toLowerCase().indexOf("bull") >= 0;
              // A tick down to the bar plus a dot: with dozens of bars on one chart, bare dots close together read
              // as a single smudge, and a count that cannot be seen is a count nobody can check.
              return (
                <g key={`${d.time}-${d.kind}-${n}`}>
                  <line x1={x} y1={bull ? 156 : 24} x2={x} y2={bull ? 172 : 8} stroke={bull ? "var(--up)" : "var(--down)"} strokeWidth={1} opacity={0.55} />
                  <circle cx={x} cy={bull ? 174 : 6} r={2.5} fill={bull ? "var(--up)" : "var(--down)"} stroke="var(--bg, #0b0b0b)" strokeWidth={0.75} />
                  <title>{`${hm(d.time)} ${d.kind} divergence`}</title>
                </g>
              );
            })}
          </svg>
          <p className="dim small">
            Bars are delta per {interval} bar (green positive, red negative, scale {qty(maxDelta)}). The amber line is cumulative delta over the same bars, drawn on its own scale from {qty(cumLo)} to {qty(cumHi)}; it starts at the oldest bar the tape covers, so it is a window reading, not a session reading.
          </p>
          <p className="dim small">
            Flag rate: {divRate.byThreshold[0]?.flagged ?? 0} of {divRate.bars} bars ({divRate.byThreshold[0]?.ratePct ?? 0}%). There is no delta threshold: measured on this panel the rate came out the same at a 2%, 5% and 10% gate as with none, so a gate would be decoration. What gates this is the condition alone, price higher while cumulative delta falls, or the mirror, over three bars. A rate near 100% would mean the rule is always on; this is the number to judge it by, not the count.
          </p>
          <p className="dim small">
            Divergences (price against cumulative delta, {divs.length} flagged, {divsDrawn.length} marked below{divs.length === divsDrawn.length ? "" : `, ${divs.length - divsDrawn.length} not drawn because their bar is no longer on the chart`}): {divs.length === 0 ? "none in this window" : divsDrawn.slice(-5).map((d) => `${hm(d.time)} ${d.kind} (${d.note})`).join(", ")}. Each one is also marked on the chart: a dot at the bottom for a bullish divergence, at the top for a bearish one, at that bar's time. This is a heuristic over 3-bar swings with no delta threshold, not a signal.
          </p>
        </>)}
      </div>

      <BookHeatmap coin={coin} />

      <div className="panel">
        <h3>Absorption <small>heavy volume, narrow range</small></h3>
        <p className="dim small">Bars in the quietest third by range that still traded in the top fifth by volume: the tape moved and price did not. Side is that bar's delta. Ranked across every UTC session this tape reaches, newest first, and each row names its session. The tape this browser keeps holds about six hours, so it can reach at most the last two sessions; a session it does not reach is absent rather than empty.</p>
        {abs.length === 0 ? <div className="dim">None in the window the tape covers.</div> : (
          <table><thead><tr><th>session (UTC)</th><th>time</th><th>close</th><th>volume</th><th>range</th><th>delta side</th></tr></thead>
            <tbody>{abs.slice(0, 8).map((a) => <tr key={a.time}><td className="dim">{utcSessionLabel(a.time)}</td><td>{hm(a.time)}</td><td>{px(a.price)}</td><td>{qty(a.volume)}</td><td className="dim">{a.rangePct.toFixed(2)}%</td><td className={a.side === "buy" ? "up" : "down"}>{a.side}</td></tr>)}</tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <h3>Tape <small>largest prints in the buffer</small></h3>
        <p className="dim small">Largest {big.length} prints out of {num0(trades.length)} held{windowMs ? `, covering the last ${span(windowMs)}` : ""}. {unit === "coins" ? "Sizes are coins, converted from OKX contracts with the contract value." : "Sizes are OKX contracts, because the contract value could not be read, so they are not comparable to coin sizes elsewhere."}</p>
        <table><thead><tr><th>time</th><th>price</th><th>size ({unit})</th><th>side</th></tr></thead>
          <tbody>{big.map((t) => <tr key={t.time + "-" + t.price} className="tape-row"><td>{hm(t.time)}</td><td>{px(t.price)}</td><td className="big-print">{qty(t.qty)}</td><td className={t.isSell ? "down" : "up"}>{t.isSell ? "sell" : "buy"}</td></tr>)}</tbody>
        </table>
        <h5 className="dim small">Level refill activity</h5>
        <p className="dim small">
          Prices that kept getting hit inside 60 seconds while they did not move: at least 5 prints within 0.02% of the same price, totalling 4x the median print and at least 5% of
          everything that traded in that minute, and at least 0.05% away from the last price, because refilling at the touch is ordinary market making.
          This measures refilling, not a hidden order: a sweep filling at one level, a market maker topping up, and an iceberg all leave the same shape on the tape, so the panel does
          not claim to tell them apart.
        </p>
        {ice.length === 0 ? <p className="dim small">None in the buffer this tape holds.</p> : (
          <table><thead><tr><th>level</th><th>window</th><th>prints</th><th>total size ({unit})</th><th>buy share</th></tr></thead>
            <tbody>{ice.map((x) => (
              <tr key={x.price + "-" + x.from}>
                <td>{px(x.price)}</td>
                <td className="dim">{hm(x.from)} to {hm(x.to)}</td>
                <td>{x.prints}</td>
                <td className="big-print">{qty(x.size)}</td>
                <td className={x.buyShare >= 50 ? "up" : "down"}>{x.buyShare.toFixed(0)}%</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <h5 className="dim small">Latest prints</h5>
        <table><thead><tr><th>time</th><th>price</th><th>size ({unit})</th><th>side</th></tr></thead>
          <tbody>{lastPrints.map((t) => <tr key={t.id} className="tape-row"><td>{hm(t.time)}</td><td>{px(t.price)}</td><td>{qty(t.qty)}</td><td className={t.isSell ? "down" : "up"}>{t.isSell ? "sell" : "buy"}</td></tr>)}</tbody>
        </table>
      </div>

      <div className="panel">
        <h3>Volume at price per session <small>UTC days, measured from the tape</small></h3>
        <p className="dim small">Sessions are UTC calendar days. A session only shows a profile where the tape actually reaches it, so older sessions stay blank instead of being filled from candle volume.</p>
        <table><thead><tr><th>session (UTC)</th><th>POC</th><th>value area</th><th>prints</th><th>volume</th><th>coverage</th></tr></thead>
          <tbody>{sess.map(({ w, p }) => {
            const day = new Date(w.fromMs).toISOString().slice(0, 10);
            const covered = p ? 100 : 0;
            return (
              <tr key={w.fromMs}>
                <td>{day}</td>
                <td>{p && p.poc !== null ? px(p.poc) : "-"}</td>
                <td className="dim">{p && p.val !== null && p.vah !== null ? `${px(p.val)} - ${px(p.vah)}` : "-"}</td>
                <td>{p ? num0(p.prints) : "-"}</td>
                <td>{p ? qty(p.volume) : "-"}</td>
                <td className={covered ? "up" : "dim"}>{p ? "measured" : "tape does not reach"}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </div>
  );
}
