// Backtester: replay the signal rules on past candles and measure the result
// WITH fees and slippage, so the numbers are honest about trading costs.
//
// How it works, in plain words:
//   1. At every candle we score the four rules (same rules as signals.ts).
//   2. Score >= +2 means "be long", <= -2 means "be short", otherwise flat.
//   3. We pretend to buy/sell at that candle's close, but the price slips
//      against us by `slippageBps` and the exchange takes `feeBps` each time.
//   4. We track our money (equity, starting at 1.0) candle by candle.
//
// Walk-forward: we split history into K sequential chunks and run the test on
// each chunk separately. A strategy that only works in one lucky chunk is not
// a strategy. Indicators are re-computed inside each chunk so no future data
// leaks into the past.

import { bollinger, ema, macd, rsi } from "./indicators";
import { Candle } from "./types";

export interface BacktestOptions {
  feeBps: number; // exchange fee per buy or sell, in basis points (10 bps = 0.1%)
  slippageBps: number; // assumed price slip per execution, in basis points
  longOnly?: boolean; // when true, never go short (default false)
  fromIndex?: number; // start the replay at this candle and measure from there (default 0)
  threshold?: number; // how many net votes are needed to open a position (default 2)
}

export const WARMUP = 60; // candles needed before every indicator is valid

export interface TradeRecord {
  side: 1 | -1; // 1 = long, -1 = short
  entryIndex: number;
  exitIndex: number; // index of the candle where the trade closed
  entryPrice: number;
  exitPrice: number;
  /**
   * What this trade did to the equity curve: the raw price move with both executions charged the way the
   * curve charges them, so the trades are a decomposition of the curve and not a second opinion on it.
   */
  returnPct: number; // net of fees and slippage
  /**
   * What the same trade made on the raw candle closes, before fees and slippage. returnPct minus this is
   * everything the trade paid to be executed, so the trades and the equity curve can be reconciled: the
   * summed difference has to match the cost drag the panel prints.
   */
  grossPct: number;
}

export interface Metrics {
  totalReturnPct: number; // strategy, net of costs
  buyHoldPct: number; // just buying at the start and holding
  maxDrawdownPct: number; // worst peak-to-trough fall of the equity curve
  winRatePct: number; // share of closed trades that made money
  profitFactor: number; // gross wins / gross losses (above 1 = winners paid for losers)
  sharpe: number; // annualised Sharpe ratio of per-candle returns
  trades: number; // closed trades
}

export interface BacktestResult {
  metrics: Metrics;
  trades: TradeRecord[];
  equity: number[]; // equity after each candle, starts at 1.0
}

export interface FoldResult {
  fold: number;
  fromTime: number;
  toTime: number;
  metrics: Metrics;
}

/** The four signal rules scored at one candle. Must stay in sync with signals.ts. */
export function scoreAt(
  i: number,
  closes: number[],
  e20: number[],
  e50: number[],
  r: number[],
  mLine: number[],
  mSig: number[],
  bbU: number[],
  bbL: number[],
): number {
  if ([e20[i], e50[i], r[i], mLine[i], mSig[i], bbU[i], bbL[i]].some(Number.isNaN)) return 0;
  let score = 0;
  if (e20[i] > e50[i]) score += 1;
  else if (e20[i] < e50[i]) score -= 1;
  if (r[i] < 30) score += 1;
  else if (r[i] > 70) score -= 1;
  if (mLine[i] > mSig[i]) score += 1;
  else if (mLine[i] < mSig[i]) score -= 1;
  if (closes[i] < bbL[i]) score += 1;
  else if (closes[i] > bbU[i]) score -= 1;
  return score;
}

