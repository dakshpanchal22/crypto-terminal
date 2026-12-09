import { describe, expect, it } from "vitest";
import { backtest, findSetups, levelsFor, pendingTriggers, priorDayLevels, simulate, stats, DAY } from "./vpstrategy";
import type { Candle } from "../types";

const base = 20000 * DAY; // an exact UTC midnight
const k = (h: number, o: number, hi: number, lo: number, c: number, v = 100): Candle => ({ time: base + h * 3600, open: o, high: hi, low: lo, close: c, volume: v });
// Day 1: heavy trading 98..102, a thin tail down to 90 and up to 110.
const day1 = (): Candle[] => { const r: Candle[] = []; for (let h = 0; h < 24; h++) r.push(h === 5 ? k(h, 98, 98, 90, 94, 5) : h === 9 ? k(h, 102, 110, 102, 106, 5) : (h % 2 ? k(h, 100, 102, 98, 100, 20) : k(h, 100, 100.5, 99.5, 100, 100))); return r; };
const d2 = (h: number, o: number, hi: number, lo: number, c: number): Candle => k(24 + h, o, hi, lo, c, 50);

describe("volume profile levels", () => {
  it("finds POC and a value area around the heavy zone", () => {
    const L = levelsFor(day1(), 0, 23, 20000)!;
    expect(L.poc).toBeGreaterThan(99.3); expect(L.poc).toBeLessThan(100.6);
    expect(L.vah).toBeGreaterThan(L.poc); expect(L.val).toBeLessThan(L.poc);
    expect(L.vah).toBeLessThanOrEqual(103); expect(L.val).toBeGreaterThanOrEqual(97); expect(L.hi).toBe(110); expect(L.lo).toBe(90);
  });
  it("uses the previous day only, so day 1 alone gives no levels", () => {
    expect(priorDayLevels(day1()).size).toBe(0);
    expect(priorDayLevels([...day1(), d2(0, 100, 100.5, 99.5, 100), ...Array.from({ length: 5 }, (_, i) => d2(i + 1, 100, 100.5, 99.5, 100))]).size).toBe(1);
  });
  it("returns null with no volume or no range", () => { expect(levelsFor([k(0, 1, 1, 1, 1, 0), k(1, 1, 1, 1, 1, 0)], 0, 1, 1)).toBeNull(); });
});

describe("setups", () => {
  const flat = Array.from({ length: 4 }, (_, i) => d2(i, 100, 100.5, 99.5, 100));
  const VAL = priorDayLevels([...day1(), ...flat, d2(4, 100, 100, 100, 100)]).get(20001)!.val;
  const probe = () => d2(4, VAL - 0.05, VAL + 0.1, VAL - 0.5, VAL + 0.05);
  it("finds a value area edge reclaim long and sizes entry, stop and targets from the levels", () => {
    const c = [...day1(), ...flat, probe(), d2(5, VAL + 0.1, 101, VAL, 100.9)];
    const L = priorDayLevels(c).get(20001)!;
    const s = findSetups(c, { minRR: 0.1 }).filter((x) => x.kind === "va-reject");
    expect(s.length).toBe(1); const x = s[0];
    expect(x.side).toBe("long"); expect(x.entry).toBeCloseTo(VAL + 0.05, 9); expect(x.stop).toBeLessThan(VAL - 0.5); expect(x.t1).toBeCloseTo(L.poc, 6); expect(x.t2).toBeCloseTo(L.vah, 6);
    expect(x.rr1).toBeGreaterThan(0.1); expect(x.rr2).toBeGreaterThan(x.rr1);
    const t = simulate(c, x); expect(t.outcome).toBe("t1"); expect(t.exit).toBeCloseTo(L.poc, 6); expect(t.r).toBeCloseTo(x.rr1 - (x.entry * 0.001) / (x.entry - x.stop), 6);
  });
  it("takes the stop first when one candle touches both", () => {
    const c = [...day1(), ...flat, probe(), d2(5, VAL + 0.1, 103, 90, 99)];
    const x = findSetups(c, { minRR: 0.1 })[0]; const t = simulate(c, x);
    expect(t.outcome).toBe("stop"); expect(t.r).toBeLessThan(-1);
  });
  it("flags a trade as open when there are not enough candles to finish", () => {
    const c = [...day1(), ...flat, probe(), d2(5, VAL + 0.1, VAL + 0.15, VAL, VAL + 0.12)];
    const x = findSetups(c, { minRR: 0.1 })[0]; expect(simulate(c, x).outcome).toBe("open");
  });
  it("respects the minimum R:R filter and gives nothing without a prior day", () => {
    const c = [...day1(), ...flat, probe()];
    expect(findSetups(c, { minRR: 50 })).toEqual([]); expect(findSetups(day1())).toEqual([]);
  });
});

describe("stats", () => {
  it("computes win rate, average R, profit factor and drawdown and skips open trades", () => {
    const mk = (r: number, outcome: "t1" | "stop" | "open" = "t1") => ({ i: 0, time: 0, kind: "va-reject", side: "long", entry: 1, stop: 0, t1: 2, t2: 3, rr1: 1, rr2: 2, note: "", exit: 1, exitI: 1, outcome, r }) as never;
    const s = stats([mk(2), mk(-1, "stop"), mk(-1, "stop"), mk(5, "open")]);
    expect(s.n).toBe(3); expect(s.wins).toBe(1); expect(s.winRate).toBeCloseTo(1 / 3); expect(s.avgR).toBeCloseTo(0); expect(s.profitFactor).toBeCloseTo(1); expect(s.maxDD).toBeCloseTo(2);
  });
  it("backtest on short input is empty, not an error", () => { const b = backtest([]); expect(b.trades).toEqual([]); expect(b.all.n).toBe(0); });
});

describe("pending triggers", () => {
  const L = levelsFor(day1(), 0, 23, 20000)!;
  it("lists the levels where each rule would fire, nearest first, with a stop and targets", () => {
    const t = pendingTriggers(L, (L.poc + L.vah) / 2, 0.5, 10);
    expect(t.length).toBeGreaterThan(2);
    expect(t[0].trigger).toBeCloseTo(L.vah, 6); // the VAH edge is the closest level above price
    expect(t[0].trigger).toBeCloseTo(L.vah, 6);
    const short = t.find((x) => x.kind === "va-reject" && x.side === "short")!;
    expect(short.trigger).toBeCloseTo(L.vah, 6); expect(short.stop).toBeGreaterThan(L.vah); expect(short.t1).toBeCloseTo(L.poc, 6); expect(short.t2).toBeCloseTo(L.val, 6);
    for (const x of t) { expect(Math.abs(x.distPct)).toBeLessThanOrEqual(10); expect(x.rr1).toBeGreaterThan(0); }
    const dist = t.map((x) => Math.abs(x.distPct)); expect([...dist].sort((a, b) => a - b)).toEqual(dist);
  });
  it("returns nothing without a usable ATR or price", () => { expect(pendingTriggers(L, 100, 0)).toEqual([]); expect(pendingTriggers(L, 0, 1)).toEqual([]); });
  it("drops triggers further away than the distance limit", () => { expect(pendingTriggers(L, L.poc, 0.5, 0.001).length).toBe(0); });
});
