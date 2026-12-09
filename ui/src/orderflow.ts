// Order-flow helpers: the depth curve behind the order book chart, and aggressive buy/sell pressure
// from the trade tape. Everything here is computed from what the stream actually sent.
// Nothing is modelled: an empty book or an empty tape gives nulls, and the panel prints "-".

import type { Depth, Trade } from "./types";

export interface DepthPoint { price: number; qty: number; cum: number }
export interface DepthCurve { bids: DepthPoint[]; asks: DepthPoint[]; maxCum: number; mid: number | null }

const level = ([p, q]: [string, string]) => ({ price: Number(p), qty: Number(q) });

/** Cumulative resting size walking outward from the best price on each side. */
export function cumulativeDepth(depth: Depth | null, levels = 24): DepthCurve {
  const clean = (rows: [string, string][] | undefined) =>
    (rows ?? []).slice(0, levels).map(level).filter((x) => Number.isFinite(x.price) && Number.isFinite(x.qty) && x.qty > 0);
  const bids = clean(depth?.bids);
  const asks = clean(depth?.asks);
  let run = 0;
  const bidPts: DepthPoint[] = bids.map((b) => { run += b.qty; return { ...b, cum: run }; });
  run = 0;
  const askPts: DepthPoint[] = asks.map((a) => { run += a.qty; return { ...a, cum: run }; });
  const maxCum = Math.max(bidPts.length ? bidPts[bidPts.length - 1].cum : 0, askPts.length ? askPts[askPts.length - 1].cum : 0);
  const mid = bidPts.length && askPts.length ? (bidPts[0].price + askPts[0].price) / 2 : null;
  return { bids: bidPts, asks: askPts, maxCum, mid };
}

export interface Pressure { buy: number; sell: number; total: number; buyShare: number | null }

/** Aggressive buy vs sell volume. isSell true means the seller crossed the spread. */
export function pressure(trades: Trade[]): Pressure {
  let buy = 0, sell = 0;
  for (const t of trades) {
    if (!Number.isFinite(t.qty) || t.qty <= 0) continue;
    if (t.isSell) sell += t.qty; else buy += t.qty;
  }
  const total = buy + sell;
  return { buy, sell, total, buyShare: total > 0 ? buy / total : null };
}

/**
 * Size at or above this counts as a big print: the given percentile of the quantities in the tape.
 * Relative to what this pair is actually printing, so it is not a made-up fixed size. Null when the
 * tape is too short to call anything big.
 */
export function bigPrintThreshold(trades: Trade[], pct = 0.9): number | null {
  const qs = trades.map((t) => t.qty).filter((q) => Number.isFinite(q) && q > 0).sort((a, b) => a - b);
  if (qs.length < 8) return null;
  const i = Math.min(qs.length - 1, Math.max(0, Math.floor(pct * qs.length)));
  return qs[i];
}

/** A share as a percentage, or "-" when there is nothing to divide. */
export function sharePct(x: number | null, d = 0): string {
  return x === null || !Number.isFinite(x) ? "-" : (x * 100).toFixed(d) + "%";
}
