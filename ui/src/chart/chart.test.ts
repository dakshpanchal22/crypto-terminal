import { describe, expect, it } from "vitest";
import { atr, fmtTimeLabel, pinMarkX, indexToTime, makeScale, mergeCandles, niceStep, niceTicks, priceRange, renko, timeToIndex, volumeProfile } from "./math";
import { POINTS, extendTo, fibExtPrices, distToSegment, fibPrices, loadDrawings, measure, sanitizeDrawings, saveDrawings } from "./drawings";
import type { Candle } from "../types";

const k = (time: number, o: number, h: number, l: number, c: number, v = 10): Candle => ({ time, open: o, high: h, low: l, close: c, volume: v });

describe("merge", () => {
  it("sorts, dedupes and lets newer data win", () => {
    const m = mergeCandles([k(1, 1, 1, 1, 1), k(3, 3, 3, 3, 3)], [k(2, 2, 2, 2, 2), k(3, 3, 3, 3, 9)]);
    expect(m.map((c) => c.time)).toEqual([1, 2, 3]);
    expect(m[2].close).toBe(9);
  });
});

describe("ticks and scales", () => {
  it("nice steps", () => { expect(niceStep(0.7)).toBe(1); expect(niceStep(23)).toBe(25); expect(niceStep(430)).toBe(500); expect(niceStep(-1)).toBe(1); });
  it("ticks fall inside the range", () => { const t = niceTicks(97, 213, 5); expect(t.every((v) => v >= 97 && v <= 213)).toBe(true); expect(t.length).toBeGreaterThan(2); });
  it("linear scale round trips", () => { const s = makeScale(100, 200, 0, 400, false); expect(s.y(100)).toBe(400); expect(s.y(200)).toBe(0); expect(s.p(s.y(150))).toBeCloseTo(150); });
  it("log scale puts the geometric mean in the middle", () => { const s = makeScale(1, 100, 0, 100, true); expect(s.log).toBe(true); expect(s.y(10)).toBeCloseTo(50); });
  it("log falls back to linear when the range touches zero", () => { expect(makeScale(0, 10, 0, 100, true).log).toBe(false); });
  it("price range pads and handles flat data", () => {
    const r = priceRange([k(1, 10, 20, 5, 15)], 0, 0)!; expect(r.min).toBeLessThan(5); expect(r.max).toBeGreaterThan(20);
    const f = priceRange([k(1, 10, 10, 10, 10)], 0, 0)!; expect(f.max).toBeGreaterThan(f.min);
    expect(priceRange([], 0, 5)).toBeNull();
  });
});

describe("renko", () => {
  it("makes one brick per brick-size move and needs a full extra brick to reverse", () => {
    const c = [k(1, 100, 100, 100, 100), k(2, 100, 131, 100, 131), k(3, 131, 131, 118, 118), k(4, 118, 118, 100, 100)];
    const r = renko(c, 10);
    expect(r.slice(0, 3).every((b) => b.close > b.open)).toBe(true); // 100->110->120->130
    expect(r.length).toBeGreaterThanOrEqual(5);
    // 118 is only 12 under 130, the last brick opened at 120 so it needs <=110 to reverse: not yet
    expect(r.filter((b) => b.time === 3).length).toBe(0);
    expect(r.some((b) => b.time === 4 && b.close < b.open)).toBe(true);
  });
  it("is empty without data or a brick size", () => { expect(renko([], 10)).toEqual([]); expect(renko([k(1, 1, 1, 1, 1)], 0)).toEqual([]); });
  it("atr is positive for moving data", () => { expect(atr([k(1, 1, 2, 1, 2), k(2, 2, 4, 2, 3), k(3, 3, 5, 2, 4)])).toBeGreaterThan(0); });
});

describe("volume profile", () => {
  it("conserves the total volume", () => {
    const c = [k(1, 10, 20, 10, 20, 100), k(2, 20, 30, 15, 16, 50)];
    const p = volumeProfile(c, 0, 1, 10)!;
    expect(p.total.reduce((a, b) => a + b, 0)).toBeCloseTo(150);
    expect(p.up.reduce((a, b) => a + b, 0)).toBeCloseTo(100);
  });
  it("returns null on a flat range", () => { expect(volumeProfile([k(1, 5, 5, 5, 5)], 0, 0)).toBeNull(); });
});

describe("time mapping", () => {
  const t = [100, 200, 300];
  it("round trips inside and extrapolates outside", () => {
    expect(timeToIndex(t, 250, 100)).toBeCloseTo(1.5);
    expect(indexToTime(t, 1.5, 100)).toBeCloseTo(250);
    expect(timeToIndex(t, 500, 100)).toBeCloseTo(4);
    expect(indexToTime(t, -2, 100)).toBe(-100);
  });
  it("labels show the day when it changes", () => {
    const a = Date.UTC(2026, 0, 1, 12) / 1000;
    expect(fmtTimeLabel(a, 3600, a - 86400)).toMatch(/\d+ \w{3}/);
    expect(fmtTimeLabel(a, 3600, a - 3600)).toMatch(/^\d\d:\d\d$/);
  });
});

describe("drawings", () => {
  it("sanitizes junk and keeps good items", () => {
    const d = sanitizeDrawings([{ id: "a", kind: "trend", a: { t: 1, p: 2 }, b: { t: 3, p: 4 }, color: "#ffa21f" }, { kind: "evil", a: {}, b: {} }, null, { kind: "hline", a: { t: 1, p: 2 }, b: { t: 1, p: NaN } }]);
    expect(d.length).toBe(1);
    expect(sanitizeDrawings("x")).toEqual([]);
  });
  it("saves and loads per symbol", () => {
    const mem = new Map<string, string>();
    const st = { getItem: (key: string) => mem.get(key) ?? null, setItem: (key: string, v: string) => void mem.set(key, v) };
    const one = { id: "1", kind: "hline" as const, a: { t: 1, p: 50 }, b: { t: 1, p: 50 }, color: "#ffa21f" };
    saveDrawings("BTCUSDT", [one], st);
    expect(loadDrawings("BTCUSDT", st)).toEqual([one]);
    expect(loadDrawings("ETHUSDT", st)).toEqual([]);
  });
  it("fib levels and measure", () => {
    const f = fibPrices(100, 200);
    expect(f[0].price).toBe(100); expect(f[f.length - 1].price).toBe(200); expect(f.find((x) => x.level === 0.5)!.price).toBe(150);
    const m = measure({ t: 0, p: 100 }, { t: 600, p: 110 }, 300);
    expect(m.pct).toBeCloseTo(10); expect(m.bars).toBe(2);
  });
  it("segment distance", () => { expect(distToSegment(5, 3, 0, 0, 10, 0)).toBe(3); expect(distToSegment(-4, 3, 0, 0, 10, 0)).toBe(5); });
  it("new tools: point counts, extension prices, ray extension, sanitize keeps third point and text", () => {
    expect(POINTS.channel).toBe(3); expect(POINTS.hline).toBe(1); expect(POINTS.ray).toBe(2);
    const e = fibExtPrices(100, 200, 150);
    expect(e.find((x) => x.level === 1)!.price).toBe(250); expect(e.find((x) => x.level === 0)!.price).toBe(150);
    expect(extendTo(0, 0, 10, 10, 30)).toEqual([30, 30]); expect(extendTo(5, 0, 5, 9, 30)).toBeNull();
    const d = sanitizeDrawings([{ id: "x", kind: "channel", a: { t: 1, p: 1 }, b: { t: 2, p: 2 }, c: { t: 3, p: 3 }, text: "hi", color: "#ffa21f" }]);
    expect(d[0].c).toEqual({ t: 3, p: 3 }); expect(d[0].text).toBe("hi");
  });
});

