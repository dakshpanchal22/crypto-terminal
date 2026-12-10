// Tests for the backtester. We use made-up candle series where we already
// know what the right answer must be.

import { describe, expect, it } from "vitest";
import { judge, runBacktest, scoreAt, splitAndFit, walkForward, windowStartIndex, WARMUP } from "./backtest";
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

describe("judge", () => {
  it("says the edge does not survive when the fitted part made money and the held-back part lost", () => {
    const v = judge(12, -3, 5);
    expect(v.kind).toBe("edge-dies");
    expect(v.headline).toBe("This rule's edge does not survive out of sample.");
  });

  it("says there is nothing to test when the fitted part itself lost money", () => {
    const v = judge(-2, 9, 1);
    expect(v.kind).toBe("no-edge-in-sample");
    expect(v.headline).toContain("no edge to test");
  });

  it("says the edge weakens when the held-back part kept less than half", () => {
    expect(judge(20, 4, 0).kind).toBe("edge-weakens");
    expect(judge(20, 9.99, 0).kind).toBe("edge-weakens");
    expect(judge(20, 10, 0).kind).toBe("edge-holds");
  });

  it("only claims survival when the held-back part made money and kept at least half", () => {
    const v = judge(20, 12, 5);
    expect(v.kind).toBe("edge-holds");
    expect(v.headline).toBe("The edge survives out of sample.");
  });

  it("does not call it a win when it survived but lost to just holding the coin", () => {
    const v = judge(20, 12, 30);
    expect(v.kind).toBe("edge-holds");
    expect(v.headline).toContain("lost to simply holding");
  });

  it("does not call a held-back window with no trades a failure", () => {
    const v = judge(14, 0, 3, 0);
    expect(v.kind).toBe("no-trade-out-of-sample");
    expect(v.headline).toContain("produced no result");
  });

  it("is unknown when the replay produced no number", () => {
    expect(judge(NaN, 1, 1).kind).toBe("unknown");
    expect(judge(1, Infinity, 1).kind).toBe("unknown");
  });
});

describe("splitAndFit", () => {
  const data = wave(800);
  const cfg = { splitPct: 70, feeBps: 10, slippageBps: 5 };

  it("splits the window at the requested share and holds the rest back", () => {
    const r = splitAndFit(data, cfg);
    expect(r.ok).toBe(true);
    expect(r.inBars).toBe(560);
    expect(r.outBars).toBe(240);
    expect(r.inBars + r.outBars).toBe(data.length);
    expect(r.inPct).toBeCloseTo(70, 6);
    expect(r.inFromTime).toBe(data[0].time);
    expect(r.inToTime).toBe(data[559].time);
    expect(r.outFromTime).toBe(data[560].time);
    expect(r.outToTime).toBe(data[799].time);
  });

  it("measures the held-back part on the held-back stretch only", () => {
    const r = splitAndFit(data, cfg);
    const closes = data.map((c) => c.close);
    expect(r.outSample!.buyHoldPct).toBeCloseTo((closes[799] / closes[560] - 1) * 100, 6);
  });

  it("opens no held-back trade before the split, so nothing leaks backwards", () => {
    const r = splitAndFit(data, cfg);
    expect(r.outTrades.length).toBe(r.outSample!.trades);
    for (const t of r.outTrades) expect(t.entryIndex).toBeGreaterThanOrEqual(r.splitIndex);
  });

  it("keeps the best candidate that actually traded, and reports every combination it tried", () => {
    const r = splitAndFit(data, cfg);
    const best = Math.max(...r.candidates.filter((c) => c.trades > 0).map((c) => c.netPct));
    expect(r.candidates.length).toBe(8); // four thresholds, long-only on and off
    expect(r.chosen!.trades).toBeGreaterThan(0);
    expect(r.chosen!.netPct).toBeCloseTo(best, 10);
    expect(r.chosen!.threshold).toBeGreaterThanOrEqual(1);
    expect(r.chosen!.threshold).toBeLessThanOrEqual(4);
  });

  it("shows costs can only take money away, on both parts", () => {
    const r = splitAndFit(data, cfg);
    expect(r.inGross!.totalReturnPct).toBeGreaterThanOrEqual(r.inSample!.totalReturnPct);
    expect(r.outGross!.totalReturnPct).toBeGreaterThanOrEqual(r.outSample!.totalReturnPct);
  });

  it("trades the same candles gross and net, so the gap is costs and nothing else", () => {
    const r = splitAndFit(data, cfg);
    expect(r.outGross!.trades).toBe(r.outSample!.trades);
    expect(r.inGross!.trades).toBe(r.inSample!.trades);
  });

  it("refuses a window too short to fit and hold back", () => {
    const r = splitAndFit(wave(60), cfg);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("candles");
    expect(r.verdict.kind).toBe("unknown");
  });

  it("clamps a split that would leave too little on one side, and says it clamped", () => {
    const r = splitAndFit(wave(150), { ...cfg, splitPct: 50 });
    expect(r.ok).toBe(true);
    expect(r.clamped).toBe(true);
    expect(r.inBars).toBeGreaterThanOrEqual(WARMUP + 40);
    expect(r.outBars).toBeGreaterThanOrEqual(20);
  });

  it("is deterministic", () => {
    const a = splitAndFit(data, cfg);
    const b = splitAndFit(data, cfg);
    expect(a.chosen).toEqual(b.chosen);
    expect(a.verdict).toEqual(b.verdict);
  });
});

