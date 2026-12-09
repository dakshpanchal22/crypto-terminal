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

import { cci, cmf, hma, mfi, psar, roc, stochRsi, williamsR } from "./indicators2";
describe("round 8 indicators", () => {
  const rise = (n: number) => Array.from({ length: n }, (_, i) => ({ time: i * 60, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 10 }));
  const fall = (n: number) => Array.from({ length: n }, (_, i) => ({ time: i * 60, open: 200 - i, high: 201 - i, low: 198 - i, close: 199 - i, volume: 10 }));
  const L = (a: number[]) => a[a.length - 1];
  it("williams %R is near 0 in an uptrend and near -100 in a downtrend", () => { expect(L(williamsR(rise(40)))).toBeGreaterThan(-30); expect(L(williamsR(fall(40)))).toBeLessThan(-70); });
  it("mfi is 100 on pure rises and stays in 0..100", () => { expect(L(mfi(rise(40)))).toBe(100); expect(L(mfi(fall(40)))).toBe(0); });
  it("roc is positive on rises", () => { expect(L(roc(rise(40)))).toBeGreaterThan(0); expect(Number.isNaN(roc(rise(40))[3])).toBe(true); });
  it("cci is positive in a steady rise", () => { expect(L(cci(rise(60)))).toBeGreaterThan(0); });
  it("stoch rsi stays inside 0..100", () => { const s = stochRsi(rise(80).map((k, i) => ({ ...k, close: k.close + Math.sin(i) * 3 }))); expect(s.k.filter(Number.isFinite).every((v) => v >= 0 && v <= 100)).toBe(true); expect(s.k.some(Number.isFinite)).toBe(true); });
  it("cmf is within -1..1", () => { const v = L(cmf(rise(40))); expect(v).toBeLessThanOrEqual(1); expect(v).toBeGreaterThanOrEqual(-1); });
  it("hma tracks a linear series closely", () => { const c = rise(80); expect(Math.abs(L(hma(c)) - L(c.map((k) => k.close)))).toBeLessThan(2); });
  it("psar sits below price in an uptrend and above in a downtrend", () => { const r = rise(60); expect(L(psar(r).dir)).toBe(1); expect(L(psar(r).sar)).toBeLessThan(L(r.map((k) => k.low))); expect(L(psar(fall(60)).dir)).toBe(-1); });
});

import { htfEma } from "./indicators2";
describe("htfEma", () => {
  const mk = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ time: i * 60, open: f(i), high: f(i), low: f(i), close: f(i), volume: 1 }));
  it("is NaN until enough higher-timeframe buckets are complete", () => { const c = mk(600, () => 100); const v = htfEma(c, 3600, 3); expect(Number.isNaN(v[100])).toBe(true); expect(v[599]).toBeCloseTo(100); });
  it("uses only completed buckets (no look-ahead)", () => {
    const c = mk(600, (i) => (i < 590 ? 100 : 500)); const v = htfEma(c, 3600, 3);
    expect(v[599]).toBeCloseTo(100); // last bucket is still open, its spike must not leak in
  });
  it("returns NaNs for a bad bucket size", () => { expect(htfEma(mk(10, () => 1), 0, 3).every(Number.isNaN)).toBe(true); });
});

import { sessionLevels } from "./indicators2";
describe("session levels", () => {
  const D = 86400, base = 1_700_000_000 - (1_700_000_000 % D);
  const mk = (t: number, o: number, h: number, l: number, cl: number) => ({ time: t, open: o, high: h, low: l, close: cl });
  it("finds previous day high, low, close and today's open", () => {
    const c = [mk(base - D + 100, 10, 20, 5, 12), mk(base - D + 5000, 12, 25, 8, 15), mk(base + 100, 16, 18, 14, 17), mk(base + 4000, 17, 19, 16, 18)];
    const r = Object.fromEntries(sessionLevels(c).map((x) => [x.label, x.price]));
    expect(r.PDH).toBe(25); expect(r.PDL).toBe(5); expect(r.PDC).toBe(15); expect(r.DO).toBe(16);
  });
  it("omits levels when history does not cover them", () => {
    const r = sessionLevels([mk(base + 100, 1, 2, 0.5, 1.5)]);
    expect(r.map((x) => x.label)).toEqual(["DO"]);
  });
  it("is empty without candles", () => { expect(sessionLevels([])).toEqual([]); });
});

import { candlePatterns } from "./indicators2";
describe("candle patterns", () => {
  const k = (o: number, h: number, l: number, c: number) => ({ open: o, high: h, low: l, close: c });
  it("finds bullish and bearish engulfing", () => {
    expect(candlePatterns([k(10, 10.2, 9, 9.2), k(9, 11, 8.9, 10.8)]).map((p) => p.label)).toEqual(["Eng+"]);
    expect(candlePatterns([k(9, 10.2, 8.9, 10), k(10.2, 10.3, 8, 8.5)]).map((p) => p.label)).toEqual(["Eng-"]);
  });
  it("finds a doji", () => { expect(candlePatterns([k(10, 11, 9.5, 10.5), k(10, 11, 9, 10.05)]).map((p) => p.label)).toEqual(["Doji"]); });
  it("needs a prior fall for a hammer", () => {
    const fall = [k(20, 20, 18, 19), k(19, 19, 17, 18), k(18, 18, 16, 17), k(17, 17, 15, 16), k(15, 16, 12, 15.8)];
    expect(candlePatterns(fall).map((p) => p.label)).toContain("Hammer");
    const flat = [k(10, 10.5, 9.5, 10), k(10, 10.5, 9.5, 10), k(10, 10.5, 9.5, 10), k(10, 10.5, 9.5, 10), k(9.5, 10.1, 6, 10.05)];
    expect(candlePatterns(flat).map((p) => p.label)).not.toContain("Hammer");
  });
  it("is empty for a single candle", () => { expect(candlePatterns([k(1, 2, 0, 1.5)])).toEqual([]); });
});