import { positionStats as posStats, sanitizeDrawings as sanDraw } from "./drawings";
describe("position drawings", () => {
  it("long risk reward", () => { const s = posStats("long", 100, 110, 95); expect(s?.rr).toBeCloseTo(2); expect(s?.rewardPct).toBeCloseTo(10); expect(s?.riskPct).toBeCloseTo(5); });
  it("short risk reward", () => { expect(posStats("short", 100, 90, 105)?.rr).toBeCloseTo(2); });
  it("wrong sides give null instead of a fake ratio", () => { expect(posStats("long", 100, 90, 95)).toBeNull(); expect(posStats("short", 100, 110, 95)).toBeNull(); });
  it("new drawing kinds survive sanitising", () => {
    const pt = { t: 1, p: 2 };
    expect(sanDraw([{ id: "a", kind: "long", a: pt, b: pt, c: pt }, { id: "b", kind: "vline", a: pt, b: pt }, { id: "c", kind: "ellipse", a: pt, b: pt }, { id: "d", kind: "nope", a: pt, b: pt }]).map((d) => d.kind)).toEqual(["long", "vline", "ellipse"]);
  });
});

describe("drawing style", () => {
  it("keeps valid width and dash, drops junk", () => {
    const pt = { t: 1, p: 2 };
    const [a, b] = sanDraw([{ id: "a", kind: "trend", a: pt, b: pt, w: 3, dash: true, color: "#ffffff" }, { id: "b", kind: "trend", a: pt, b: pt, w: 99, dash: "yes", color: "red" }]);
    expect(a.w).toBe(3); expect(a.dash).toBe(true); expect(b.w).toBeUndefined(); expect(b.dash).toBeUndefined(); expect(b.color).toBe("#ffa21f");
  });
});

import { lineBreak } from "./math";
describe("line break", () => {
  const mk = (cl: number[]) => cl.map((c, i) => ({ time: i * 60, open: c, high: c, low: c, close: c, volume: 1 }));
  it("adds a line on each new high and filters small pullbacks", () => {
    const lb = lineBreak(mk([10, 11, 12, 13, 12.5, 14]), 3);
    expect(lb.map((l) => l.close)).toEqual([11, 12, 13, 14]);
  });
  it("reverses only when the close breaks the low of the last 3 lines", () => {
    const keep = lineBreak(mk([10, 11, 12, 13, 11.5]), 3); expect(keep.length).toBe(3);
    const rev = lineBreak(mk([10, 11, 12, 13, 9.5]), 3); expect(rev.length).toBe(4); expect(rev[3].close).toBe(9.5); expect(rev[3].open).toBe(12);
  });
  it("has no lines for flat or tiny input", () => { expect(lineBreak(mk([5]), 3)).toEqual([]); expect(lineBreak(mk([5, 5, 5, 5]), 3)).toEqual([]); });
});

import { pointFigure } from "./math";
describe("point and figure", () => {
  const mk = (cl: number[]) => cl.map((c, i) => ({ time: i * 60, open: c, high: c, low: c, close: c, volume: 1 }));
  it("builds an up column then reverses after 3 boxes", () => {
    const p = pointFigure(mk([10, 11, 12, 13, 12, 11, 10]), 1, 3);
    expect(p.length).toBe(2);
    expect(p[0].open).toBe(10); expect(p[0].close).toBe(14);
    expect(p[1].open).toBe(13); expect(p[1].close).toBe(10);
  });
  it("ignores pullbacks smaller than the reversal", () => {
    const p = pointFigure(mk([10, 12, 11, 12, 13]), 1, 3);
    expect(p.length).toBe(1); expect(p[0].close).toBe(14);
  });
  it("is empty for flat or tiny input or bad box", () => {
    expect(pointFigure(mk([5]), 1)).toEqual([]); expect(pointFigure(mk([5, 5, 5]), 1)).toEqual([]); expect(pointFigure(mk([5, 6]), 0)).toEqual([]);
  });
  it("keeps total volume", () => { const p = pointFigure(mk([10, 11, 12, 13, 12, 11, 10, 9]), 1, 3); expect(p.reduce((a, k) => a + k.volume, 0)).toBe(8); });
});

import { kagi, kagiThick } from "./math";
describe("kagi", () => {
  const mk = (cl: number[]) => cl.map((c, i) => ({ time: i * 60, open: c, high: c, low: c, close: c, volume: 1 }));
  it("extends a line and reverses only after the reversal amount", () => {
    const k = kagi(mk([10, 12, 14, 13, 11, 9]), 3);
    expect(k.length).toBe(2); expect(k[0].open).toBe(10); expect(k[0].close).toBe(14); expect(k[1].open).toBe(14); expect(k[1].close).toBe(9);
  });
  it("ignores small pullbacks", () => { expect(kagi(mk([10, 12, 11, 13, 12]), 3).length).toBe(1); });
  it("is empty for tiny input or bad reversal", () => { expect(kagi(mk([5]), 1)).toEqual([]); expect(kagi(mk([5, 6]), 0)).toEqual([]); expect(kagi(mk([5, 5, 5]), 1)).toEqual([]); });
  it("conserves volume", () => { expect(kagi(mk([10, 12, 14, 13, 11, 9]), 3).reduce((a, k) => a + k.volume, 0)).toBe(6); });
  it("flags thick after breaking the prior high and thin after breaking the prior low", () => {
    const k = kagi(mk([10, 14, 11, 16, 12, 8]), 3);
    expect(kagiThick(k)).toEqual([true, true, true, false].slice(0, k.length));
  });
});

