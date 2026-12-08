import { describe, expect, it } from "vitest";
import { exposure, positionSize, SizeResult } from "./risk";

const ok = (r: any): SizeResult => {
  expect("error" in r).toBe(false);
  return r;
};

describe("positionSize", () => {
  it("long: loses exactly riskPct including fees when stopped", () => {
    const r = ok(positionSize({ equity: 10000, riskPct: 1, entry: 100, stop: 95, feeBps: 10 }));
    expect(r.side).toBe("long");
    const loss = r.qty * (100 - 95) + r.qty * (100 + 95) * 0.001;
    expect(loss).toBeCloseTo(100, 6);
    expect(r.riskUsd).toBe(100);
    expect(r.target).toBeCloseTo(110, 6);
    expect(r.stopDistancePct).toBeCloseTo(5, 6);
  });
  it("short: stop above entry", () => {
    const r = ok(positionSize({ equity: 10000, riskPct: 2, entry: 100, stop: 104, feeBps: 0, targetR: 3 }));
    expect(r.side).toBe("short");
    expect(r.qty).toBeCloseTo(50, 6);
    expect(r.target).toBeCloseTo(88, 6);
  });
  it("tight stop needs leverage", () => {
    const r = ok(positionSize({ equity: 1000, riskPct: 1, entry: 100, stop: 99.9, feeBps: 0 }));
    expect(r.leverageNeeded).toBeGreaterThan(5);
  });
  it("rejects bad input", () => {
    expect("error" in positionSize({ equity: 0, riskPct: 1, entry: 1, stop: 2 })).toBe(true);
    expect("error" in positionSize({ equity: 1, riskPct: 1, entry: 5, stop: 5 })).toBe(true);
    expect("error" in positionSize({ equity: 1, riskPct: 150, entry: 5, stop: 4 })).toBe(true);
    expect("error" in positionSize({ equity: NaN, riskPct: 1, entry: 5, stop: 4 })).toBe(true);
  });
  it("target never goes negative", () => {
    const r = ok(positionSize({ equity: 1000, riskPct: 1, entry: 10, stop: 9, targetR: 50, feeBps: 0 }));
    expect(r.target).toBeGreaterThan(0);
    const s = ok(positionSize({ equity: 1000, riskPct: 1, entry: 10, stop: 11, targetR: 50, feeBps: 0 }));
    expect(s.target).toBe(0);
  });
});

describe("exposure", () => {
  const pos = [{ symbol: "BTCUSDT", qty: 0.1, avgPrice: 40000 }, { symbol: "ETHUSDT", qty: -2, avgPrice: 2000 }];
  it("sums long, short, gross and net", () => {
    const e = exposure(pos, { BTCUSDT: 50000, ETHUSDT: 2500 }, 10000);
    expect(e.longUsd).toBe(5000);
    expect(e.shortUsd).toBe(5000);
    expect(e.grossPct).toBe(100);
    expect(e.netPct).toBe(0);
    expect(e.rows[0].pnl).toBeCloseTo(1000, 6);
    expect(e.rows[1].pnl).toBeCloseTo(-1000, 6);
  });
  it("warns on leverage and concentration", () => {
    const e = exposure([{ symbol: "BTCUSDT", qty: 0.3, avgPrice: 40000 }, { symbol: "ETHUSDT", qty: 1, avgPrice: 2000 }], { BTCUSDT: 40000, ETHUSDT: 2000 }, 10000);
    expect(e.warnings.some((w) => w.includes("leverage"))).toBe(true);
    expect(e.warnings.some((w) => w.includes("concentrated"))).toBe(true);
  });
  it("falls back to entry price with a warning", () => {
    const e = exposure([{ symbol: "XUSDT", qty: 1, avgPrice: 10 }], {}, 100);
    expect(e.rows[0].notional).toBe(10);
    expect(e.warnings[0]).toContain("No live price");
  });
  it("handles empty and zero equity", () => {
    expect(exposure([], {}, 100).rows).toEqual([]);
    expect(exposure(pos, { BTCUSDT: 1, ETHUSDT: 1 }, 0).grossPct).toBe(0);
  });
});
