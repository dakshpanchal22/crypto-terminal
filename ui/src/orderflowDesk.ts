// Order Flow desk: the measurements behind the Order Flow section. Everything here is derived from the trade
// tape and the candles it was printed against, and every function says what it measured. Nothing is smoothed,
// and where a read is a heuristic rather than a fact the name and the UI say so.

import type { Candle, Trade } from "./types";
import { barDelta, cumulativeDelta, realFootprint, tapeProfile } from "./chart/realfootprint";

export type ImbSide = "bid" | "ask";

/** Diagonal imbalance, the footprint convention: a buy imbalance at a price band means buy volume there is at
 *  least `ratio` times the sell volume one band below it, and a sell imbalance is the mirror. Both sides of that
 *  diagonal must have traded, and the heavier side must be at least `minShare` of that bar's busiest cell, so a
 *  band that is merely one-sided, or full of rounding dust, is not flagged. Rows are price-ascending, so row r-1
 *  is the band one tick below row r. */
export function diagonalFlags(cells: { buy: number; sell: number }[][], ratio = 3, minShare = 0.01, dustShare = 0.02): (ImbSide | null)[][] {
  const rows = cells.length;
  const out: (ImbSide | null)[][] = cells.map((row) => row.map(() => null));
  const bars = rows ? cells[0].length : 0;
  for (let b = 0; b < bars; b++) {
    let barMax = 0;
    for (let r = 0; r < rows; r++) barMax = Math.max(barMax, cells[r][b].buy, cells[r][b].sell);
    const floor = barMax * minShare;
    // The lighter side of the diagonal has to be real size too, otherwise a
    // rounding-dust cell satisfies the ratio against a heavy band (0.00040 next
    // to 11) and the highlight reads as noise rather than a print.
    const dust = barMax * dustShare;
    for (let r = 0; r < rows; r++) {
      const buy = cells[r][b].buy;
      const sell = cells[r][b].sell;
      const below = r > 0 ? cells[r - 1][b].sell : 0;
      const above = r + 1 < rows ? cells[r + 1][b].buy : 0;
      if (buy > 0 && below > 0 && buy >= below * ratio && buy >= floor && Math.min(buy, below) >= dust) out[r][b] = "ask";
      else if (sell > 0 && above > 0 && sell >= above * ratio && sell >= floor && Math.min(sell, above) >= dust) out[r][b] = "bid";
    }
  }
  return out;
}

/** Footprint cells are keyed by bar open time, and the unit depends on the data, so match either unit. */
function barAt(candles: Candle[], time: number): Candle | undefined {
  return candles.find((c) => c.time === time || c.time * 1000 === time);
}

export interface DeltaPoint { time: number; delta: number; cum: number; close: number }

/** Delta per bar and its running total, aligned to candle closes. Bars the tape does not reach are omitted. */
export function deltaSeries(trades: Trade[] | null | undefined, candles: Candle[], intervalSec: number, bins = 8): DeltaPoint[] {
  const fp = realFootprint(trades, candles, intervalSec, bins);
  const perBar = barDelta(fp);
  const cum = cumulativeDelta(fp);
  const byTime = new Map<number, number>();
  for (const c of candles) { byTime.set(c.time, c.close); byTime.set(c.time * 1000, c.close); }
  const cumByTime = new Map(cum.map((p) => [p.time, p.value]));
  const out: DeltaPoint[] = [];
  for (const [time, delta] of perBar) {
    const close = byTime.get(time), c = cumByTime.get(time);
    if (close === undefined || c === undefined) continue;
    out.push({ time, delta, cum: c, close });
  }
  return out.sort((a, b) => a.time - b.time);
}

export interface Divergence { time: number; kind: "bearish" | "bullish"; price: number; delta: number; note: string }

/** Price makes a higher high while cumulative delta makes a lower high (and the mirror for lows). A heuristic
 *  read over `lookback` bars, not a prediction. */
export function divergences(series: DeltaPoint[], lookback = 3, minDeltaPct = 2): Divergence[] {
  const out: Divergence[] = [];
  for (let i = lookback; i < series.length; i++) {
    const now = series[i], prev = series[i - lookback];
    const priceUp = now.close > prev.close;
    const deltaUp = now.cum > prev.cum;
    const gap = (Math.abs(now.cum - prev.cum) / (Math.abs(prev.cum) || 1)) * 100;
    if (gap < minDeltaPct) continue;
    if (priceUp && !deltaUp) out.push({ time: now.time, kind: "bearish", price: now.close, delta: now.cum, note: "price higher, cumulative delta lower" });
    else if (!priceUp && deltaUp) out.push({ time: now.time, kind: "bullish", price: now.close, delta: now.cum, note: "price lower, cumulative delta higher" });
  }
  return out;
}

