import { describe, expect, it } from "vitest";
import { absorption, barImbalance, deltaSeries, diagonalFlags, divergenceRate, divergences, icebergs, sessionProfile, sessions, utcSessionLabel, utcSessionStart } from "./orderflowDesk";
import type { Candle, Trade } from "./types";

const bar = (i: number, o: number, h: number, l: number, c: number, v = 10): Candle => ({ time: 1_800_000_000 + i * 60, open: o, high: h, low: l, close: c, volume: v });
const print = (id: number, time: number, price: number, qty: number, isSell: boolean): Trade => ({ id, price, qty, time, isSell });

describe("diagonal imbalances", () => {
  const g = (rows: [number, number][]) => rows.map(([buy, sell]) => [{ buy, sell }]);

  it("flags a buy band against the sell one tick below, and the mirror above", () => {
    const cells = g([[1, 10], [40, 1], [1, 40], [1, 1]]);
    expect(diagonalFlags(cells, 3, 0.01).map((row) => row[0])).toEqual([null, "ask", "bid", null]);
  });

  it("does not call a one-sided band an imbalance", () => {
    expect(diagonalFlags(g([[0, 0], [50, 0], [0, 0]]), 3, 0.01).map((row) => row[0])).toEqual([null, null, null]);
  });

  it("does not flag a diagonal that is rounding dust next to a busy band", () => {
    const cells = g([[0, 0.000001], [0.000004, 0], [500, 0]]);
    expect(diagonalFlags(cells, 3, 0.01).flat().filter(Boolean)).toEqual([]);
    // with the size floor switched off the dust diagonal would be flagged, which is what the floor guards against
    expect(diagonalFlags(cells, 3, 0, 0).flat().filter(Boolean).length).toBeGreaterThan(0);
  });

  it("never highlights a cell whose lighter side is rounding dust, however loose the floor", () => {
    // the live case: 0.00040 sitting next to 11 in a bar whose largest cell is 11
    const cells = g([[0, 0.00013], [0.00040, 0], [11, 0]]);
    for (const minShare of [0.01, 0.0001, 0]) {
      expect(diagonalFlags(cells, 3, minShare).flat().filter(Boolean)).toEqual([]);
    }
  });

  it("still flags a real diagonal where both sides are real size", () => {
    // lighter side is a quarter of the busiest cell, comfortably above the dust floor
    const cells = g([[0, 6], [24, 0], [0, 0]]);
    expect(diagonalFlags(cells, 3, 0.01)[1][0]).toBe("ask");
  });

  it("returns an empty grid when there is nothing to measure", () => {
    expect(diagonalFlags([])).toEqual([]);
  });
});

describe("delta series", () => {
  it("carries delta forward into a cumulative line and aligns to closes", () => {
    const ks = [bar(0, 100, 105, 99, 104), bar(1, 104, 108, 103, 107)];
    const trades = [
      print(1, ks[0].time * 1000 + 1000, 104, 5, false),
      print(2, ks[0].time * 1000 + 2000, 103, 2, true),
      print(3, ks[1].time * 1000 + 1000, 107, 1, true),
    ];
    const s = deltaSeries(trades, ks, 60, 8);
    expect(s.length).toBe(2);
    expect(s[0].delta).toBeCloseTo(3, 6);
    expect(s[1].cum).toBeCloseTo(2, 6);
    expect(s[1].close).toBe(107);
  });
});

describe("divergences", () => {
  it("flags price up with delta down", () => {
    const s = [
      { time: 1, delta: 0, cum: 10, close: 100 },
      { time: 2, delta: 0, cum: 8, close: 101 },
      { time: 3, delta: 0, cum: 6, close: 102 },
      { time: 4, delta: 0, cum: 4, close: 103 },
    ];
    const d = divergences(s, 3, 2);
    expect(d.length).toBe(1);
    expect(d[0].kind).toBe("bearish");
  });
  it("stays quiet when price and delta agree", () => {
    const s = [
      { time: 1, delta: 0, cum: 1, close: 100 },
      { time: 2, delta: 0, cum: 2, close: 101 },
      { time: 3, delta: 0, cum: 3, close: 102 },
      { time: 4, delta: 0, cum: 4, close: 103 },
    ];
    expect(divergences(s, 3, 2)).toEqual([]);
  });
});

describe("absorption", () => {
  it("finds heavy volume in a narrow range and ignores wide-range bars", () => {
    const ks = [
      bar(0, 100, 101, 99, 100, 5), bar(1, 100, 101, 99, 100, 5), bar(2, 100, 101, 99, 100, 5),
      bar(3, 100, 101, 99, 100, 90), // heavy volume, narrow range: absorption
      bar(4, 100, 110, 90, 100, 6), // wide range: not absorption even though volume is up
    ];
    const trades = ks.flatMap((k, i) => [print(i * 10 + 1, k.time * 1000 + 1000, 100, 1, false)]);
    const a = absorption(trades, ks, 60, 0.25);
    expect(a.length).toBe(1);
    expect(a[0].volume).toBe(90);
    expect(a[0].rangePct).toBeCloseTo(2, 6);
  });
});