import { profileStats } from "./math";
describe("profile stats", () => {
  it("puts the POC at the biggest bucket and the value area around it", () => {
    const st = profileStats({ lo: 0, hi: 10, total: [1, 1, 2, 10, 2, 1, 1, 1, 1, 0] });
    expect(st.poc).toBeCloseTo(3.5); expect(st.val).toBeLessThanOrEqual(st.poc); expect(st.vah).toBeGreaterThanOrEqual(st.poc);
  });
  it("covers at least 70% of the volume", () => {
    const tot = [3, 5, 9, 14, 20, 14, 9, 5, 3, 1], vp = { lo: 0, hi: 10, total: tot }, st = profileStats(vp);
    const inside = tot.filter((_, j) => j >= st.val && j < st.vah).reduce((a, b) => a + b, 0);
    expect(inside / tot.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(0.7);
  });
  it("works with volumeProfile output", () => {
    const c = Array.from({ length: 10 }, (_, i) => ({ time: i, open: 10 + i, high: 11 + i, low: 9 + i, close: 10.5 + i, volume: 1 }));
    const vp = volumeProfile(c, 0, 9, 8)!; const st = profileStats(vp); expect(st.poc).toBeGreaterThan(vp.lo); expect(st.poc).toBeLessThan(vp.hi);
  });
});

import { crossedLine, levelAt } from "./drawings";
import { spreadLabels } from "./math";
describe("drawing alerts", () => {
  const mk = (kind: "hline" | "trend" | "ray", a: { t: number; p: number }, b: { t: number; p: number }) => ({ id: "x", kind, a, b, color: "#fff" });
  it("hline fires when price crosses it, not before", () => {
    const h = mk("hline", { t: 0, p: 100 }, { t: 0, p: 100 });
    expect(crossedLine(h, { t: 1, p: 99 }, { t: 2, p: 101 })).toBe(true);
    expect(crossedLine(h, { t: 1, p: 101 }, { t: 2, p: 99 })).toBe(true);
    expect(crossedLine(h, { t: 1, p: 99 }, { t: 2, p: 99.5 })).toBe(false);
  });
  it("a trend line has a price only between its points, a ray goes on", () => {
    const tr = mk("trend", { t: 0, p: 0 }, { t: 10, p: 10 }), ry = mk("ray", { t: 0, p: 0 }, { t: 10, p: 10 });
    expect(levelAt(tr, 5)).toBe(5); expect(levelAt(tr, 11)).toBeNull(); expect(levelAt(ry, 20)).toBe(20); expect(levelAt(ry, -1)).toBeNull();
    expect(crossedLine(ry, { t: 4, p: 3 }, { t: 6, p: 7 })).toBe(true);
    expect(crossedLine(tr, { t: 9, p: 8 }, { t: 12, p: 30 })).toBe(false);
  });
});

import { footprintBins } from "./math";
describe("footprint bins", () => {
  const k = { time: 0, open: 100, high: 110, low: 100, close: 108, volume: 1000 };
  it("keeps the candle volume and leans the buy side up when it closes high", () => {
    const f = footprintBins(k, 8);
    const tot = f.buy.reduce((a, b) => a + b, 0) + f.sell.reduce((a, b) => a + b, 0);
    expect(tot).toBeCloseTo(1000, 6);
    expect(f.buy.reduce((a, b) => a + b, 0)).toBeGreaterThan(f.sell.reduce((a, b) => a + b, 0));
    expect(f.buy[7]).toBeGreaterThan(f.buy[0]);
    expect(f.sell[0]).toBeGreaterThan(f.sell[7]);
  });
  it("handles a flat candle and zero volume", () => {
    const flat = footprintBins({ ...k, high: 100, low: 100, volume: 50 }, 4);
    expect(flat.buy[3]).toBe(50);
    const zero = footprintBins({ ...k, volume: 0 }, 4);
    expect(zero.buy.every((v) => v === 0)).toBe(true);
  });
});

import { realFootprint, tapeCoverage } from "./realfootprint";
import type { Candle as C2, Trade as T2 } from "../types";
describe("real footprint from the tape", () => {
  const bar = (time: number, o: number, h: number, l: number, c: number, v: number): C2 => ({ time, open: o, high: h, low: l, close: c, volume: v });
  const T0 = 1700000000000; // candle times are ms here, so the unit detection sees milliseconds
  const bars = [bar(T0, 100, 102, 98, 101, 10), bar(T0 + 60000, 101, 103, 100, 102, 8)];
  const tr = (price: number, qty: number, time: number, isSell = false): T2 => ({ id: time, price, qty, time, isSell });

  it("puts each print in the right bar and price row", () => {
    const r = realFootprint([tr(98.1, 2, T0 + 1000), tr(101.9, 3, T0 + 2000, true), tr(102.9, 4, T0 + 61000)], bars, 60, 8);
    const first = r.cells.get(T0)!;
    expect(first.buy[0]).toBe(2);          // 98.1 sits in the lowest row of a 98-102 range
    expect(first.sell[7]).toBe(3);         // 101.9 sits in the top row, seller crossed
    expect(r.cells.get(T0 + 60000)!.buy[7]).toBe(4);
    expect(r.bars).toBe(2);
    expect(r.trades).toBe(3);
  });

  it("ignores prints outside the loaded bars", () => {
    const r = realFootprint([tr(99, 1, T0 - 5000), tr(99, 1, T0 + 500000)], bars, 60, 8);
    expect(r.bars).toBe(0);
    expect(r.trades).toBe(0);
    expect(tapeCoverage(r)).toBeNull();
  });

  it("reports how much of the bars' volume the tape explains, capped at the bar", () => {
    const r = realFootprint([tr(99, 4, T0 + 1000), tr(101, 20, T0 + 1000)], bars, 60, 8);
    expect(r.volume).toBe(24);
    expect(r.barVolume).toBe(10);          // only the first bar is covered
    expect(r.coveredVolume).toBe(10);      // capped, the tape printed more than the candle says
    expect(tapeCoverage(r)).toBe(1);
  });

  it("works when candle times are seconds and trades are milliseconds", () => {
    const secBars = [bar(1700000000, 100, 102, 98, 101, 10)];
    const r = realFootprint([tr(98.1, 2, 1700000000 * 1000 + 1000), tr(101.9, 3, 1700000000 * 1000 + 2000, true)], secBars, 60, 8);
    expect(r.bars).toBe(1);
    expect(r.cells.get(1700000000)!.buy[0]).toBe(2);
    expect(r.cells.get(1700000000)!.sell[7]).toBe(3);
  });

  it("handles a flat bar and no trades", () => {
    const flat = realFootprint([tr(100, 1, T0 + 1000)], [bar(T0, 100, 100, 100, 100, 5)], 60, 4);
    expect(flat.cells.get(T0)!.buy[3]).toBe(1);
    expect(realFootprint([], bars, 60, 8).bars).toBe(0);
    expect(realFootprint(null, bars, 60, 8).bars).toBe(0);
    expect(realFootprint([tr(99, 1, T0 + 1000)], bars, 0, 8).bars).toBe(0);
  });
});

import { tapeProfile, cumulativeDelta, bigPrints, realFootprint as rfp } from "./realfootprint";
import type { Candle as C3, Trade as T3 } from "../types";
describe("tape profile, delta and big prints", () => {
  const t = (price: number, qty: number, time: number, isSell = false): T3 => ({ id: time, price, qty, time, isSell });
  const many = (n: number, price: number, qty: number, from: number, isSell = false): T3[] =>
    Array.from({ length: n }, (_, i) => t(price, qty, from + i * 10, isSell));

  it("measures the profile from prints, with the buy side split out", () => {
    const trades = [...many(30, 100, 1, 1000), ...many(10, 105, 2, 1000, true)];
    const p = tapeProfile(trades, 0, 10_000, 10);
    expect(p).not.toBeNull();
    expect(p!.prints).toBe(40);
    expect(p!.volume).toBe(30 + 20);
    expect(p!.lo).toBe(100);
    expect(p!.hi).toBe(105);
    expect(p!.total[0]).toBe(30);          // 100 sits in the lowest of ten rows over 100..105
    expect(p!.up[0]).toBe(30);             // all buys
    expect(p!.up[9]).toBe(0);              // the 105 prints were sellers
    expect(p!.total[9]).toBe(20);
  });

  it("refuses to call a thin tape a profile", () => {
    expect(tapeProfile([t(100, 1, 1000)], 0, 10_000)).toBeNull();
    expect(tapeProfile(null, 0, 10_000)).toBeNull();
    expect(tapeProfile(many(30, 100, 1, 1000), 0, 500)).toBeNull(); // outside the window
  });

  it("accumulates delta over covered bars only", () => {
    const T0 = 1700000000000;
    const bars: C3[] = [
      { time: T0, open: 100, high: 102, low: 98, close: 101, volume: 10 },
      { time: T0 + 60000, open: 101, high: 103, low: 100, close: 102, volume: 8 },
    ];
    const fp = rfp([t(101, 5, T0 + 1000), t(100, 2, T0 + 2000, true), t(102, 4, T0 + 61000)], bars, 60, 8);
    const cd = cumulativeDelta(fp);
    expect(cd).toHaveLength(2);
    expect(cd[0].value).toBe(3);           // +5 bought, -2 sold
    expect(cd[1].value).toBe(7);           // +4 more bought
    expect(cd[0].time).toBe(T0);
  });

  it("picks only the largest prints", () => {
    const trades = [...many(60, 100, 1, 1000), t(101, 50, 5000), t(99, 40, 6000, true)];
    const big = bigPrints(trades, 0, 10_000, 10);
    expect(big).toHaveLength(1);           // the 99th percentile of 62 prints is the single largest
    expect(big[0].qty).toBe(50);
    expect(big[0].isSell).toBe(false);
    // when most prints are the same size the percentile cut is weak, so the cap and the size sort do the work
    const mixed = bigPrints([...many(300, 100, 1, 1000), t(99, 40, 6000, true)], 0, 20_000, 10);
    expect(mixed).toHaveLength(10);
    expect(mixed[0].qty).toBe(40);
    expect(mixed[0].isSell).toBe(true);
    expect(bigPrints(many(10, 100, 1, 1000), 0, 10_000)).toHaveLength(0); // too few prints to judge size
  });
});

import { chartEvents, fundingTimes, newsEvents, EVENT_CODE } from "./events";
import type { NewsItem } from "../news";
const news = (over: Partial<NewsItem>): NewsItem => ({ id: "x", source: "Binance Announcements", title: "t", link: "", published: 0, summary: "", author: "", image: null, assets: [], ...over });
describe("events pinned to bars", () => {
  it("puts funding on the 8-hour UTC clock only", () => {
    const from = Date.UTC(2026, 11, 9, 6, 0) / 1000, to = Date.UTC(2026, 11, 9, 18, 0) / 1000;
    const f = fundingTimes(from, to);
    expect(f.map((e) => new Date(e.time * 1000).getUTCHours())).toEqual([8, 16]);
    expect(f.every((e) => e.kind === "funding")).toBe(true);
    expect(fundingTimes(to, from)).toEqual([]);
  });

  it("keeps only headlines for this coin inside the window", () => {
    const from = 1000, to = 5000;
    const items = [
      news({ published: 2000_000, assets: ["BTC"], title: "BTC thing" }),
      news({ published: 3000_000, assets: ["ETH"], title: "ETH thing" }),
      news({ published: 9000_000, assets: ["BTC"], title: "too late" }),
    ];
    const out = newsEvents(items, "BTCUSDT", from, to);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe("BTC thing");
    expect(out[0].kind).toBe("announcement");
    expect(newsEvents(items, "BTCUSDT", from, to)[0].time).toBe(2000);
  });

  it("merges both kinds once per kind per time and codes them", () => {
    const from = Date.UTC(2026, 11, 9, 7, 0) / 1000, to = Date.UTC(2026, 11, 9, 9, 0) / 1000;
    const items = [news({ published: (from + 60) * 1000, assets: ["BTC"], title: "headline", source: "CoinDesk" })];
    const evs = chartEvents(items, "BTCUSDT", from, to);
    expect(evs.map((e) => e.kind)).toEqual(["news", "funding"]);
    expect(chartEvents(items, "BTCUSDT", from, to)).toHaveLength(2);
    expect(EVENT_CODE.funding).toBe("F");
    expect(EVENT_CODE.announcement).toBe("A");
  });
});

import { backtest, priorDayLevels } from "./vpstrategy";
import type { Candle as C4 } from "../types";
describe("replay safety: the setup engine never sees the future", () => {
  // A day and a half of 5m bars with a wandering price, so setups actually fire.
  const bars: C4[] = Array.from({ length: 288 * 2 }, (_, i) => {
    const t = 1_700_000_000 + i * 300;
    const mid = 100 + 6 * Math.sin(i / 26) + 3 * Math.sin(i / 7);
    const o = mid, c = mid + 0.4 * Math.sin(i / 3), h = Math.max(o, c) + 0.5, l = Math.min(o, c) - 0.5;
    return { time: t, open: o, high: h, low: l, close: c, volume: 10 + (i % 7) };
  });

  it("a trade found on a prefix is the same trade found on the full history", () => {
    const cut = 300;
    const prefix = backtest(bars.slice(0, cut)).trades;
    const full = backtest(bars).trades;
    expect(prefix.length).toBeGreaterThan(0);
    for (const t of prefix) {
      expect(t.i).toBeLessThan(cut);                 // nothing from beyond the cursor
      const same = full.find((f) => f.i === t.i && f.kind === t.kind && f.entry === t.entry);
      expect(same).toBeDefined();                    // the full run agrees on the same bar and price
    }
  });

  it("levels never cover a day the cursor has not reached", () => {
    const cut = 300;
    const lastDay = Math.floor(bars[cut - 1].time / 86400);
    for (const day of priorDayLevels(bars.slice(0, cut)).keys()) expect(day).toBeLessThanOrEqual(lastDay);
  });
});

describe("label de-collision at the right edge", () => {
  it("keeps a tight stack in order and apart", () => {
    const ys = spreadLabels([100, 104, 108], 12, 0, 500);
    expect(ys[0]).toBe(100);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(12);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(12);
  });
  it("does not move labels that are already apart", () => {
    expect(spreadLabels([100, 200, 300], 12, 0, 500)).toEqual([100, 200, 300]);
  });
  it("stays inside the pane when the stack would run past the bottom", () => {
    const ys = spreadLabels([480, 484, 488], 12, 10, 500);
    expect(Math.max(...ys)).toBeLessThanOrEqual(500);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(12);
  });
  it("keeps the mapping back to the input order", () => {
    const ys = spreadLabels([300, 100, 104], 12, 0, 500);
    expect(ys[1]).toBe(100);            // lowest stays lowest
    expect(ys[0]).toBeGreaterThan(ys[2]); // highest stays highest
  });
  it("handles one label and none", () => {
    expect(spreadLabels([42], 12, 0, 100)).toEqual([42]);
    expect(spreadLabels([], 12, 0, 100)).toEqual([]);
  });
});

describe("pinMarkX", () => {
  it("keeps a mark that is inside the plot exactly where it belongs", () => {
    expect(pinMarkX(120.4, 800)).toEqual({ x: 120.4, lead: "" });
  });
  it("pins a fill made after the last candle on screen to the right edge and points that way", () => {
    // The chart is live and the view can be scrolled to older bars, so a fill made today sits past the right edge.
    // Dropping it would hide a fill the book really made; pinning it keeps it visible and says it is further right.
    const r = pinMarkX(1400, 800);
    expect(r.x).toBe(798);
    expect(r.lead).toBe("\u25b6 ");
  });
  it("pins a fill older than the candles on screen to the left edge and points that way", () => {
    const r = pinMarkX(-30, 800);
    expect(r.x).toBe(2);
    expect(r.lead).toBe("\u25c0 ");
  });
  it("never puts a mark outside a plot narrower than the mark itself", () => {
    const r = pinMarkX(50, 3);
    expect(r.x).toBeGreaterThanOrEqual(2);
    expect(r.x).toBeLessThanOrEqual(3);
  });
});
    expect(r.some((b) => b.time === 4 && b.close < b.open)).toBe(true);
  });
  it("is empty without data or a brick size", () => { expect(renko([], 10)).toEqual([]); expect(renko([k(1, 1, 1, 1, 1)], 0)).toEqual([]); });
  it("atr is positive for moving data", () => { expect(atr([k(1, 1, 2, 1, 2), k(2, 2, 4, 2, 3), k(3, 3, 5, 2, 4)])).toBeGreaterThan(0); });
});