export interface Absorption { time: number; price: number; volume: number; rangePct: number; side: "buy" | "sell" }

/** Bars that traded heavy volume inside a narrow range: the tape moved and price did not. Top `topPct` by volume
 *  among the quietest third by range, with the side taken from that bar's delta. */
export function absorption(trades: Trade[] | null | undefined, candles: Candle[], intervalSec: number, topPct = 0.2): Absorption[] {
  const fp = realFootprint(trades, candles, intervalSec, 8);
  const perBar = barDelta(fp);
  const rows: Absorption[] = [];
  for (const [time, delta] of perBar) {
    const k = barAt(candles, time);
    if (!k || !(k.high > k.low)) continue;
    rows.push({ time, price: k.close, volume: k.volume, rangePct: ((k.high - k.low) / k.close) * 100, side: delta >= 0 ? "buy" : "sell" });
  }
  if (rows.length < 5) return [];
  const vols = rows.map((r) => r.volume).sort((a, b) => a - b);
  const ranges = rows.map((r) => r.rangePct).sort((a, b) => a - b);
  const volCut = vols[Math.floor(vols.length * (1 - topPct))];
  const rangeCut = ranges[Math.floor(ranges.length * 0.3)];
  return rows.filter((r) => r.volume >= volCut && r.rangePct <= rangeCut).sort((a, b) => b.time - a.time);
}

/** The UTC calendar day a bar belongs to. Sessions are UTC days everywhere on this page, so a bar's session is
 *  a pure function of its time and never depends on the reader's timezone. */
export function utcSessionStart(ms: number): number {
  const day = 24 * 60 * 60_000;
  return Math.floor(ms / day) * day;
}

/** The UTC session a bar belongs to, as YYYY-MM-DD. Used to label a row that may come from an earlier session. */
export function utcSessionLabel(ms: number): string {
  return new Date(utcSessionStart(ms)).toISOString().slice(0, 10);
}

export interface SessionProfile { fromMs: number; toMs: number; poc: number | null; vah: number | null; val: number | null; prints: number; volume: number }

/** Volume at price for one session window, measured from the tape. Null when the tape does not reach it. */
export function sessionProfile(trades: Trade[] | null | undefined, fromMs: number, toMs: number, buckets = 40, valueAreaPct = 0.7): SessionProfile | null {
  const p = tapeProfile(trades, fromMs, toMs, buckets);
  if (!p || !p.prints) return null;
  const total = p.total.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  let poc = 0;
  for (let i = 1; i < p.total.length; i++) if (p.total[i] > p.total[poc]) poc = i;
  const step = (p.hi - p.lo) / p.total.length;
  let lo = poc, hi = poc, acc = p.total[poc];
  while (acc < total * valueAreaPct && (lo > 0 || hi < p.total.length - 1)) {
    const below = lo > 0 ? p.total[lo - 1] : -1;
    const above = hi < p.total.length - 1 ? p.total[hi + 1] : -1;
    if (above >= below) { hi += 1; acc += Math.max(0, above); } else { lo -= 1; acc += Math.max(0, below); }
  }
  return { fromMs, toMs, poc: p.lo + step * (poc + 0.5), vah: p.lo + step * (hi + 1), val: p.lo + step * lo, prints: p.prints, volume: p.volume };
}

/** Session windows (UTC midnight boundaries) for the last `days` sessions, newest first. */
export function sessions(now = Date.now(), days = 3): { fromMs: number; toMs: number }[] {
  const out: { fromMs: number; toMs: number }[] = [];
  const day = 24 * 60 * 60_000;
  const midnight = Math.floor(now / day) * day;
  for (let i = 0; i < days; i++) {
    const to = midnight - i * day;
    out.push({ fromMs: to - day, toMs: to });
  }
  return out;
}

export interface Iceberg {
  price: number;
  from: number;
  to: number;
  prints: number;
  size: number;
  buyShare: number; // 0-100
}

/**
 * Iceberg signature: a price that keeps getting hit (or lifted) inside a short window
 * while it stays put, which is what a resting order being refilled looks like from the
 * tape alone. It is an inference from prints, not an identification of an order: a
 * sweep that happens to fill at one level produces the same shape.
 */
