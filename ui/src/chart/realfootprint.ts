// Real footprint cells built from the live trade tape, not from candle shape.
// The engine already streams every trade (price, qty, aggressor side), so for the bars the page was open
// long enough to cover we can show where volume actually traded instead of modelling it. Nothing here is
// invented: a bar the tape does not reach keeps the candle model, and the chart says which is which.

import type { Candle, Trade } from "../types";

export interface RealCell { buy: number[]; sell: number[]; trades: number; volume: number }

export interface RealFootprint {
  bins: number;
  /** Keyed by the bar's open time in ms. Only bars the tape actually covers. */
  cells: Map<number, RealCell>;
  bars: number;
  trades: number;
  /** Volume the tape printed inside those bars. */
  volume: number;
  /** Candle volume of those same bars, so coverage can be stated honestly. */
  barVolume: number;
  /** Part of barVolume the tape explains, capped at barVolume. */
  coveredVolume: number;
  oldest: number | null;
}

const empty = (n: number): RealFootprint => ({ bins: n, cells: new Map(), bars: 0, trades: 0, volume: 0, barVolume: 0, coveredVolume: 0, oldest: null });

/** Bucket real trades into per-bar, per-price buy/sell volume. */
export function realFootprint(trades: Trade[] | null | undefined, candles: Candle[], intervalSec: number, bins = 8): RealFootprint {
  const n = Math.max(1, Math.round(bins));
  if (!trades?.length || !candles.length || !(intervalSec > 0)) return empty(n);
  // Candle times are seconds in this codebase, trade times are milliseconds. Detect from the data rather
  // than assume, so either unit works and a unit slip cannot silently produce an empty footprint.
  const candlesInMs = Math.abs(candles[0].time) > 1e11;
  const span = candlesInMs ? intervalSec * 1000 : intervalSec;
  const toCandleTime = (t: number) => (candlesInMs ? t : Math.floor(t / 1000));
  const t0 = candles[0].time, lastTime = candles[candles.length - 1].time;
  const byTime = new Map<number, Candle>();
  for (const k of candles) byTime.set(k.time, k);
  const cells = new Map<number, RealCell>();
  for (const tr of trades) {
    if (!(tr.qty > 0) || !Number.isFinite(tr.price) || !Number.isFinite(tr.time)) continue;
    const ct = t0 + Math.floor((toCandleTime(tr.time) - t0) / span) * span;
    if (ct < t0 || ct > lastTime) continue;
    const k = byTime.get(ct);
    if (!k) continue;
    let c = cells.get(ct);
    if (!c) { c = { buy: new Array<number>(n).fill(0), sell: new Array<number>(n).fill(0), trades: 0, volume: 0 }; cells.set(ct, c); }
    const range = k.high - k.low;
    const j = range > 0 ? Math.min(n - 1, Math.max(0, Math.floor(((tr.price - k.low) / range) * n))) : n - 1;
    (tr.isSell ? c.sell : c.buy)[j] += tr.qty;
    c.trades += 1;
    c.volume += tr.qty;
  }
  const out = empty(n);
  out.cells = cells;
  for (const [ct, c] of cells) {
    const k = byTime.get(ct)!;
    out.bars += 1;
    out.trades += c.trades;
    out.volume += c.volume;
    out.barVolume += Math.max(0, k.volume);
    out.coveredVolume += Math.min(Math.max(0, k.volume), c.volume);
    if (out.oldest === null || ct < out.oldest) out.oldest = ct;
  }
  return out;
}

/** Share of those bars' candle volume the tape explains, 0..1, or null when there is nothing to compare. */
export function tapeCoverage(r: RealFootprint | null): number | null {
  if (!r || !(r.barVolume > 0)) return null;
  return Math.min(1, r.coveredVolume / r.barVolume);
}