describe("volume profile", () => {
  it("conserves the total volume", () => {
    const c = [k(1, 10, 20, 10, 20, 100), k(2, 20, 30, 15, 16, 50)];
    const p = volumeProfile(c, 0, 1, 10)!;
    expect(p.total.reduce((a, b) => a + b, 0)).toBeCloseTo(150);
    expect(p.up.reduce((a, b) => a + b, 0)).toBeCloseTo(100);
  });
  it("returns null on a flat range", () => { expect(volumeProfile([k(1, 5, 5, 5, 5)], 0, 0)).toBeNull(); });
});

describe("time mapping", () => {
  const t = [100, 200, 300];
  it("round trips inside and extrapolates outside", () => {
    expect(timeToIndex(t, 250, 100)).toBeCloseTo(1.5);
    expect(indexToTime(t, 1.5, 100)).toBeCloseTo(250);
    expect(timeToIndex(t, 500, 100)).toBeCloseTo(4);
    expect(indexToTime(t, -2, 100)).toBe(-100);
  });
  it("labels show the day when it changes", () => {
    const a = Date.UTC(2026, 0, 1, 12) / 1000;
    expect(fmtTimeLabel(a, 3600, a - 86400)).toMatch(/\d+ \w{3}/);
    expect(fmtTimeLabel(a, 3600, a - 3600)).toMatch(/^\d\d:\d\d$/);
  });
});