describe("sessions", () => {
  it("returns whole UTC days, newest first", () => {
    const now = Date.UTC(2026, 11, 9, 15, 0, 0);
    const s = sessions(now, 2);
    expect(s.length).toBe(2);
    expect(s[0].toMs - s[0].fromMs).toBe(24 * 3600_000);
    expect(s[0].toMs).toBeGreaterThan(s[1].toMs);
  });
  it("measures a session profile from the tape and says nothing when the tape is empty", () => {
    const ms = Date.UTC(2026, 11, 9, 0, 0, 0);
    expect(sessionProfile([], ms, ms + 3600_000)).toBeNull();
    const trades = Array.from({ length: 60 }, (_, i) => print(i, ms + i * 1000, 100 + (i % 5), 1, i % 2 === 0));
    const p = sessionProfile(trades, ms, ms + 3600_000, 20);
    expect(p).not.toBeNull();
    expect(p!.prints).toBe(60);
    expect(p!.poc).toBeGreaterThan(0);
    expect(p!.vah!).toBeGreaterThanOrEqual(p!.poc!);
  });
});

describe("icebergs", () => {
  const t = (time: number, price: number, qty: number, isSell = false) => ({ id: time + price, time, price, qty, isSell });

  it("finds a level that keeps filling while the price does not move", () => {
    const trades = [
      t(1000, 100, 1), t(2000, 100.005, 1), t(3000, 100, 1), t(4000, 99.999, 1), t(5000, 100.001, 1),
      // background noise elsewhere
      t(1500, 101, 0.1), t(2500, 102, 0.1), t(3500, 98, 0.1),
    ];
    const found = icebergs(trades, { minPrints: 5, sizeMult: 4, minShare: 0, touchPct: 0 });
    expect(found.length).toBe(1);
    expect(found[0].prints).toBe(5);
    expect(found[0].size).toBeCloseTo(5, 9);
    expect(found[0].buyShare).toBe(100);
  });

  it("ignores a level that fills outside the window", () => {
    const trades = [t(1000, 100, 1), t(90000, 100, 1), t(180000, 100, 1), t(270000, 100, 1), t(360000, 100, 1)];
    expect(icebergs(trades, { windowMs: 60_000, minPrints: 5 })).toEqual([]);
  });

  it("needs the total size to beat the median print by the stated multiple", () => {
    const trades = [t(1000, 100, 1), t(2000, 100, 1), t(3000, 100, 1), t(4000, 100, 1), t(5000, 100, 1), t(6000, 200, 100)];
    // median of [1,1,1,1,1,100] is 1, so five prints of 1 clear a 4x floor; a stricter floor does not
    expect(icebergs(trades, { minPrints: 5, sizeMult: 4, minShare: 0, touchPct: 0 }).length).toBe(1);
    expect(icebergs(trades, { minPrints: 5, sizeMult: 6, minShare: 0, touchPct: 0 })).toEqual([]);
  });
});

describe("iceberg thresholds", () => {
  const t = (time: number, price: number, qty: number, isSell = false) => ({ id: time + price, time, price, qty, isSell });

  it("rejects a level that is small against the window's own volume", () => {
    // five prints of 1 at 100, but 1000 traded elsewhere in the same minute
    const trades = [t(1000, 100, 1), t(2000, 100, 1), t(3000, 100, 1), t(4000, 100, 1), t(5000, 100, 1), t(6000, 101, 1000)];
    expect(icebergs(trades, { minPrints: 5, sizeMult: 4, minShare: 0, touchPct: 0 }).length).toBe(1);
    expect(icebergs(trades, { minPrints: 5, sizeMult: 4, minShare: 0.05, touchPct: 0 })).toEqual([]);
  });

  it("rejects the touch, where refilling is ordinary market making", () => {
    const trades = [t(1000, 100, 1), t(2000, 100, 1), t(3000, 100, 1), t(4000, 100, 1), t(5000, 100, 1)];
    // the level is the last price in the window, so it is the touch
    expect(icebergs(trades, { minPrints: 5, sizeMult: 4, minShare: 0, touchPct: 0.05 })).toEqual([]);
  });
});