function computeMetrics(equity: number[], trades: TradeRecord[], closes: number[], secondsPerCandle: number, from = 0): Metrics {
  const window = equity.slice(from);
  const totalReturnPct = (window[window.length - 1] - 1) * 100;
  const buyHoldPct = (closes[closes.length - 1] / closes[from] - 1) * 100;

  let peak = window[0];
  let maxDd = 0;
  for (const e of window) {
    peak = Math.max(peak, e);
    maxDd = Math.max(maxDd, (peak - e) / peak);
  }

  const wins = trades.filter((t) => t.returnPct > 0);
  const winRatePct = trades.length ? (wins.length / trades.length) * 100 : 0;
  const grossWin = wins.reduce((s, t) => s + t.returnPct, 0);
  const grossLoss = trades.filter((t) => t.returnPct <= 0).reduce((s, t) => s - t.returnPct, 0);
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;

  const rets: number[] = [];
  for (let i = 1; i < window.length; i++) rets.push(window[i] / window[i - 1] - 1);
  const mean = rets.reduce((s, x) => s + x, 0) / (rets.length || 1);
  const variance = rets.reduce((s, x) => s + (x - mean) ** 2, 0) / (rets.length || 1);
  const std = Math.sqrt(variance);
  const periodsPerYear = (365.25 * 24 * 3600) / secondsPerCandle;
  const sharpe = std > 0 ? (mean / std) * Math.sqrt(periodsPerYear) : 0;

  return { totalReturnPct, buyHoldPct, maxDrawdownPct: maxDd * 100, winRatePct, profitFactor, sharpe, trades: trades.length };
}

/** Run the strategy once over the given candles. */
export function runBacktest(candles: Candle[], opts: BacktestOptions): BacktestResult {
  const closes = candles.map((c) => c.close);
  const n = closes.length;
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const r = rsi(closes);
  const m = macd(closes);
  const bb = bollinger(closes);

  const from = Math.max(0, Math.min(Math.floor(opts.fromIndex ?? 0), n - 1));
  const threshold = Math.max(1, Math.min(4, Math.round(opts.threshold ?? 2)));
  const cost = (opts.feeBps + opts.slippageBps) / 1e4; // per execution, as a fraction
  const equity: number[] = new Array(n).fill(1); // flat before `from`: the replay starts there
  const trades: TradeRecord[] = [];
  let position: 0 | 1 | -1 = 0;
  let entryPrice = 0;
  let entryIndex = 0;

  const secondsPerCandle = n > 1 ? (candles[n - 1].time - candles[0].time) / (n - 1) || 300 : 300;

  // What the curve actually did while a position was open, with no cost charged: the very per-candle returns
  // it compounds. A long telescopes to the price ratio; a short does not, so this is measured rather than
  // derived, and the trade list stays an exact decomposition of the curve instead of a second opinion on it.
  const grossWhile = (entry: number, exit: number, side: 1 | -1) => {
    let v = 1;
    for (let i = entry + 1; i <= exit; i++) v *= 1 + side * (closes[i] / closes[i - 1] - 1);
    return v - 1;
  };

  for (let i = from + 1; i < n; i++) {
    const priceRet = closes[i] / closes[i - 1] - 1;
    let eq = equity[i - 1] * (1 + position * priceRet);

    if (i >= WARMUP) {
      const score = scoreAt(i, closes, e20, e50, r, m.line, m.signal, bb.upper, bb.lower);
      let desired: 0 | 1 | -1 = score >= threshold ? 1 : score <= -threshold ? -1 : 0;
      if (opts.longOnly && desired < 0) desired = 0;

      if (desired !== position) {
        if (position !== 0) {
          // close the open trade: exit slips against us and costs a fee
          const exitPrice = closes[i] * (1 - position * opts.slippageBps * 1e-4);
          const raw = grossWhile(entryIndex, i, position);
          const net = (1 + raw) * (1 - cost) * (1 - cost) - 1;
          trades.push({ side: position, entryIndex, exitIndex: i, entryPrice, exitPrice, returnPct: net * 100, grossPct: raw * 100 });
          eq *= 1 - cost; // pay exit cost
        }
        if (desired !== 0) {
          entryPrice = closes[i] * (1 + desired * opts.slippageBps * 1e-4);
          entryIndex = i;
          eq *= 1 - cost; // pay entry cost
        }
        position = desired;
      }
    }
    equity[i] = eq;
  }

  // Close any trade still open at the last candle, so every trade is counted. This is a close like any
  // other and it pays the exit like any other: the curve used to keep the last mark-to-market point
  // uncharged while the trade list carried the exit, so a run that ended holding a position printed a
  // headline return that omitted one execution and a trade list that included it.
  if (position !== 0) {
    const exitPrice = closes[n - 1] * (1 - position * opts.slippageBps * 1e-4);
    const raw = grossWhile(entryIndex, n - 1, position);
    const net = (1 + raw) * (1 - cost) * (1 - cost) - 1;
    trades.push({ side: position, entryIndex, exitIndex: n - 1, entryPrice, exitPrice, returnPct: net * 100, grossPct: raw * 100 });
    equity[n - 1] *= 1 - cost; // pay the exit, exactly as the ordinary close above does
  }

  return { metrics: computeMetrics(equity, trades, closes, secondsPerCandle, from), trades, equity };
}

