// Risk tools: position-size calculator and portfolio exposure. Pure math, no network.
// Research aid only. It never places orders.

export interface SizeInput {
  equity: number; // account size, USDT
  riskPct: number; // percent of equity you accept to lose if the stop hits
  entry: number;
  stop: number;
  feeBps?: number; // per side, default 10
  targetR?: number; // reward-to-risk for the target, default 2
}

export interface SizeResult {
  side: "long" | "short";
  riskUsd: number; // loss if stopped, fees included
  qty: number;
  notional: number;
  leverageNeeded: number; // notional / equity
  stopDistancePct: number;
  target: number; // price at targetR
  feesRoundTrip: number;
  feesOverMove: number; // round-trip fees divided by the stop distance; above 1 means fees cost more than the move
}

/** Size so that a stop-out loses riskPct of equity INCLUDING round-trip fees. */
export function positionSize(i: SizeInput): SizeResult | { error: string } {
  const { equity, riskPct, entry, stop } = i;
  const feeBps = i.feeBps ?? 10;
  const targetR = i.targetR ?? 2;
  if (![equity, riskPct, entry, stop].every((n) => Number.isFinite(n) && n > 0)) return { error: "Equity, risk %, entry and stop must be numbers above 0." };
  if (riskPct > 100) return { error: "Risk % cannot be above 100." };
  if (entry === stop) return { error: "Stop must differ from entry." };
  const side = stop < entry ? "long" : "short";
  const dist = Math.abs(entry - stop);
  const riskUsd = (equity * riskPct) / 100;
  // loss per unit = dist + fee on entry + fee on stop exit
  const feePerUnit = ((entry + stop) * feeBps) / 1e4;
  const qty = riskUsd / (dist + feePerUnit);
  const notional = qty * entry;
  const target = side === "long" ? entry + dist * targetR : entry - dist * targetR;
  return {
    side,
    riskUsd,
    qty,
    notional,
    leverageNeeded: notional / equity,
    stopDistancePct: (dist / entry) * 100,
    target: target > 0 ? target : 0,
    feesRoundTrip: qty * feePerUnit,
    // Round-trip fees divided by the stop distance, per unit. Above 1 the fees cost more than the move the stop
    // allows, so the trade has to travel further than its own stop before it is even.
    feesOverMove: feePerUnit / dist,
  };
}

export interface Pos {
  symbol: string;
  qty: number; // negative = short
  avgPrice: number;
}

export interface ExposureRow {
  symbol: string;
  side: "long" | "short";
  notional: number;
  pctOfEquity: number;
  pnl: number;
}

export interface Exposure {
  rows: ExposureRow[];
  longUsd: number;
  shortUsd: number;
  grossPct: number; // (long + short) / equity
  netPct: number; // (long - short) / equity
  biggest: ExposureRow | null;
  warnings: string[];
}

export function exposure(positions: Pos[], prices: Record<string, number>, equity: number): Exposure {
  const rows: ExposureRow[] = [];
  const warnings: string[] = [];
  for (const p of positions) {
    if (!p.qty) continue;
    const px = prices[p.symbol];
    if (!(px > 0)) {
      warnings.push(`No live price for ${p.symbol}; using entry price.`);
    }
    const mark = px > 0 ? px : p.avgPrice;
    const notional = Math.abs(p.qty) * mark;
    rows.push({
      symbol: p.symbol,
      side: p.qty > 0 ? "long" : "short",
      notional,
      pctOfEquity: equity > 0 ? (notional / equity) * 100 : 0,
      pnl: p.qty * (mark - p.avgPrice),
    });
  }
  rows.sort((a, b) => b.notional - a.notional);
  const longUsd = rows.filter((r) => r.side === "long").reduce((s, r) => s + r.notional, 0);
  const shortUsd = rows.filter((r) => r.side === "short").reduce((s, r) => s + r.notional, 0);
  const grossPct = equity > 0 ? ((longUsd + shortUsd) / equity) * 100 : 0;
  const netPct = equity > 0 ? ((longUsd - shortUsd) / equity) * 100 : 0;
  const biggest = rows[0] ?? null;
  if (grossPct > 100) warnings.push(`Gross exposure is ${grossPct.toFixed(0)}% of equity: you are using leverage.`);
  if (biggest && rows.length > 1 && biggest.pctOfEquity > 50) warnings.push(`${biggest.symbol} is ${biggest.pctOfEquity.toFixed(0)}% of equity: concentrated.`);
  return { rows, longUsd, shortUsd, grossPct, netPct, biggest, warnings };
}