describe("barImbalance", () => {
  // Rows ascend by price, so row 1 is one tick above row 0.
  const cell = (buy: number, sell: number) => ({ buy, sell });

  it("counts the flags on each side and keeps the strongest ratio", () => {
    const cells = [[cell(30, 1)], [cell(300, 2)], [cell(1, 40)], [cell(1, 4)]];
    const flags: ("bid" | "ask" | null)[][] = [["ask"], ["ask"], ["bid"], [null]];
    const r = barImbalance(cells, flags, 0);
    expect(r.buy).toBe(2);
    expect(r.sell).toBe(1);
    // Row 1 buy 300 against row 0 sell 1 is the strongest of the three.
    expect(r.bestSide).toBe("buy");
    expect(r.best).toBe(300);
    expect(r.stacked).toBe(false);
  });

  it("marks a stack only when the run reaches the threshold on one side", () => {
    const cells = [[cell(9, 1)], [cell(9, 1)], [cell(9, 1)], [cell(1, 9)]];
    const flags: ("bid" | "ask" | null)[][] = [["ask"], ["ask"], ["ask"], ["bid"]];
    expect(barImbalance(cells, flags, 0).stacked).toBe(true);
    expect(barImbalance(cells, flags, 0, 4).stacked).toBe(false);
    // A gap in the run resets it.
    const broken: ("bid" | "ask" | null)[][] = [["ask"], ["ask"], [null], ["ask"]];
    expect(barImbalance(cells, broken, 0).stacked).toBe(false);
  });

  it("reports nothing rather than a ratio when no band is flagged", () => {
    const cells = [[cell(5, 5)], [cell(5, 5)]];
    const r = barImbalance(cells, [[null], [null]], 0);
    expect(r).toEqual({ buy: 0, sell: 0, best: 0, bestSide: null, stacked: false });
  });

  it("ignores a missing row instead of throwing", () => {
    const cells = [[cell(10, 1)]];
    const r = barImbalance(cells, [["ask"], ["ask"]], 0);
    expect(r.buy).toBe(2);
    expect(r.stacked).toBe(false);
  });
});

describe("divergenceRate", () => {
  // Price rises while cumulative delta falls every bar: the rule fires on every bar it can, which is the case the
  // page has to be honest about.
  const allFlag = (n: number) => Array.from({ length: n }, (_, i) => ({ time: i * 60_000, delta: -1, cum: 100 - i * 5, close: 100 + i }));
  // Price and delta move together: nothing flags, gated or not.
  const noneFlag = (n: number) => Array.from({ length: n }, (_, i) => ({ time: i * 60_000, delta: 1, cum: 100 + i * 5, close: 100 + i }));

  it("reports the flag rate per threshold and ungated", () => {
    const r = divergenceRate(allFlag(10), 3, [2, 5, 10]);
    expect(r.bars).toBe(10);
    expect(r.ungated).toBe(7);
    expect(r.byThreshold.map((t) => t.minPct)).toEqual([2, 5, 10]);
    // A 15-point cumulative move on a base near 85 clears every gate here.
    expect(r.byThreshold.every((t) => t.flagged === 7)).toBe(true);
    expect(r.byThreshold[0].ratePct).toBe(70);
  });

  it("shows a gate that bites when the move is small", () => {
    // Cumulative delta creeps: 1 point per bar on a base of 1000 is 0.1% over three bars, under every gate.
    const flat = (n: number) => Array.from({ length: n }, (_, i) => ({ time: i * 60_000, delta: -1, cum: 1000 - i, close: 100 + i }));
    const r = divergenceRate(flat(10), 3, [2]);
    expect(r.ungated).toBe(7);
    expect(r.byThreshold[0].flagged).toBe(0);
  });

  it("says nothing flags when price and delta agree", () => {
    const r = divergenceRate(noneFlag(10), 3, [2]);
    expect(r.byThreshold[0].flagged).toBe(0);
    expect(r.ungated).toBe(0);
  });

  it("returns a zero rate for an empty series rather than dividing by zero", () => {
    const r = divergenceRate([], 3, [2]);
    expect(r.bars).toBe(0);
    expect(r.ungated).toBe(0);
    expect(r.byThreshold[0].ratePct).toBe(0);
  });
});

describe("utcSessionStart and utcSessionLabel", () => {
  it("puts a bar on the UTC day it belongs to, not the reader's local day", () => {
    // 2026-12-10T23:30:00Z and 2026-12-10T00:30:00Z are the same UTC session.
    expect(utcSessionStart(Date.UTC(2026, 11, 10, 23, 30))).toBe(Date.UTC(2026, 11, 10));
    expect(utcSessionStart(Date.UTC(2026, 11, 10, 0, 30))).toBe(Date.UTC(2026, 11, 10));
    // One second before UTC midnight belongs to the previous session.
    expect(utcSessionStart(Date.UTC(2026, 11, 10, 23, 59, 59))).toBe(Date.UTC(2026, 11, 10));
    expect(utcSessionStart(Date.UTC(2026, 11, 11, 0, 0, 0))).toBe(Date.UTC(2026, 11, 11));
  });
  it("labels a session as a plain UTC date", () => {
    expect(utcSessionLabel(Date.UTC(2026, 11, 10, 23, 30))).toBe("2026-12-10");
    expect(utcSessionLabel(Date.UTC(2026, 0, 1, 0, 0))).toBe("2026-01-01");
  });
});
