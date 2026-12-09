// Tests for the liquidity heatmap grid: price bands, signed size, walls.

import { describe, expect, it } from "vitest";
import { BookSnap, buildHeat, persistence, walls } from "./bookHistory";

const snap = (t: number, bids: [number, number][], asks: [number, number][]): BookSnap => ({ t, venue: "test", bids, asks });

describe("buildHeat", () => {
  it("returns null with nothing to draw", () => {
    expect(buildHeat([])).toBeNull();
    expect(buildHeat([snap(1, [], [])])).toBeNull();
  });

  it("bands the price range and keeps bid and ask size apart", () => {
    const snaps = [snap(1000, [[99, 2]], [[101, 3]]), snap(2000, [[99.5, 5]], [[100.5, 1]])];
    const h = buildHeat(snaps, 4)!;
    expect(h.low).toBeCloseTo(99, 9);
    expect(h.high).toBeCloseTo(101, 9);
    expect(h.rows.length).toBe(4);
    expect(h.cols.length).toBe(2);
    // every unit of size lands in exactly one band per side
    const sumBid = h.cols.flatMap((c) => c.bid).reduce((a, b) => a + b, 0);
    const sumAsk = h.cols.flatMap((c) => c.ask).reduce((a, b) => a + b, 0);
    expect(sumBid).toBeCloseTo(7, 9);
    expect(sumAsk).toBeCloseTo(4, 9);
    expect(h.max).toBeCloseTo(5, 9);
  });

  it("covers the whole book, not just the touch", () => {
    const snaps = [snap(1000, [[98, 1], [99.9, 1]], [[100.1, 1], [104, 1]])];
    const h = buildHeat(snaps, 4)!;
    expect(h.low).toBeCloseTo(98, 9);
    expect(h.high).toBeCloseTo(104, 9);
  });

  it("puts the best bid in the top bid band and the best ask above it", () => {
    const h = buildHeat([snap(1000, [[99, 1]], [[101, 1]])], 4)!;
    expect(h.cols[0].bid[0]).toBe(1); // 99 sits in the lowest band
    expect(h.cols[0].ask[3]).toBe(1); // 101 sits in the highest band
  });
});

describe("walls", () => {
  it("ranks bands by average resting size and names the side", () => {
    const snaps = [
      snap(1000, [[99, 1], [99.4, 40]], [[101, 2]]),
      snap(2000, [[99, 1], [99.4, 60]], [[101, 2]]),
    ];
    const h = buildHeat(snaps, 10)!;
    const w = walls(h, 1)[0];
    expect(w.avg).toBeCloseTo(50, 9);
    expect(w.side).toBe("bid");
  });

  it("measures how often a band stayed heavy", () => {
    const snaps = [snap(1000, [[99, 10]], [[101, 1]]), snap(2000, [[99, 1]], [[101, 1]]), snap(3000, [[99, 10]], [[101, 1]])];
    const h = buildHeat(snaps, 4)!;
    expect(persistence(h, 0)).toBeCloseTo(66.67, 1);
  });
});
