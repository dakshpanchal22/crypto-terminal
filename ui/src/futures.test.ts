import { describe, expect, it } from "vitest";
import { annualise, basis, basisPinned, ladder, untilFunding } from "./futures";

describe("funding", () => {
  it("annualises an 8h rate over 365 days", () => {
    const a = annualise(0.0001, 8);
    expect(a.perIntervalPct).toBeCloseTo(0.01, 6);
    expect(a.perYearPct).toBeCloseTo(10.95, 2);
  });
  it("annualises a 4h rate twice as high as the same 8h rate", () => {
    expect(annualise(0.0001, 4).perYearPct).toBeCloseTo(21.9, 2);
  });
  it("returns nulls rather than a guess when the rate is missing", () => {
    expect(annualise(null, 8)).toEqual({ perIntervalPct: null, perYearPct: null });
  });
  it("does not divide by a zero interval", () => {
    expect(annualise(0.0001, 0).perYearPct).toBeNull();
  });
});

describe("basis", () => {
  it("is positive when the perp trades above spot", () => {
    expect(basis(101, 100)).toBeCloseTo(1, 8);
  });
  it("is negative when the perp trades below spot", () => {
    expect(basis(99, 100)).toBeCloseTo(-1, 8);
  });
  it("is null without both prices", () => {
    expect(basis(null, 100)).toBeNull();
    expect(basis(100, 0)).toBeNull();
  });
});

describe("next settlement", () => {
  const now = 1_800_000_000_000;
  it("counts down in minutes and hours", () => {
    expect(untilFunding(now + 25 * 60_000, now)).toBe("in 25m");
    expect(untilFunding(now + 125 * 60_000, now)).toBe("in 2h 5m");
  });
  it("says due now once the time has passed", () => {
    expect(untilFunding(now - 1000, now)).toBe("due now");
  });
  it("says not published when the venue gives nothing", () => {
    expect(untilFunding(null, now)).toBe("not published");
  });
});

describe("liquidation ladder", () => {
  const spot = 100;
  const mk = (price: number, usd: number, side: "long" | "short" = "long") => ({ venue: "OKX" as const, time: 1, price, usd, side });
  it("keeps only events inside the window around spot", () => {
    const b = ladder([mk(99, 1000), mk(50, 5000), mk(200, 5000)], spot, 10, 6);
    const total = b.reduce((a, x) => a + x.usd, 0);
    expect(total).toBe(1000);
  });
  it("splits longs and shorts inside a bucket", () => {
    const b = ladder([mk(99.9, 700, "long"), mk(100.1, 300, "short")], spot, 4, 6);
    const all = b.reduce((a, x) => ({ l: a.l + x.longUsd, s: a.s + x.shortUsd }), { l: 0, s: 0 });
    expect(all.l).toBe(700);
    expect(all.s).toBe(300);
  });
  it("returns nothing without a spot price", () => {
    expect(ladder([mk(100, 1000)], null)).toEqual([]);
  });
});

describe("basisPinned", () => {
  it("prints the basis when both legs were read together", () => {
    const r = basisPinned(100.1, 1_000_000, 100, 1_000_000);
    expect(r.pct).toBeCloseTo(0.1, 8);
    expect(r.gapMs).toBe(0);
  });
  it("refuses the audit's pair: a fresh mark against a spot minutes old", () => {
    // 08:48:44Z: Bitget mark 47,867.6, the spot leg still at 48,184.6 from an older read. The page printed -0.658%.
    const r = basisPinned(47867.6, 1_000_000, 48184.6, 1_000_000 - 8 * 60_000);
    expect(r.pct).toBe(null);
    expect(r.gapMs).toBe(480_000);
  });
  it("refuses when a leg carries no read time at all", () => {
    expect(basisPinned(100.1, null, 100, 1_000_000).pct).toBe(null);
    expect(basisPinned(100.1, 1_000_000, 100, undefined).pct).toBe(null);
  });
  it("still says nothing when a leg is missing", () => {
    expect(basisPinned(null, 1, 100, 1).pct).toBe(null);
  });
});