describe("drawings", () => {
  it("sanitizes junk and keeps good items", () => {
    const d = sanitizeDrawings([{ id: "a", kind: "trend", a: { t: 1, p: 2 }, b: { t: 3, p: 4 }, color: "#ffa21f" }, { kind: "evil", a: {}, b: {} }, null, { kind: "hline", a: { t: 1, p: 2 }, b: { t: 1, p: NaN } }]);
    expect(d.length).toBe(1);
    expect(sanitizeDrawings("x")).toEqual([]);
  });
  it("saves and loads per symbol", () => {
    const mem = new Map<string, string>();
    const st = { getItem: (key: string) => mem.get(key) ?? null, setItem: (key: string, v: string) => void mem.set(key, v) };
    const one = { id: "1", kind: "hline" as const, a: { t: 1, p: 50 }, b: { t: 1, p: 50 }, color: "#ffa21f" };
    saveDrawings("BTCUSDT", [one], st);
    expect(loadDrawings("BTCUSDT", st)).toEqual([one]);
    expect(loadDrawings("ETHUSDT", st)).toEqual([]);
  });
  it("fib levels and measure", () => {
    const f = fibPrices(100, 200);
    expect(f[0].price).toBe(100); expect(f[f.length - 1].price).toBe(200); expect(f.find((x) => x.level === 0.5)!.price).toBe(150);
    const m = measure({ t: 0, p: 100 }, { t: 600, p: 110 }, 300);
    expect(m.pct).toBeCloseTo(10); expect(m.bars).toBe(2);
  });
  it("segment distance", () => { expect(distToSegment(5, 3, 0, 0, 10, 0)).toBe(3); expect(distToSegment(-4, 3, 0, 0, 10, 0)).toBe(5); });
  it("new tools: point counts, extension prices, ray extension, sanitize keeps third point and text", () => {
    expect(POINTS.channel).toBe(3); expect(POINTS.hline).toBe(1); expect(POINTS.ray).toBe(2);
    const e = fibExtPrices(100, 200, 150);
    expect(e.find((x) => x.level === 1)!.price).toBe(250); expect(e.find((x) => x.level === 0)!.price).toBe(150);
    expect(extendTo(0, 0, 10, 10, 30)).toEqual([30, 30]); expect(extendTo(5, 0, 5, 9, 30)).toBeNull();
    const d = sanitizeDrawings([{ id: "x", kind: "channel", a: { t: 1, p: 1 }, b: { t: 2, p: 2 }, c: { t: 3, p: 3 }, text: "hi", color: "#ffa21f" }]);
    expect(d[0].c).toEqual({ t: 3, p: 3 }); expect(d[0].text).toBe("hi");
  });
});