// ---- risk over the paper book ----
// Everything below is arithmetic on the fake-money account and the live marks it already holds. The stress table
// assumes every held pair moves together, which is a stated simplification rather than a claim about correlation.

import { equity as paperEquityValue, type PaperAccount } from "./paper";

export interface BookRow {
  symbol: string;
  side: "long" | "short";
  qty: number;
  mark: number;
  notional: number;
  pnl: number;
  sharePct: number;
  missingPrice: boolean;
}

export interface StressRow { movePct: number; pnl: number; equityAfter: number }

export interface BookRisk {
  equity: number;
  cash: number;
  grossUsd: number;
  longUsd: number;
  shortUsd: number;
  netUsd: number;
  unrealized: number;
  realized: number;
  fees: number;
  feeDragPct: number | null;
  rows: BookRow[];
  stress: StressRow[];
  largestSharePct: number;
  warnings: string[];
}

export function bookRisk(acc: PaperAccount, prices: Record<string, number>, moves: number[] = [-0.2, -0.1, -0.05, 0.05, 0.1, 0.2]): BookRisk {
  const equity = paperEquityValue(acc, prices);
  const rows: BookRow[] = [];
  const warnings: string[] = [];
  let longUsd = 0, shortUsd = 0, unrealized = 0, missing = 0;
  for (const p of acc.positions) {
    if (!p.qty) continue;
    const px = prices[p.symbol];
    const hasPrice = px > 0;
    if (!hasPrice) missing += 1;
    const mark = hasPrice ? px : p.avgPrice;
    const notional = Math.abs(p.qty) * mark;
    const pnl = p.qty * (mark - p.avgPrice);
    unrealized += pnl;
    if (p.qty > 0) longUsd += notional; else shortUsd += notional;
    rows.push({ symbol: p.symbol, side: p.qty > 0 ? "long" : "short", qty: p.qty, mark, notional, pnl, sharePct: equity > 0 ? (notional / equity) * 100 : 0, missingPrice: !hasPrice });
  }
  rows.sort((a, b) => b.notional - a.notional);
  const grossUsd = longUsd + shortUsd;
  const largestSharePct = rows[0]?.sharePct ?? 0;

  const stress: StressRow[] = rows.length === 0 ? [] : moves.map((m) => {
    let pnl = 0;
    for (const r of rows) pnl += r.qty * r.mark * m;
    return { movePct: m * 100, pnl, equityAfter: equity + pnl };
  });

  if (missing) warnings.push(`${missing} position${missing === 1 ? "" : "s"} priced at entry: no live mark yet.`);
  if (equity > 0 && grossUsd / equity > 1) warnings.push(`Gross exposure is ${((grossUsd / equity) * 100).toFixed(0)}% of equity.`);
  if (largestSharePct > 50) warnings.push(`${rows[0].symbol} is ${largestSharePct.toFixed(0)}% of equity: concentrated in one pair.`);
  if (longUsd > 0 && shortUsd > 0 && Math.min(longUsd, shortUsd) / Math.max(longUsd, shortUsd) > 0.6) warnings.push("Long and short legs are close in size: the book is nearly flat and pays two sets of fees.");

  const grossPnl = acc.realizedPnl + unrealized + acc.feesPaid;
  const feeDragPct = grossPnl > 0 ? (acc.feesPaid / grossPnl) * 100 : null;
  if (feeDragPct !== null && feeDragPct > 25) warnings.push(`Fees are ${feeDragPct.toFixed(0)}% of gross profit: the book is trading more than it is earning.`);

  return {
    equity, cash: acc.cash, grossUsd, longUsd, shortUsd, netUsd: longUsd - shortUsd,
    unrealized, realized: acc.realizedPnl, fees: acc.feesPaid, feeDragPct, rows, stress, largestSharePct, warnings,
  };
}

export interface EquitySample { t: number; equity: number }

/** Deepest peak-to-trough fall in the samples. Null until there are at least two samples to compare. */
export function maxDrawdown(samples: EquitySample[]): { pct: number; peak: number; trough: number; peakAt: number; troughAt: number } | null {
  if (samples.length < 2) return null;
  let peak = samples[0].equity, peakAt = samples[0].t;
  let worst = 0, wPeak = peak, wPeakAt = peakAt, wTrough = peak, wTroughAt = peakAt;
  for (const s of samples) {
    if (s.equity > peak) { peak = s.equity; peakAt = s.t; }
    const dd = peak > 0 ? (peak - s.equity) / peak : 0;
    if (dd > worst) { worst = dd; wPeak = peak; wPeakAt = peakAt; wTrough = s.equity; wTroughAt = s.t; }
  }
  if (worst <= 0) return null;
  return { pct: worst * 100, peak: wPeak, trough: wTrough, peakAt: wPeakAt, troughAt: wTroughAt };
}

