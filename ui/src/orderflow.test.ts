import { describe, expect, it } from "vitest";
import { bigPrintThreshold, cumulativeDepth, pressure, sharePct } from "./orderflow";
import type { Trade } from "./types";

const t = (qty: number, isSell: boolean): Trade => ({ id: Math.random(), price: 100, qty, time: 0, isSell });

describe("depth curve", () => {
  it("accumulates outward from the best price on each side", () => {
    const c = cumulativeDepth({ bids: [["99", "2"], ["98", "3"], ["97", "1"]], asks: [["101", "1"], ["102", "4"]] });
    expect(c.bids.map((b) => b.cum)).toEqual([2, 5, 6]);
    expect(c.asks.map((a) => a.cum)).toEqual([1, 5]);
    expect(c.maxCum).toBe(6);
    expect(c.mid).toBeCloseTo(100, 6);
  });
  it("drops junk levels and reports nothing for an empty book", () => {
    const c = cumulativeDepth({ bids: [["x", "1"], ["99", "0"], ["98", "2"]], asks: [] });
    expect(c.bids.map((b) => b.price)).toEqual([98]);
    expect(c.asks).toEqual([]); expect(c.mid).toBeNull();
    expect(cumulativeDepth(null).maxCum).toBe(0);
  });
  it("caps at the requested number of levels", () => {
    const bids: [string, string][] = Array.from({ length: 40 }, (_, i) => [String(100 - i), "1"]);
    expect(cumulativeDepth({ bids, asks: [] }, 10).bids).toHaveLength(10);
  });
});

describe("tape pressure", () => {
  it("splits volume by aggressor", () => {
    const p = pressure([t(1, false), t(2, false), t(1, true)]);
    expect(p.buy).toBe(3); expect(p.sell).toBe(1); expect(p.buyShare).toBeCloseTo(0.75, 6);
  });
  it("reports no share on an empty tape", () => {
    expect(pressure([]).buyShare).toBeNull();
    expect(sharePct(null)).toBe("-");
    expect(sharePct(0.5)).toBe("50%");
  });
});

describe("big prints", () => {
  it("needs a real tape before calling anything big", () => {
    expect(bigPrintThreshold([t(1, false), t(2, true)])).toBeNull();
  });
  it("uses the 90th percentile of what actually printed", () => {
    const trades = [1, 1, 1, 1, 1, 1, 1, 1, 1, 10].map((q) => t(q, false));
    expect(bigPrintThreshold(trades)).toBe(10);
    expect(bigPrintThreshold(trades, 0.5)).toBe(1);
  });
});