import { positionStats as posStats, sanitizeDrawings as sanDraw } from "./drawings";
describe("position drawings", () => {
  it("long risk reward", () => { const s = posStats("long", 100, 110, 95); expect(s?.rr).toBeCloseTo(2); expect(s?.rewardPct).toBeCloseTo(10); expect(s?.riskPct).toBeCloseTo(5); });
  it("short risk reward", () => { expect(posStats("short", 100, 90, 105)?.rr).toBeCloseTo(2); });
  it("wrong sides give null instead of a fake ratio", () => { expect(posStats("long", 100, 90, 95)).toBeNull(); expect(posStats("short", 100, 110, 95)).toBeNull(); });
  it("new drawing kinds survive sanitising", () => {
    const pt = { t: 1, p: 2 };
    expect(sanDraw([{ id: "a", kind: "long", a: pt, b: pt, c: pt }, { id: "b", kind: "vline", a: pt, b: pt }, { id: "c", kind: "ellipse", a: pt, b: pt }, { id: "d", kind: "nope", a: pt, b: pt }]).map((d) => d.kind)).toEqual(["long", "vline", "ellipse"]);
  });
});

describe("drawing style", () => {
  it("keeps valid width and dash, drops junk", () => {
    const pt = { t: 1, p: 2 };
    const [a, b] = sanDraw([{ id: "a", kind: "trend", a: pt, b: pt, w: 3, dash: true, color: "#ffffff" }, { id: "b", kind: "trend", a: pt, b: pt, w: 99, dash: "yes", color: "red" }]);
    expect(a.w).toBe(3); expect(a.dash).toBe(true); expect(b.w).toBeUndefined(); expect(b.dash).toBeUndefined(); expect(b.color).toBe("#ffa21f");
  });
});

import { lineBreak } from "./math";
describe("line break", () => {
  const mk = (cl: number[]) => cl.map((c, i) => ({ time: i * 60, open: c, high: c, low: c, close: c, volume: 1 }));
  it("adds a line on each new high and filters small pullbacks", () => {
    const lb = lineBreak(mk([10, 11, 12, 13, 12.5, 14]), 3);
    expect(lb.map((l) => l.close)).toEqual([11, 12, 13, 14]);
  });
  it("reverses only when the close breaks the low of the last 3 lines", () => {
    const keep = lineBreak(mk([10, 11, 12, 13, 11.5]), 3); expect(keep.length).toBe(3);
    const rev = lineBreak(mk([10, 11, 12, 13, 9.5]), 3); expect(rev.length).toBe(4); expect(rev[3].close).toBe(9.5); expect(rev[3].open).toBe(12);
  });
  it("has no lines for flat or tiny input", () => { expect(lineBreak(mk([5]), 3)).toEqual([]); expect(lineBreak(mk([5, 5, 5, 5]), 3)).toEqual([]); });
});

import { pointFigure } from "./math";
describe("point and figure", () => {
  const mk = (cl: number[]) => cl.map((c, i) => ({ time: i * 60, open: c, high: c, low: c, close: c, volume: 1 }));
  it("builds an up column then reverses after 3 boxes", () => {
    const p = pointFigure(mk([10, 11, 12, 13, 12, 11, 10]), 1, 3);
    expect(p.length).toBe(2);
    expect(p[0].open).toBe(10); expect(p[0].close).toBe(14);
    expect(p[1].open).toBe(13); expect(p[1].close).toBe(10);
  });
  it("ignores pullbacks smaller than the reversal", () => {
    const p = pointFigure(mk([10, 12, 11, 12, 13]), 1, 3);
    expect(p.length).toBe(1); expect(p[0].close).toBe(14);
  });
  it("is empty for flat or tiny input or bad box", () => {
    expect(pointFigure(mk([5]), 1)).toEqual([]); expect(pointFigure(mk([5, 5, 5]), 1)).toEqual([]); expect(pointFigure(mk([5, 6]), 0)).toEqual([]);
  });
  it("keeps total volume", () => { const p = pointFigure(mk([10, 11, 12, 13, 12, 11, 10, 9]), 1, 3); expect(p.reduce((a, k) => a + k.volume, 0)).toBe(8); });
});

import { kagi, kagiThick } from "./math";
describe("kagi", () => {
  const mk = (cl: number[]) => cl.map((c, i) => ({ time: i * 60, open: c, high: c, low: c, close: c, volume: 1 }));
  it("extends a line and reverses only after the reversal amount", () => {
    const k = kagi(mk([10, 12, 14, 13, 11, 9]), 3);
    expect(k.length).toBe(2); expect(k[0].open).toBe(10); expect(k[0].close).toBe(14); expect(k[1].open).toBe(14); expect(k[1].close).toBe(9);
  });
  it("ignores small pullbacks", () => { expect(kagi(mk([10, 12, 11, 13, 12]), 3).length).toBe(1); });
  it("is empty for tiny input or bad reversal", () => { expect(kagi(mk([5]), 1)).toEqual([]); expect(kagi(mk([5, 6]), 0)).toEqual([]); expect(kagi(mk([5, 5, 5]), 1)).toEqual([]); });
  it("conserves volume", () => { expect(kagi(mk([10, 12, 14, 13, 11, 9]), 3).reduce((a, k) => a + k.volume, 0)).toBe(6); });
  it("flags thick after breaking the prior high and thin after breaking the prior low", () => {
    const k = kagi(mk([10, 14, 11, 16, 12, 8]), 3);
    expect(kagiThick(k)).toEqual([true, true, true, false].slice(0, k.length));
  });
});