/** Add an equity sample, replacing the last one when it is younger than the gap so a minute of polling does not
 *  become a minute of noise. Oldest samples fall off the front at the cap. */
export function appendSample(samples: EquitySample[], s: EquitySample, cap = 500, minGapMs = 55_000): EquitySample[] {
  const out = [...samples];
  const last = out[out.length - 1];
  if (last && s.t - last.t < minGapMs) out[out.length - 1] = s;
  else out.push(s);
  return out.length > cap ? out.slice(out.length - cap) : out;
}

export interface LiqInput {
  entry: number;
  leverage: number;
  side: "long" | "short";
  mmrPct: number; // maintenance margin rate, percent of notional
}

export interface LiqResult {
  liqPrice: number;
  distancePct: number; // how far the price has to move against you, percent of entry
  initialMarginPct: number; // 100 / leverage
}

/**
 * Isolated-margin liquidation price for one position, from the usual textbook relation:
 *   long:  liq = entry * (1 - 1/leverage + mmr)
 *   short: liq = entry * (1 + 1/leverage - mmr)
 * This is an ESTIMATE. Every venue applies its own maintenance-margin tiers, margin mode, funding and fees, so a
 * venue's own number will differ. The panel prints that sentence next to the figure; it is never labelled as a
 * venue's figure.
 */
export const DEFAULT_MMR_PCT = 0.5;

/** A blank maintenance margin is not 0%: an empty field means the documented default applies, and the panel says so. */
export function mmrFromInput(v: string): number {
  const t = (v ?? "").trim();
  return t === "" ? DEFAULT_MMR_PCT : Number(t);
}

export function liquidationPrice(i: LiqInput): LiqResult | { error: string } {
  const { entry, leverage, side } = i;
  const mmr = (i.mmrPct ?? DEFAULT_MMR_PCT) / 100;
  if (!Number.isFinite(entry) || entry <= 0) return { error: "Entry must be a number above 0." };
  if (!Number.isFinite(leverage) || leverage <= 0) return { error: "Leverage must be a number above 0." };
  if (!Number.isFinite(mmr) || mmr < 0 || mmr >= 1) return { error: "Maintenance margin must be between 0 and 100%." };
  const inv = 1 / leverage;
  if (mmr >= inv) {
    return { error: "At this leverage the maintenance margin is at or above the initial margin, so the position would be liquidated on entry." };
  }
  const liqPrice = side === "long" ? entry * (1 - inv + mmr) : entry * (1 + inv - mmr);
  return {
    liqPrice,
    distancePct: (Math.abs(entry - liqPrice) / entry) * 100,
    initialMarginPct: inv * 100,
  };
}

export interface RRInput {
  entry: number;
  stop: number;
  target: number;
  qty: number; // units, from positionSize
  side: "long" | "short";
}

export interface RRResult {
  riskPerUnit: number;
  rewardPerUnit: number;
  rewardToRisk: number; // 2 means you stand to make 2 for every 1 risked
  riskToReward: number; // 0.5 means you risk 1 to make 2
  riskUsd: number;
  rewardUsd: number;
  stopPct: number;
  targetPct: number;
}

/** Risk-to-reward in both directions, and the money each side is worth at the given size. */
export function riskReward(i: RRInput): RRResult | { error: string } {
  const { entry, stop, target, qty, side } = i;
  if (![entry, stop, target, qty].every((n) => Number.isFinite(n) && n > 0)) {
    return { error: "Entry, stop, target and size must be numbers above 0." };
  }
  if (side === "long" && !(stop < entry && entry < target)) {
    return { error: "For a long, the stop sits below entry and the target above it." };
  }
  if (side === "short" && !(stop > entry && entry > target)) {
    return { error: "For a short, the stop sits above entry and the target below it." };
  }
  const riskPerUnit = Math.abs(entry - stop);
  const rewardPerUnit = Math.abs(target - entry);
  return {
    riskPerUnit,
    rewardPerUnit,
    rewardToRisk: rewardPerUnit / riskPerUnit,
    riskToReward: riskPerUnit / rewardPerUnit,
    riskUsd: riskPerUnit * qty,
    rewardUsd: rewardPerUnit * qty,
    stopPct: (riskPerUnit / entry) * 100,
    targetPct: (rewardPerUnit / entry) * 100,
  };
}