export function icebergs(
  trades: Trade[] | null | undefined,
  opts: { windowMs?: number; minPrints?: number; sizeMult?: number; tickPct?: number; top?: number; minShare?: number; touchPct?: number } = {},
): Iceberg[] {
  const windowMs = opts.windowMs ?? 60_000;
  const minPrints = opts.minPrints ?? 5;
  const sizeMult = opts.sizeMult ?? 4;
  const tickPct = opts.tickPct ?? 0.02; // prints within this % of each other count as one level
  const top = opts.top ?? 5;
  // A level also has to be a real share of everything that traded in the window, not just big
  // against a quiet median, and it has to sit away from the touch, where refilling is market making.
  const minShare = opts.minShare ?? 0.05;
  const touchPct = opts.touchPct ?? 0.05;
  const list = (trades ?? []).filter((t) => Number.isFinite(t.qty) && t.qty > 0 && Number.isFinite(t.price) && t.price > 0);
  if (list.length < minPrints) return [];
  const sizes = list.map((t) => t.qty).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)];
  if (!(median > 0)) return [];
  const floor = median * sizeMult;
  const sorted = [...list].sort((a, b) => a.time - b.time);
  const out: Iceberg[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const head = sorted[i];
    let size = 0;
    let prints = 0;
    let buys = 0;
    let windowVolume = 0;
    let lastPrice = head.price;
    let j = i;
    let last = head.time;
    for (; j < sorted.length; j++) {
      const t = sorted[j];
      if (t.time - head.time > windowMs) break;
      windowVolume += t.qty;
      lastPrice = t.price;
      if (Math.abs(t.price - head.price) / head.price * 100 > tickPct) continue;
      size += t.qty;
      prints++;
      if (!t.isSell) buys++;
      last = t.time;
    }
    const awayFromTouch = Math.abs(head.price - lastPrice) / lastPrice * 100 >= touchPct;
    const share = windowVolume > 0 ? size / windowVolume : 0;
    if (prints >= minPrints && size >= floor && share >= minShare && awayFromTouch) {
      out.push({ price: head.price, from: head.time, to: last, prints, size, buyShare: (buys / prints) * 100 });
      i = j - 1; // do not count the same burst twice
    }
  }
  return out.sort((a, b) => b.size - a.size).slice(0, top);
}

export interface BarImbalance {
  buy: number;          // bands flagged buy-heavy (an ask-side imbalance in the ladder's terms)
  sell: number;         // bands flagged sell-heavy
  best: number;         // strongest heavy:light ratio among them, 0 when none
  bestSide: "buy" | "sell" | null;
  stacked: boolean;     // `runNeeded` or more consecutive flagged bands on the same side
}

/**
 * One bar's flagged diagonal imbalances, summarised. `cells` and `flags` are row-major [row][bar] and rows are
 * ascending by price, so the band one tick below row r is r-1. Counting the flags rather than re-deriving them
 * keeps this summary and the ladder highlight from ever disagreeing.
 */
export function barImbalance(
  cells: { buy: number; sell: number }[][],
  flags: (ImbSide | null)[][],
  b: number,
  runNeeded = 3,
): BarImbalance {
  let buy = 0, sell = 0, best = 0;
  let bestSide: "buy" | "sell" | null = null;
  let run = 0, runSide: "buy" | "sell" | null = null, stacked = false;
  for (let r = 0; r < flags.length; r++) {
    const side = flags[r]?.[b] ?? null;
    const asSide: "buy" | "sell" | null = side === "ask" ? "buy" : side === "bid" ? "sell" : null;
    if (!asSide) { run = 0; runSide = null; continue; }
    if (asSide === "buy") buy++; else sell++;
    run = asSide === runSide ? run + 1 : 1;
    runSide = asSide;
    if (run >= runNeeded) stacked = true;
    const cell = cells[r]?.[b] ?? { buy: 0, sell: 0 };
    const heavy = asSide === "buy" ? cell.buy : cell.sell;
    const light = asSide === "buy" ? (r > 0 ? (cells[r - 1]?.[b]?.sell ?? 0) : 0) : (r + 1 < cells.length ? (cells[r + 1]?.[b]?.buy ?? 0) : 0);
    const ratio = light > 0 ? heavy / light : 0;
    if (Number.isFinite(ratio) && ratio > best) { best = ratio; bestSide = asSide; }
  }
  return { buy, sell, best, bestSide, stacked };
}

export interface DivergenceThreshold {
  minPct: number;
  flagged: number;
  ratePct: number;
}

export interface DivergenceRate {
  bars: number;
  ungated: number;              // bars the rule flags with no delta gate at all
  byThreshold: DivergenceThreshold[];
}

/**
 * How much the rule actually says, at several delta gates at once. A flag that is on almost every bar carries no
 * information, and a gate that removes two candidates out of twenty-seven is decoration; both facts belong on the
 * page rather than in a caption that advertises the threshold.
 */
export function divergenceRate(series: DeltaPoint[], lookback = 3, thresholds: number[] = [2, 5, 10]): DivergenceRate {
  const bars = series.length;
  const pct = (n: number) => (bars ? +((n / bars) * 100).toFixed(1) : 0);
  return {
    bars,
    ungated: divergences(series, lookback, 0).length,
    byThreshold: thresholds.map((minPct) => {
      const flagged = divergences(series, lookback, minPct).length;
      return { minPct, flagged, ratePct: pct(flagged) };
    }),
  };
}