import { profileStats } from "./math";
describe("profile stats", () => {
  it("puts the POC at the biggest bucket and the value area around it", () => {
    const st = profileStats({ lo: 0, hi: 10, total: [1, 1, 2, 10, 2, 1, 1, 1, 1, 0] });
    expect(st.poc).toBeCloseTo(3.5); expect(st.val).toBeLessThanOrEqual(st.poc); expect(st.vah).toBeGreaterThanOrEqual(st.poc);
  });
  it("covers at least 70% of the volume", () => {
    const tot = [3, 5, 9, 14, 20, 14, 9, 5, 3, 1], vp = { lo: 0, hi: 10, total: tot }, st = profileStats(vp);
    const inside = tot.filter((_, j) => j >= st.val && j < st.vah).reduce((a, b) => a + b, 0);
    expect(inside / tot.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(0.7);
  });
  it("works with volumeProfile output", () => {
    const c = Array.from({ length: 10 }, (_, i) => ({ time: i, open: 10 + i, high: 11 + i, low: 9 + i, close: 10.5 + i, volume: 1 }));
    const vp = volumeProfile(c, 0, 9, 8)!; const st = profileStats(vp); expect(st.poc).toBeGreaterThan(vp.lo); expect(st.poc).toBeLessThan(vp.hi);
  });
});

import { crossedLine, levelAt } from "./drawings";
import { spreadLabels } from "./math";
describe("drawing alerts", () => {
  const mk = (kind: "hline" | "trend" | "ray", a: { t: number; p: number }, b: { t: number; p: number }) => ({ id: "x", kind, a, b, color: "#fff" });
  it("hline fires when price crosses it, not before", () => {
    const h = mk("hline", { t: 0, p: 100 }, { t: 0, p: 100 });
    expect(crossedLine(h, { t: 1, p: 99 }, { t: 2, p: 101 })).toBe(true);
    expect(crossedLine(h, { t: 1, p: 101 }, { t: 2, p: 99 })).toBe(true);
    expect(crossedLine(h, { t: 1, p: 99 }, { t: 2, p: 99.5 })).toBe(false);
  });
  it("a trend line has a price only between its points, a ray goes on", () => {
    const tr = mk("trend", { t: 0, p: 0 }, { t: 10, p: 10 }), ry = mk("ray", { t: 0, p: 0 }, { t: 10, p: 10 });
    expect(levelAt(tr, 5)).toBe(5); expect(levelAt(tr, 11)).toBeNull(); expect(levelAt(ry, 20)).toBe(20); expect(levelAt(ry, -1)).toBeNull();
    expect(crossedLine(ry, { t: 4, p: 3 }, { t: 6, p: 7 })).toBe(true);
    expect(crossedLine(tr, { t: 9, p: 8 }, { t: 12, p: 30 })).toBe(false);
  });
});

import { footprintBins } from "./math";
describe("footprint bins", () => {
  const k = { time: 0, open: 100, high: 110, low: 100, close: 108, volume: 1000 };
  it("keeps the candle volume and leans the buy side up when it closes high", () => {
    const f = footprintBins(k, 8);
    const tot = f.buy.reduce((a, b) => a + b, 0) + f.sell.reduce((a, b) => a + b, 0);
    expect(tot).toBeCloseTo(1000, 6);
    expect(f.buy.reduce((a, b) => a + b, 0)).toBeGreaterThan(f.sell.reduce((a, b) => a + b, 0));
    expect(f.buy[7]).toBeGreaterThan(f.buy[0]);
    expect(f.sell[0]).toBeGreaterThan(f.sell[7]);
  });
  it("handles a flat candle and zero volume", () => {
    const flat = footprintBins({ ...k, high: 100, low: 100, volume: 50 }, 4);
    expect(flat.buy[3]).toBe(50);
    const zero = footprintBins({ ...k, volume: 0 }, 4);
    expect(zero.buy.every((v) => v === 0)).toBe(true);
  });
});

import { realFootprint, tapeCoverage } from "./realfootprint";
import type { Candle as C2, Trade as T2 } from "../types";
describe("real footprint from the tape", () => {
  const bar = (time: number, o: number, h: number, l: number, c: number, v: number): C2 => ({ time, open: o, high: h, low: l, close: c, volume: v });
  const T0 = 1700000000000; // candle times are ms here, so the unit detection sees milliseconds
  const bars = [bar(T0, 100, 102, 98, 101, 10), bar(T0 + 60000, 101, 103, 100, 102, 8)];
  const tr = (price: number, qty: number, time: number, isSell = false): T2 => ({ id: time, price, qty, time, isSell });

  it("puts each print in the right bar and price row", () => {
    const r = realFootprint([tr(98.1, 2, T0 + 1000), tr(101.9, 3, T0 + 2000, true), tr(102.9, 4, T0 + 61000)], bars, 60, 8);
    const first = r.cells.get(T0)!;
    expect(first.buy[0]).toBe(2);          // 98.1 sits in the lowest row of a 98-102 range
    expect(first.sell[7]).toBe(3);         // 101.9 sits in the top row, seller crossed
    expect(r.cells.get(T0 + 60000)!.buy[7]).toBe(4);
    expect(r.bars).toBe(2);
    expect(r.trades).toBe(3);
  });

  it("ignores prints outside the loaded bars", () => {
    const r = realFootprint([tr(99, 1, T0 - 5000), tr(99, 1, T0 + 500000)], bars, 60, 8);
    expect(r.bars).toBe(0);
    expect(r.trades).toBe(0);
    expect(tapeCoverage(r)).toBeNull();
  });

  it("reports how much of the bars' volume the tape explains, capped at the bar", () => {
    const r = realFootprint([tr(99, 4, T0 + 1000), tr(101, 20, T0 + 1000)], bars, 60, 8);
    expect(r.volume).toBe(24);
    expect(r.barVolume).toBe(10);          // only the first bar is covered
    expect(r.coveredVolume).toBe(10);      // capped, the tape printed more than the candle says
    expect(tapeCoverage(r)).toBe(1);
  });

  it("works when candle times are seconds and trades are milliseconds", () => {
    const secBars = [bar(1700000000, 100, 102, 98, 101, 10)];
    const r = realFootprint([tr(98.1, 2, 1700000000 * 1000 + 1000), tr(101.9, 3, 1700000000 * 1000 + 2000, true)], secBars, 60, 8);
    expect(r.bars).toBe(1);
    expect(r.cells.get(1700000000)!.buy[0]).toBe(2);
    expect(r.cells.get(1700000000)!.sell[7]).toBe(3);
  });

  it("handles a flat bar and no trades", () => {
    const flat = realFootprint([tr(100, 1, T0 + 1000)], [bar(T0, 100, 100, 100, 100, 5)], 60, 4);
    expect(flat.cells.get(T0)!.buy[3]).toBe(1);
    expect(realFootprint([], bars, 60, 8).bars).toBe(0);
    expect(realFootprint(null, bars, 60, 8).bars).toBe(0);
    expect(realFootprint([tr(99, 1, T0 + 1000)], bars, 0, 8).bars).toBe(0);
  });
});

import { tapeProfile, cumulativeDelta, bigPrints, realFootprint as rfp } from "./realfootprint";
import type { Candle as C3, Trade as T3 } from "../types";
describe("tape profile, delta and big prints", () => {
  const t = (price: number, qty: number, time: number, isSell = false): T3 => ({ id: time, price, qty, time, isSell });
  const many = (n: number, price: number, qty: number, from: number, isSell = false): T3[] =>
    Array.from({ length: n }, (_, i) => t(price, qty, from + i * 10, isSell));

  it("measures the profile from prints, with the buy side split out", () => {
    const trades = [...many(30, 100, 1, 1000), ...many(10, 105, 2, 1000, true)];
    const p = tapeProfile(trades, 0, 10_000, 10);
    expect(p).not.toBeNull();
    expect(p!.prints).toBe(40);
    expect(p!.volume).toBe(30 + 20);
    expect(p!.lo).toBe(100);
    expect(p!.hi).toBe(105);
    expect(p!.total[0]).toBe(30);          // 100 sits in the lowest of ten rows over 100..105
    expect(p!.up[0]).toBe(30);             // all buys
    expect(p!.up[9]).toBe(0);              // the 105 prints were sellers
    expect(p!.total[9]).toBe(20);
  });

  it("refuses to call a thin tape a profile", () => {
    expect(tapeProfile([t(100, 1, 1000)], 0, 10_000)).toBeNull();
    expect(tapeProfile(null, 0, 10_000)).toBeNull();
    expect(tapeProfile(many(30, 100, 1, 1000), 0, 500)).toBeNull(); // outside the window
  });

  it("accumulates delta over covered bars only", () => {
    const T0 = 1700000000000;
    const bars: C3[] = [
      { time: T0, open: 100, high: 102, low: 98, close: 101, volume: 10 },
      { time: T0 + 60000, open: 101, high: 103, low: 100, close: 102, volume: 8 },
    ];
    const fp = rfp([t(101, 5, T0 + 1000), t(100, 2, T0 + 2000, true), t(102, 4, T0 + 61000)], bars, 60, 8);
    const cd = cumulativeDelta(fp);
    expect(cd).toHaveLength(2);
    expect(cd[0].value).toBe(3);           // +5 bought, -2 sold
    expect(cd[1].value).toBe(7);           // +4 more bought
    expect(cd[0].time).toBe(T0);
  });

  it("picks only the largest prints", () => {
    const trades = [...many(60, 100, 1, 1000), t(101, 50, 5000), t(99, 40, 6000, true)];
    const big = bigPrints(trades, 0, 10_000, 10);
    expect(big).toHaveLength(1);           // the 99th percentile of 62 prints is the single largest
    expect(big[0].qty).toBe(50);
    expect(big[0].isSell).toBe(false);
    // when most prints are the same size the percentile cut is weak, so the cap and the size sort do the work
    const mixed = bigPrints([...many(300, 100, 1, 1000), t(99, 40, 6000, true)], 0, 20_000, 10);
    expect(mixed).toHaveLength(10);
    expect(mixed[0].qty).toBe(40);
    expect(mixed[0].isSell).toBe(true);
    expect(bigPrints(many(10, 100, 1, 1000), 0, 10_000)).toHaveLength(0); // too few prints to judge size
  });
});

import { chartEvents, fundingTimes, newsEvents, EVENT_CODE } from "./events";
import type { NewsItem } from "../news";
const news = (over: Partial<NewsItem>): NewsItem => ({ id: "x", source: "Binance Announcements", title: "t", link: "", published: 0, summary: "", author: "", image: null, assets: [], ...over });
describe("events pinned to bars", () => {
  it("puts funding on the 8-hour UTC clock only", () => {
    const from = Date.UTC(2026, 11, 9, 6, 0) / 1000, to = Date.UTC(2026, 11, 9, 18, 0) / 1000;
    const f = fundingTimes(from, to);
    expect(f.map((e) => new Date(e.time * 1000).getUTCHours())).toEqual([8, 16]);
    expect(f.every((e) => e.kind === "funding")).toBe(true);
    expect(fundingTimes(to, from)).toEqual([]);
  });

  it("keeps only headlines for this coin inside the window", () => {
    const from = 1000, to = 5000;
    const items = [
      news({ published: 2000_000, assets: ["BTC"], title: "BTC thing" }),
      news({ published: 3000_000, assets: ["ETH"], title: "ETH thing" }),
      news({ published: 9000_000, assets: ["BTC"], title: "too late" }),
    ];
    const out = newsEvents(items, "BTCUSDT", from, to);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe("BTC thing");
    expect(out[0].kind).toBe("announcement");
    expect(newsEvents(items, "BTCUSDT", from, to)[0].time).toBe(2000);
  });

  it("merges both kinds once per kind per time and codes them", () => {
    const from = Date.UTC(2026, 11, 9, 7, 0) / 1000, to = Date.UTC(2026, 11, 9, 9, 0) / 1000;
    const items = [news({ published: (from + 60) * 1000, assets: ["BTC"], title: "headline", source: "CoinDesk" })];
    const evs = chartEvents(items, "BTCUSDT", from, to);
    expect(evs.map((e) => e.kind)).toEqual(["news", "funding"]);
    expect(chartEvents(items, "BTCUSDT", from, to)).toHaveLength(2);
    expect(EVENT_CODE.funding).toBe("F");
    expect(EVENT_CODE.announcement).toBe("A");
  });
});

import { backtest, priorDayLevels } from "./vpstrategy";
import type { Candle as C4 } from "../types";
describe("replay safety: the setup engine never sees the future", () => {
  // A day and a half of 5m bars with a wandering price, so setups actually fire.
  const bars: C4[] = Array.from({ length: 288 * 2 }, (_, i) => {
    const t = 1_700_000_000 + i * 300;
    const mid = 100 + 6 * Math.sin(i / 26) + 3 * Math.sin(i / 7);
    const o = mid, c = mid + 0.4 * Math.sin(i / 3), h = Math.max(o, c) + 0.5, l = Math.min(o, c) - 0.5;
    return { time: t, open: o, high: h, low: l, close: c, volume: 10 + (i % 7) };
  });

  it("a trade found on a prefix is the same trade found on the full history", () => {
    const cut = 300;
    const prefix = backtest(bars.slice(0, cut)).trades;
    const full = backtest(bars).trades;
    expect(prefix.length).toBeGreaterThan(0);
    for (const t of prefix) {
      expect(t.i).toBeLessThan(cut);                 // nothing from beyond the cursor
      const same = full.find((f) => f.i === t.i && f.kind === t.kind && f.entry === t.entry);
      expect(same).toBeDefined();                    // the full run agrees on the same bar and price
    }
  });

  it("levels never cover a day the cursor has not reached", () => {
    const cut = 300;
    const lastDay = Math.floor(bars[cut - 1].time / 86400);
    for (const day of priorDayLevels(bars.slice(0, cut)).keys()) expect(day).toBeLessThanOrEqual(lastDay);
  });
});

describe("label de-collision at the right edge", () => {
  it("keeps a tight stack in order and apart", () => {
    const ys = spreadLabels([100, 104, 108], 12, 0, 500);
    expect(ys[0]).toBe(100);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(12);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(12);
  });
  it("does not move labels that are already apart", () => {
    expect(spreadLabels([100, 200, 300], 12, 0, 500)).toEqual([100, 200, 300]);
  });
  it("stays inside the pane when the stack would run past the bottom", () => {
    const ys = spreadLabels([480, 484, 488], 12, 10, 500);
    expect(Math.max(...ys)).toBeLessThanOrEqual(500);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(12);
  });
  it("keeps the mapping back to the input order", () => {
    const ys = spreadLabels([300, 100, 104], 12, 0, 500);
    expect(ys[1]).toBe(100);            // lowest stays lowest
    expect(ys[0]).toBeGreaterThan(ys[2]); // highest stays highest
  });
  it("handles one label and none", () => {
    expect(spreadLabels([42], 12, 0, 100)).toEqual([42]);
    expect(spreadLabels([], 12, 0, 100)).toEqual([]);
  });
});