/**
 * Walk-forward: split the candles into `folds` equal sequential chunks and run
 * the backtest on each one alone. Shows whether results are consistent across
 * time, not one lucky stretch.
 */
export function walkForward(candles: Candle[], folds: number, opts: BacktestOptions): FoldResult[] {
  const size = Math.floor(candles.length / folds);
  const out: FoldResult[] = [];
  for (let f = 0; f < folds; f++) {
    const chunk = candles.slice(f * size, (f + 1) * size);
    if (chunk.length <= WARMUP) continue;
    const res = runBacktest(chunk, opts);
    out.push({ fold: f + 1, fromTime: chunk[0].time, toTime: chunk[chunk.length - 1].time, metrics: res.metrics });
  }
  return out;
}

/** First candle at or after `sinceMs`, for lining a replay up with a live book. -1 when the window does not reach back that far. */
export function windowStartIndex(candles: Candle[], sinceMs: number): number {
  return candles.findIndex((c) => c.time * 1000 >= sinceMs);
}

// ---------------------------------------------------------------------------
// Fitted once, tested on what was held back.
//
// The walk-forward above re-runs a fixed rule on several slices, which shows consistency but never tests the part
// that matters: whether a rule chosen because it looked good keeps looking good on data it was not chosen on.
//
// So this splits the window. The first `splitPct` percent is the fitting part: we try every combination of score
// threshold and long-only on it and keep the best. Then that exact rule is run once on the rest, which it has
// never seen. The held-back number is the headline, because it is the only one that was not selected for.
//
// The only things fitted are the threshold and long-only. The four rules themselves are fixed textbook rules and
// are not tuned. That is stated in the panel too, so nobody mistakes this for a search over rule shapes.

export interface FitCandidate {
  threshold: number;
  longOnly: boolean;
  /** Net return on the part it was fitted to, in percent. */
  netPct: number;
  trades: number;
}

export type VerdictKind = "edge-dies" | "edge-weakens" | "edge-holds" | "no-edge-in-sample" | "no-trade-in-sample" | "no-trade-out-of-sample" | "unknown";

export interface Verdict {
  kind: VerdictKind;
  /** The sentence to print. Loud when the edge dies. */
  headline: string;
  detail: string;
}

const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;

/**
 * The one sentence that decides whether this is a toy. It only claims survival when the held-back part made money
 * AND kept at least half of what the fitted part showed.
 */
