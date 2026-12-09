import { describe, expect, it } from "vitest";
import { absorption, deltaSeries, divergences, imbalanceCells, sessionProfile, sessions } from "./orderflowDesk";
import { realFootprint } from "./chart/realfootprint";
import type { Candle, Trade } from "./types";

const bar = (i: number, o: number, h: number, l: number, c: number, v = 10): Candle => ({ time: 1_800_000_000 + i * 60, open: o, high: h, low: l, close: c, volume: v });
const print = (id: number, time: number, price: number, qty: number, isSell: boolean): Trade => ({ id, price, qty, time, isSell });

describe("imbalance cells", () => {
  it("flags a cell where one side dominates and leaves a balanced cell alone", () => {
    const k = bar(0, 100, 110, 100, 105);
    const ms = k.time * 1000;
    const trades = [
      print(1, ms + 1000, 109, 10, false), print(2, ms + 2000, 109, 10, false), print(3, ms + 3000, 109, 10, false),
      print(4, ms + 4000, 101, 10, true), print(5, ms + 5000, 101, 10, true), print(6, ms + 6000, 101, 10, true),
    ];
    const fp = realFootprint(trades, [k], 60, 8);
    const cells = imbalanceCells(fp, [k], 3);
    expect(cells.length).toBe(2);
    expect(cells.map((c) => c.side).sort()).toEqual(["ask", "bid"]);
  });
  it("returns nothing without a footprint", () => {
    expect(imbalanceCells(null, [])).toEqual([]);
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
