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

/** A volume profile measured from prints over a time window. Null when the tape is too thin to call it one. */
export interface TapeProfile { lo: number; hi: number; total: number[]; up: number[]; prints: number; volume: number }

export function tapeProfile(trades: Trade[] | null | undefined, fromMs: number, toMs: number, buckets = 48): TapeProfile | null {
  const n = Math.max(1, Math.round(buckets));
  const rows = (trades ?? []).filter((t) => t.qty > 0 && Number.isFinite(t.price) && t.time >= fromMs && t.time <= toMs);
  if (rows.length < 20) return null;
  let lo = Infinity, hi = -Infinity;
  for (const t of rows) { if (t.price < lo) lo = t.price; if (t.price > hi) hi = t.price; }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / n, total = new Array<number>(n).fill(0), up = new Array<number>(n).fill(0);
  let volume = 0;
  for (const t of rows) {
    const j = Math.min(n - 1, Math.max(0, Math.floor((t.price - lo) / step)));
    total[j] += t.qty;
    if (!t.isSell) up[j] += t.qty;
    volume += t.qty;
  }
  return { lo, hi, total, up, prints: rows.length, volume };
}

/** Buy minus sell volume for each bar the tape covers, keyed by bar open time. */
export function barDelta(fp: RealFootprint): Map<number, number> {
  const out = new Map<number, number>();
  for (const [time, c] of fp.cells) {
    const buy = c.buy.reduce((a, b) => a + b, 0), sell = c.sell.reduce((a, b) => a + b, 0);
    out.set(time, buy - sell);
  }
  return out;
}

/** Running buy minus sell across the bars the tape covers, in time order. Only covered bars appear. */
export function cumulativeDelta(fp: RealFootprint): { time: number; value: number }[] {
  const d = barDelta(fp);
  const times = [...d.keys()].sort((a, b) => a - b);
  const out: { time: number; value: number }[] = [];
  let run = 0;
  for (const t of times) { run += d.get(t) ?? 0; out.push({ time: t, value: run }); }
  return out;
}

/** Prints far above the usual size in the window: the 99.5th percentile of print size, and at most 40 of them,
 *  biggest first. These are the aggressive fills worth seeing; the cap keeps the chart readable. */
export function bigPrints(trades: Trade[] | null | undefined, fromMs: number, toMs: number, max = 40): { time: number; price: number; qty: number; isSell: boolean }[] {
  const rows = (trades ?? []).filter((t) => t.qty > 0 && Number.isFinite(t.price) && t.time >= fromMs && t.time <= toMs);
  if (rows.length < 40) return [];
  const qs = rows.map((t) => t.qty).sort((a, b) => a - b);
  const cut = qs[Math.floor(qs.length * 0.995)];
  const big = rows.filter((t) => t.qty >= cut).sort((a, b) => b.qty - a.qty).slice(0, max);
  return big.map((t) => ({ time: t.time, price: t.price, qty: t.qty, isSell: t.isSell }));
}
