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
}

export const WARMUP = 60; // candles needed before every indicator is valid

export interface TradeRecord {
  side: 1 | -1; // 1 = long, -1 = short
  entryIndex: number;
  exitIndex: number; // index of the candle where the trade closed
  entryPrice: number;
  exitPrice: number;
  returnPct: number; // net of fees and slippage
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
  const cost = (opts.feeBps + opts.slippageBps) / 1e4; // per execution, as a fraction
  const equity: number[] = new Array(n).fill(1); // flat before `from`: the replay starts there
  const trades: TradeRecord[] = [];
  let position: 0 | 1 | -1 = 0;
  let entryPrice = 0;
  let entryIndex = 0;
  let entryFeePaid = 0;

  const secondsPerCandle = n > 1 ? (candles[n - 1].time - candles[0].time) / (n - 1) || 300 : 300;

  for (let i = from + 1; i < n; i++) {
    const priceRet = closes[i] / closes[i - 1] - 1;
    let eq = equity[i - 1] * (1 + position * priceRet);

    if (i >= WARMUP) {
      const score = scoreAt(i, closes, e20, e50, r, m.line, m.signal, bb.upper, bb.lower);
      let desired: 0 | 1 | -1 = score >= 2 ? 1 : score <= -2 ? -1 : 0;
      if (opts.longOnly && desired < 0) desired = 0;

      if (desired !== position) {
        if (position !== 0) {
          // close the open trade: exit slips against us and costs a fee
          const exitPrice = closes[i] * (1 - position * opts.slippageBps * 1e-4);
          const gross = position * (exitPrice / entryPrice - 1);
          const net = gross - entryFeePaid - opts.feeBps * 1e-4;
          trades.push({ side: position, entryIndex, exitIndex: i, entryPrice, exitPrice, returnPct: net * 100 });
          eq *= 1 - cost; // pay exit cost
        }
        if (desired !== 0) {
          entryPrice = closes[i] * (1 + desired * opts.slippageBps * 1e-4);
          entryIndex = i;
          entryFeePaid = opts.feeBps * 1e-4;
          eq *= 1 - cost; // pay entry cost
        }
        position = desired;
      }
    }
    equity[i] = eq;
  }

  // close any trade still open at the last candle, so every trade is counted
  if (position !== 0) {
    const exitPrice = closes[n - 1] * (1 - position * opts.slippageBps * 1e-4);
    const gross = position * (exitPrice / entryPrice - 1);
    const net = gross - entryFeePaid - opts.feeBps * 1e-4;
    trades.push({ side: position, entryIndex, exitIndex: n - 1, entryPrice, exitPrice, returnPct: net * 100 });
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
