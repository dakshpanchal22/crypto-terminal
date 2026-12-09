// Tests for the backtester. We use made-up candle series where we already
// know what the right answer must be.

import { describe, expect, it } from "vitest";
import { runBacktest, scoreAt, walkForward, windowStartIndex, WARMUP } from "./backtest";
import { Candle } from "./types";

function candlesFromCloses(closes: number[]): Candle[] {
  return closes.map((c, i) => ({ time: 1700000000 + i * 300, open: c, high: c, low: c, close: c, volume: 1 }));
}

// A wavy series that goes up and down, so the rules fire both ways.
function wave(n: number): Candle[] {
  const closes: number[] = [];
  for (let i = 0; i < n; i++) closes.push(100 + 20 * Math.sin(i / 15) + 5 * Math.sin(i / 4));
  return candlesFromCloses(closes);
}

describe("scoreAt", () => {
  it("maps indicator values to the same votes as signals.ts", () => {
    const closes = [100];
    // all bullish: trend up, rsi oversold, macd above, under lower band -> +4
    expect(scoreAt(0, closes, [11], [10], [20], [2], [1], [105], [101])).toBe(4);
    // all bearish -> -4
    expect(scoreAt(0, closes, [9], [10], [80], [1], [2], [99], [95])).toBe(-4);
    // neutral: trend equal, rsi mid, macd equal, inside bands -> 0
    expect(scoreAt(0, closes, [10], [10], [50], [1], [1], [105], [95])).toBe(0);
  });

  it("returns 0 when any indicator is not ready (NaN)", () => {
    expect(scoreAt(0, [100], [NaN], [10], [50], [1], [1], [105], [95])).toBe(0);
  });
});

describe("runBacktest", () => {
  it("never trades on a perfectly flat market, so equity stays 1", () => {
    const flat = candlesFromCloses(Array(200).fill(100));
    const res = runBacktest(flat, { feeBps: 10, slippageBps: 5 });
    expect(res.trades.length).toBe(0);
    expect(res.equity[res.equity.length - 1]).toBeCloseTo(1, 10);
    expect(res.metrics.totalReturnPct).toBeCloseTo(0, 10);
  });

  it("fees always make the result worse, never better", () => {
    const data = wave(400);
    const free = runBacktest(data, { feeBps: 0, slippageBps: 0 });
    const costly = runBacktest(data, { feeBps: 50, slippageBps: 25 });
    expect(costly.trades.length).toBe(free.trades.length);
    expect(costly.metrics.totalReturnPct).toBeLessThan(free.metrics.totalReturnPct);
  });

  it("reports buy & hold as plain first-to-last price change", () => {
    const data = wave(400);
    const res = runBacktest(data, { feeBps: 10, slippageBps: 5 });
    const closes = data.map((c) => c.close);
    expect(res.metrics.buyHoldPct).toBeCloseTo((closes[399] / closes[0] - 1) * 100, 6);
  });

  it("actually opens and closes trades on a wavy market", () => {
    const res = runBacktest(wave(500), { feeBps: 10, slippageBps: 5 });
    expect(res.trades.length).toBeGreaterThan(0);
    for (const t of res.trades) {
      expect(t.exitIndex).toBeGreaterThan(t.entryIndex);
      expect(t.exitIndex).toBeGreaterThanOrEqual(WARMUP);
    }
  });

  it("equity curve has one value per candle and starts at 1", () => {
    const data = wave(300);
    const res = runBacktest(data, { feeBps: 10, slippageBps: 5 });
    expect(res.equity.length).toBe(data.length);
    expect(res.equity[0]).toBe(1);
    expect(res.metrics.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    expect(res.metrics.winRatePct).toBeGreaterThanOrEqual(0);
    expect(res.metrics.winRatePct).toBeLessThanOrEqual(100);
  });

  it("longOnly never opens a short trade", () => {
    const res = runBacktest(wave(500), { feeBps: 10, slippageBps: 5, longOnly: true });
    expect(res.trades.every((t) => t.side === 1)).toBe(true);
  });
});

describe("walkForward", () => {
  it("splits history into sequential folds and scores each one", () => {
    const data = wave(600);
    const folds = walkForward(data, 4, { feeBps: 10, slippageBps: 5 });
    expect(folds.length).toBe(4);
    for (let i = 1; i < folds.length; i++) {
      expect(folds[i].fromTime).toBeGreaterThan(folds[i - 1].fromTime);
    }
    for (const f of folds) {
      expect(Number.isFinite(f.metrics.totalReturnPct)).toBe(true);
    }
  });

  it("skips folds too small to warm up the indicators", () => {
    const folds = walkForward(wave(200), 10, { feeBps: 10, slippageBps: 5 });
    expect(folds.length).toBe(0);
  });
});

describe("windowed replay", () => {
  const cs = candlesFromCloses(Array.from({ length: 400 }, (_, i) => 100 + i * 0.25));

  it("stays flat before the start index and measures from there", () => {
    const from = 300;
    const res = runBacktest(cs, { feeBps: 10, slippageBps: 5, fromIndex: from });
    for (let i = 0; i <= from; i++) expect(res.equity[i]).toBe(1);
    // buy and hold over the window only, not from candle zero
    expect(res.metrics.buyHoldPct).toBeCloseTo((cs[cs.length - 1].close / cs[from].close - 1) * 100, 6);
    expect(res.metrics.buyHoldPct).toBeLessThan((cs[cs.length - 1].close / cs[0].close - 1) * 100);
  });

  it("matches a replay of the slice itself, so the window is honest", () => {
    const from = 200;
    const windowed = runBacktest(cs, { feeBps: 10, slippageBps: 5, fromIndex: from });
    const sliced = runBacktest(cs.slice(from), { feeBps: 10, slippageBps: 5 });
    expect(windowed.metrics.buyHoldPct).toBeCloseTo(sliced.metrics.buyHoldPct, 6);
  });

  it("finds the first candle at or after a moment in time", () => {
    expect(windowStartIndex(cs, cs[10].time * 1000)).toBe(10);
    expect(windowStartIndex(cs, cs[10].time * 1000 - 1)).toBe(10);
    expect(windowStartIndex(cs, cs[10].time * 1000 + 1)).toBe(11);
    expect(windowStartIndex(cs, cs[0].time * 1000 - 5000)).toBe(0);
    expect(windowStartIndex(cs, cs[cs.length - 1].time * 1000 + 5000)).toBe(-1);
  });
});
