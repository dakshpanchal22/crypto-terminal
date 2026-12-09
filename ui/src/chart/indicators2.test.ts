import { describe, expect, it } from "vitest";
import { adx, anchoredVwap, atrSeries, donchian, ichimoku, keltner, obv, pivots, rma, stochastic, supertrend } from "./indicators2";
import type { Candle } from "../types";

const rising = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ time: i, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 10 }));
const falling = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ time: i, open: 200 - i, high: 201 - i, low: 198 - i, close: 199 - i, volume: 10 }));
const flat = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ time: i, open: 100, high: 101, low: 99, close: 100, volume: 5 }));
const last = (a: number[]) => a[a.length - 1];

describe("indicators2", () => {
  it("rma seeds with the simple average", () => { expect(rma([1, 2, 3, 4], 3)[2]).toBeCloseTo(2); expect(Number.isNaN(rma([1, 2, 3], 3)[1])).toBe(true); });
  it("atr of a constant range is that range", () => { expect(last(atrSeries(flat(40), 14))).toBeCloseTo(2); });
  it("donchian picks the highest high and lowest low", () => { const d = donchian(rising(30), 5); expect(last(d.upper)).toBe(131); expect(last(d.lower)).toBe(124 + 0); });
  it("keltner bands straddle the middle", () => { const k = keltner(flat(60)); expect(last(k.upper)).toBeGreaterThan(last(k.mid)); expect(last(k.lower)).toBeLessThan(last(k.mid)); });
  it("supertrend is up on a steady rise and down on a steady fall", () => { expect(last(supertrend(rising(80)).dir)).toBe(1); expect(last(supertrend(falling(80)).dir)).toBe(-1); expect(last(supertrend(rising(80)).line)).toBeLessThan(rising(80)[79].close); });
  it("ichimoku midpoints on flat data", () => { const i = ichimoku(flat(120)); expect(last(i.tenkan)).toBe(100); expect(last(i.spanA)).toBe(100); expect(Number.isNaN(i.spanA[10])).toBe(true); });
  it("stochastic stays inside 0..100 and is high in an uptrend", () => { const s = stochastic(rising(60)); expect(s.k.filter(Number.isFinite).every((v) => v >= 0 && v <= 100)).toBe(true); expect(last(s.k)).toBeGreaterThan(70); });
  it("obv adds volume on up closes", () => { expect(last(obv(rising(10)))).toBe(90); expect(last(obv(falling(10)))).toBe(-90); });
  it("adx is bounded, strong in a trend, +DI leads on a rise", () => { const a = adx(rising(100)); expect(last(a.adx)).toBeGreaterThan(40); expect(last(a.adx)).toBeLessThanOrEqual(100); expect(last(a.pdi)).toBeGreaterThan(last(a.mdi)); });
  it("anchored vwap starts at the anchor", () => { const v = anchoredVwap(rising(10), 4); expect(Number.isNaN(v[3])).toBe(true); expect(Number.isFinite(v[4])).toBe(true); });
  it("pivots order r3>r2>r1>p>s1>s2>s3", () => { const p = pivots(rising(30), 0, 29)!; expect(p.r3).toBeGreaterThan(p.r2); expect(p.r2).toBeGreaterThan(p.r1); expect(p.r1).toBeGreaterThan(p.p); expect(p.p).toBeGreaterThan(p.s1); expect(p.s1).toBeGreaterThan(p.s2); expect(p.s2).toBeGreaterThan(p.s3); expect(pivots([], 0, 0)).toBeNull(); });
});