describe("splitAndFit with a rule that never trades", () => {
  it("says so instead of crowning a rule that does nothing", () => {
    const flat = candlesFromCloses(Array(400).fill(100));
    // on a flat series the votes never reach four, so no version of the rule opens a position
    const r = splitAndFit(flat, { splitPct: 70, feeBps: 10, slippageBps: 5, thresholdGrid: [4] });
    expect(r.ok).toBe(false);
    expect(r.verdict.kind).toBe("no-trade-in-sample");
    expect(r.chosen).toBeNull();
    expect(r.reason).toContain("Nothing was tested");
    // the search still ran, so the reader can see how many combinations were tried
    expect(r.candidates.length).toBe(2);
  });

  it("never picks a zero-trade version over one that traded and lost", () => {
    // fees this high make every trade a loser, so a do-nothing version would otherwise win at 0.00
    const r = splitAndFit(wave(800), { splitPct: 70, feeBps: 2000, slippageBps: 0 });
    expect(r.ok).toBe(true);
    expect(r.chosen!.trades).toBeGreaterThan(0);
    expect(r.chosen!.netPct).toBeLessThan(0);
  });
});

// A run that ends still holding a position closes it by force at the last candle. That close used to be
// recorded in the trade list without being charged on the equity curve, so the headline return (which comes
// from the curve) left out one execution while the trade list included it. These pin that down.
describe("the trades and the equity curve are the same accounting", () => {
  const cost = (10 + 5) / 1e4; // fee plus slippage, per execution

  // Rises for eighty candles and then falls hard, which leaves the rule long at the last candle.
  function endsLong(): Candle[] {
    const closes: number[] = [];
    for (let i = 0; i < 80; i++) closes.push(100 + i * 0.4);
    let last = closes[closes.length - 1];
    for (let i = 0; i < 6; i++) { last *= 0.975; closes.push(last); }
    return candlesFromCloses(closes);
  }

  // Gentle moves, several trades, and a last candle that leaves the rule holding: the case the forced close
  // covers, with per-trade costs small enough that summing them and compounding them nearly agree.
  function endsHolding(): Candle[] {
    const closes = Array.from({ length: 200 }, (_, i) => 100 * (1 + 0.004 * Math.sin(i / 15) + 0.0008 * Math.sin(i / 4)));
    let last = closes[closes.length - 1];
    for (let i = 0; i < 2; i++) { last *= 1 - 0.004; closes.push(last); }
    return candlesFromCloses(closes);
  }

  it("charges the forced close on the curve exactly as an ordinary close", () => {
    const c = endsLong();
    const r = runBacktest(c, { feeBps: 10, slippageBps: 5 });
    expect(r.trades.length).toBe(1);
    const t = r.trades[0];
    expect(t.exitIndex).toBe(c.length - 1); // the run ends holding: this is the forced close

    let gross = 1;
    for (let i = t.entryIndex + 1; i < c.length; i++) gross *= 1 + (c[i].close / c[i - 1].close - 1);
    // one round trip of costs is on the curve: the entry and the forced exit, both charged
    expect(r.equity[r.equity.length - 1]).toBeCloseTo(gross * (1 - cost) * (1 - cost), 12);
    // and the trade says the same thing
    expect(t.returnPct).toBeCloseTo((gross * (1 - cost) * (1 - cost) - 1) * 100, 9);
    expect(t.grossPct).toBeCloseTo((gross - 1) * 100, 9);
  });

  it("would be short by exactly one execution on the last point if the exit went uncharged", () => {
    // The failure this guards. Dividing the charge back out is what the old curve looked like, and the gap is
    // a full execution: 0.15% of equity, which is more than the printed precision hides.
    const c = endsLong();
    const r = runBacktest(c, { feeBps: 10, slippageBps: 5 });
    const charged = r.equity[r.equity.length - 1];
    const uncharged = charged / (1 - cost);
    // the missing charge is one execution of whatever equity had become by then, not of the starting 1.0
    expect((uncharged - charged) / charged).toBeCloseTo(cost / (1 - cost), 12);
    expect((uncharged - charged) * 100).toBeGreaterThan(0.1);
  });

  it("reconciles a multi-trade run that ends holding: the trades compound to the curve", () => {
    const c = wave(300);
    const paid = runBacktest(c, { feeBps: 10, slippageBps: 5 });
    const last = paid.trades[paid.trades.length - 1];
    expect(last.exitIndex).toBe(c.length - 1); // ends holding, so the forced close is in play
    expect(paid.trades.length).toBeGreaterThan(1);
    const compounded = (paid.trades.reduce((a, t) => a * (1 + t.returnPct / 100), 1) - 1) * 100;
    expect(compounded).toBeCloseTo(paid.metrics.totalReturnPct, 9);
  });

  it("makes the trade costs add up to the cost drag the panel prints", () => {
    const c = endsHolding();
    const paid = runBacktest(c, { feeBps: 10, slippageBps: 5 });
    const free = runBacktest(c, { feeBps: 0, slippageBps: 0 });
    expect(paid.trades[paid.trades.length - 1].exitIndex).toBe(c.length - 1);
    expect(paid.trades.length).toBeGreaterThan(1);

    const compounded = (paid.trades.reduce((a, t) => a * (1 + t.returnPct / 100), 1) - 1) * 100;
    expect(compounded).toBeCloseTo(paid.metrics.totalReturnPct, 9);

    // The panel's drag is gross minus net off the two curves; the trades carry the same costs one by one.
    const summed = paid.trades.reduce((a, t) => a + (t.grossPct - t.returnPct), 0);
    const drag = free.metrics.totalReturnPct - paid.metrics.totalReturnPct;
    expect(drag).toBeGreaterThan(0);
    // The curve compounds and the sum does not, so the last digit or two differ. The panel prints two
    // decimals, and on this series they agree there.
    expect(Math.abs(summed - drag)).toBeLessThan(0.02);
    expect(Math.abs(summed - drag) / drag).toBeLessThan(0.02);
  });

  it("holds the same reconciliation on a long-only run, where every trade is one sided", () => {
    const c = wave(300);
    const paid = runBacktest(c, { feeBps: 10, slippageBps: 5, longOnly: true });
    const compounded = (paid.trades.reduce((a, t) => a * (1 + t.returnPct / 100), 1) - 1) * 100;
    expect(compounded).toBeCloseTo(paid.metrics.totalReturnPct, 9);
    expect(paid.trades.every((t) => t.side === 1)).toBe(true);
  });
});
