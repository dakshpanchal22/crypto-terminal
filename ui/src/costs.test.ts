// Tests for the cost model: the fee presets and the slippage that is read from a live spread.

import { describe, expect, it } from "vitest";
import { FEE_PRESETS, baseOf, feeBpsFor, slippageFromSpread } from "./costs";

describe("fee presets", () => {
  it("every preset has a venue, a source and positive maker and taker rates", () => {
    expect(FEE_PRESETS.length).toBeGreaterThan(0);
    for (const p of FEE_PRESETS) {
      expect(p.venue.length).toBeGreaterThan(0);
      expect(p.source.length).toBeGreaterThan(0);
      expect(p.makerPct).toBeGreaterThan(0);
      expect(p.takerPct).toBeGreaterThan(0);
      expect(p.takerPct).toBeGreaterThanOrEqual(p.makerPct);
    }
  });

  it("turns a percent preset into basis points", () => {
    // OKX regular user: 0.08% maker, 0.10% taker
    expect(feeBpsFor("okx", "maker")).toBeCloseTo(8, 6);
    expect(feeBpsFor("okx", "taker")).toBeCloseTo(10, 6);
    // Kraken Tier 1 is far more expensive than OKX, which is the whole point of the presets
    expect(feeBpsFor("kraken", "taker")!).toBeGreaterThan(feeBpsFor("okx", "taker")!);
  });

  it("returns null for a venue it has no preset for", () => {
    expect(feeBpsFor("coinbase", "taker")).toBeNull();
    expect(feeBpsFor("nope", "maker")).toBeNull();
  });
});

describe("slippageFromSpread", () => {
  it("uses half the tightest spread and names the venue it came from", () => {
    const m = slippageFromSpread([
      { venue: "OKX", spreadBps: 0.4 },
      { venue: "Gate", spreadBps: 1.2 },
    ]);
    expect(m.measured).toBe(true);
    expect(m.bps).toBeCloseTo(0.2, 6);
    expect(m.basis).toContain("OKX");
    expect(m.basis).toContain("0.2");
    expect(m.readings[0].venue).toBe("OKX"); // tightest first
  });

  it("ignores a zero spread instead of treating it as free trading", () => {
    const m = slippageFromSpread([
      { venue: "Bitget", spreadBps: 0 },
      { venue: "OKX", spreadBps: 0.4 },
      { venue: "Kraken", spreadBps: 2.5 },
    ]);
    expect(m.measured).toBe(true);
    expect(m.bps).toBeCloseTo(0.2, 6);
    expect(m.readings.map((r) => r.venue)).not.toContain("Bitget");
    expect(m.basis).toContain("OKX");
  });

  it("never returns zero slippage, even when every venue reports a zero spread", () => {
    const m = slippageFromSpread([
      { venue: "Bitget", spreadBps: 0 },
      { venue: "OKX", spreadBps: 0 },
    ], 5);
    expect(m.measured).toBe(false);
    expect(m.bps).toBe(5);
    expect(m.bps).toBeGreaterThan(0);
    expect(m.basis).toContain("not a free trade");
  });

  it("says when the spread is so tight it only describes the top of the book", () => {
    const tight = slippageFromSpread([{ venue: "OKX", spreadBps: 0.04 }]);
    expect(tight.bps).toBeCloseTo(0.02, 6);
    expect(tight.implausiblyTight).toBe(true);
    expect(tight.basis).toContain("top of the book only");
    const normal = slippageFromSpread([{ venue: "OKX", spreadBps: 2 }]);
    expect(normal.implausiblyTight).toBe(false);
    expect(normal.basis).not.toContain("top of the book only");
  });

  it("says it is an assumption, not a measurement, when no venue answered", () => {
    const m = slippageFromSpread([], 5, ["OKX (http 429)"]);
    expect(m.measured).toBe(false);
    expect(m.bps).toBe(5);
    expect(m.basis).toContain("stated 5 bps");
    expect(m.basis).toContain("not a measurement");
    expect(m.failed).toEqual(["OKX (http 429)"]);
  });

  it("ignores readings that are not usable numbers", () => {
    const m = slippageFromSpread([
      { venue: "Bad", spreadBps: NaN },
      { venue: "Negative", spreadBps: -3 },
      { venue: "Good", spreadBps: 2 },
    ]);
    expect(m.measured).toBe(true);
    expect(m.bps).toBeCloseTo(1, 6);
    expect(m.readings.map((r) => r.venue)).toEqual(["Good"]);
  });

  it("mentions the other venues so the reader can see the spread was not cherry-picked silently", () => {
    const m = slippageFromSpread([
      { venue: "OKX", spreadBps: 0.4 },
      { venue: "Bitget", spreadBps: 1.0 },
    ]);
    expect(m.basis).toContain("Bitget");
  });
});

describe("baseOf", () => {
  it("strips the quote currency so the venues are asked about the coin", () => {
    expect(baseOf("BTCUSDT")).toBe("BTC");
    expect(baseOf("ETHUSD")).toBe("ETH");
    expect(baseOf("SOLUSDC")).toBe("SOL");
    expect(baseOf("btcusdt")).toBe("BTC");
  });
});