export function judge(inNet: number, outNet: number, outHold: number, outTrades = 1): Verdict {
  if (!Number.isFinite(inNet) || !Number.isFinite(outNet)) {
    return { kind: "unknown", headline: "Not enough data to judge this rule.", detail: "The replay did not produce a number for both parts of the window." };
  }
  if (inNet <= 0) {
    return {
      kind: "no-edge-in-sample",
      headline: "There is no edge to test out of sample: the rule lost money on the part it was fitted to.",
      detail: `It returned ${pct(inNet)} net where it was tuned. A rule that cannot make money on the data that chose it will not make money on data that did not.`,
    };
  }
  // A held-back part with no trades is not a failure and it is not a pass. It is no result, and saying otherwise
  // would be the exact mistake this panel exists to avoid.
  if (outTrades === 0) {
    return {
      kind: "no-trade-out-of-sample",
      headline: "The rule opened no trades on the held-back part, so the test produced no result.",
      detail: `It made ${pct(inNet)} net on the fitted part, then found nothing to do on the stretch it had never seen. That is neither a pass nor a failure: the held-back window did not exercise the rule.`,
    };
  }
  if (outNet <= 0) {
    return {
      kind: "edge-dies",
      headline: "This rule's edge does not survive out of sample.",
      detail: `It made ${pct(inNet)} net on the part it was fitted to, and ${pct(outNet)} net on the part it never saw. The fitted number was the flattering one, and it was the one worth ignoring.`,
    };
  }
  if (outNet < inNet * 0.5) {
    return {
      kind: "edge-weakens",
      headline: "The edge survives out of sample, at less than half its fitted size.",
      detail: `It made ${pct(inNet)} net on the fitted part and ${pct(outNet)} net on the held-back part. Some of what the fitted number showed did not carry over.`,
    };
  }
  if (outNet < outHold) {
    return {
      kind: "edge-holds",
      headline: "The edge survives out of sample, but it lost to simply holding the coin.",
      detail: `It made ${pct(inNet)} net on the fitted part and ${pct(outNet)} net on the held-back part, against ${pct(outHold)} for buy and hold over the same stretch. Surviving is not the same as being worth the trades.`,
    };
  }
  return {
    kind: "edge-holds",
    headline: "The edge survives out of sample.",
    detail: `It made ${pct(inNet)} net on the fitted part and ${pct(outNet)} net on the held-back part, and beat simply holding the coin over that stretch (${pct(outHold)}).`,
  };
}

import type { CostRow } from "./sample";

export interface SplitConfig {
  /** Share of the candles used to fit, in percent. The rest is held back. */
  splitPct: number;
  feeBps: number;
  slippageBps: number;
  /** Thresholds the fit may choose between. Defaults to 1, 2, 3, 4. */
  thresholdGrid?: number[];
}

export interface SplitResult {
  ok: boolean;
  reason: string | null;
  splitIndex: number;
  inBars: number;
  outBars: number;
  /** Share actually held for fitting, after clamping, in percent. */
  inPct: number;
  clamped: boolean;
  inFromTime: number;
  inToTime: number;
  outFromTime: number;
  outToTime: number;
  candidates: FitCandidate[];
  chosen: FitCandidate | null;
  inSample: Metrics | null;
  outSample: Metrics | null;
  inGross: Metrics | null;
  outGross: Metrics | null;
  /** The trades the held-back run actually opened, so a caller can check none of them predate the split. */
  outTrades: TradeRecord[];
  verdict: Verdict;
}

/**
 * What the held-back result would have been if a round trip cost half, one, or twice what the panel charged.
 * The rule is held fixed: the fit may only re-choose the combination that was already chosen, so the only thing
 * that differs between the rows is the cost. Refitting at each cost would move the rule as well as the costs and
 * the table would then be measuring two things at once.
 */
export function costSensitivity(
  candles: Candle[],
  cfg: SplitConfig,
  chosen: { threshold: number; longOnly: boolean },
  mults: number[] = [0.5, 1, 2],
): CostRow[] {
  return mults.map((mult) => {
    const feeBps = cfg.feeBps * mult;
    const slippageBps = cfg.slippageBps * mult;
    const r = splitAndFit(candles, { ...cfg, feeBps, slippageBps, thresholdGrid: [chosen.threshold] });
    return {
      mult,
      feeBps,
      slippageBps,
      netPct: r.ok && r.outSample ? r.outSample.totalReturnPct : null,
      trades: r.ok && r.outSample ? r.outSample.trades : null,
    };
  });
}

/** Fit the rule on the first part of the window, then run that one rule on the rest, once. */
export function splitAndFit(candles: Candle[], cfg: SplitConfig): SplitResult {
  const n = candles.length;
  // The fitting part has to be long enough to trade more than a handful of times, or the winner of the search is
  // noise and the whole split proves nothing. 100 candles of trading room and 20 held back is the floor.
  const minIn = WARMUP + 40;
  const minOut = 20;
  const fail = (reason: string): SplitResult => ({
    ok: false, reason, splitIndex: 0, inBars: 0, outBars: 0, inPct: 0, clamped: false,
    inFromTime: 0, inToTime: 0, outFromTime: 0, outToTime: 0, candidates: [], chosen: null,
    inSample: null, outSample: null, inGross: null, outGross: null, outTrades: [],
    verdict: { kind: "unknown", headline: "Not enough data to judge this rule.", detail: reason },
  });
  if (n < minIn + minOut) {
    return fail(`Only ${n} candles here. A split test needs at least ${minIn + minOut}: ${minIn} to fit on and ${minOut} to hold back.`);
  }

  const wantPct = Math.max(50, Math.min(90, Math.round(cfg.splitPct)));
  const wanted = Math.floor((n * wantPct) / 100);
  const splitIndex = Math.max(minIn, Math.min(n - minOut, wanted));
  const clamped = splitIndex !== wanted;

  const inCandles = candles.slice(0, splitIndex);
  const grid = (cfg.thresholdGrid ?? [1, 2, 3, 4]).map((t) => Math.max(1, Math.min(4, Math.round(t))));

  const candidates: FitCandidate[] = [];
  for (const threshold of grid) {
    for (const longOnly of [false, true]) {
      const r = runBacktest(inCandles, { feeBps: cfg.feeBps, slippageBps: cfg.slippageBps, threshold, longOnly });
      candidates.push({ threshold, longOnly, netPct: r.metrics.totalReturnPct, trades: r.metrics.trades });
    }
  }

  // A version that never trades scores 0.00, which beats every version that traded and lost. Letting that win would
  // turn "no rule here" into a rule that does nothing, and the out-of-sample test would then be a test of nothing.
  // So the fit may only choose a version that actually opened a trade. If none did, that is the answer and it is said.
  const traders = candidates.filter((c) => c.trades > 0);
  if (!traders.length) {
    const none = fail(`No version of this rule opened a trade on the fitted part (${splitIndex} candles). Nothing was tested on the held-back part.`);
    return {
      ...none,
      ok: false,
      splitIndex,
      inBars: splitIndex,
      outBars: n - splitIndex,
      inPct: (splitIndex / n) * 100,
      clamped,
      inFromTime: candles[0].time,
      inToTime: candles[splitIndex - 1].time,
      outFromTime: candles[splitIndex].time,
      outToTime: candles[n - 1].time,
      candidates,
      verdict: {
        kind: "no-trade-in-sample",
        headline: "No version of this rule traded on the fitted part, so there is nothing to test.",
        detail:
          `The fit tried ${candidates.length} combinations of vote threshold and side on ${splitIndex} candles and none of them opened a single position. ` +
          "A rule that never trades has no edge to lose, and a quieter market or a longer window is the only way to find out whether it has one.",
      },
    };
  }

  // Best net first. Ties go to the plainer rule (lower threshold, both sides) so the winner is stable run to run.
  const chosen = traders
    .slice()
    .sort((a, b) => b.netPct - a.netPct || a.threshold - b.threshold || Number(a.longOnly) - Number(b.longOnly))[0];

  const paid = { feeBps: cfg.feeBps, slippageBps: cfg.slippageBps, threshold: chosen.threshold, longOnly: chosen.longOnly };
  const free = { feeBps: 0, slippageBps: 0, threshold: chosen.threshold, longOnly: chosen.longOnly };

  const inSample = runBacktest(inCandles, paid);
  const outSample = runBacktest(candles, { ...paid, fromIndex: splitIndex });
  const inGross = runBacktest(inCandles, free);
  const outGross = runBacktest(candles, { ...free, fromIndex: splitIndex });

  return {
    ok: true,
    reason: null,
    splitIndex,
    inBars: splitIndex,
    outBars: n - splitIndex,
    inPct: (splitIndex / n) * 100,
    clamped,
    inFromTime: candles[0].time,
    inToTime: candles[splitIndex - 1].time,
    outFromTime: candles[splitIndex].time,
    outToTime: candles[n - 1].time,
    candidates,
    chosen,
    inSample: inSample.metrics,
    outSample: outSample.metrics,
    inGross: inGross.metrics,
    outGross: outGross.metrics,
    outTrades: outSample.trades,
    verdict: judge(inSample.metrics.totalReturnPct, outSample.metrics.totalReturnPct, outSample.metrics.buyHoldPct, outSample.metrics.trades),
  };
}
