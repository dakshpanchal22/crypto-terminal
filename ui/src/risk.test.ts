import { describe, expect, it } from "vitest";
import { appendSample, bookRisk, exposure, liquidationPrice, maxDrawdown, mmrFromInput, positionSize, riskReward, SizeResult } from "./risk";
import { newAccount, placeOrder, type PaperAccount } from "./paper";

const ok = (r: any): SizeResult => {
  expect("error" in r).toBe(false);
  return r;
};

describe("positionSize fee rate", () => {
  it("a higher fee rate shrinks the size and still costs the same at the stop", () => {
    const cheap = ok(positionSize({ equity: 10000, riskPct: 1, entry: 100, stop: 99, feeBps: 2 }));
    const dear = ok(positionSize({ equity: 10000, riskPct: 1, entry: 100, stop: 99, feeBps: 10 }));
    expect(dear.qty).toBeLessThan(cheap.qty);
    expect(dear.feesRoundTrip).toBeGreaterThan(cheap.feesRoundTrip);
    // The dollar loss at the stop is the chosen risk either way: the fee is inside it, not on top.
    expect(dear.riskUsd).toBeCloseTo(cheap.riskUsd, 6);
    const feePerUnit = ((100 + 99) * 10) / 1e4;
    expect(dear.qty * 1 + dear.qty * feePerUnit).toBeCloseTo(100, 6);
  });
});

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


describe("paper book risk", () => {
  const opts = { feeBps: 10, slippageBps: 5 };
  const build = (): PaperAccount => {
    let acc = newAccount(10_000);
    const a = placeOrder(acc, "BTCUSDT", "buy", 0.1, 50_000, opts, 1);
    if ("error" in a) throw new Error(a.error);
    acc = a.account;
    const b = placeOrder(acc, "ETHUSDT", "sell", 1, 2_000, opts, 2);
    if ("error" in b) throw new Error(b.error);
    return b.account;
  };

  it("splits long and short, marks to live prices and shows unrealized pnl", () => {
    const acc = build();
    const r = bookRisk(acc, { BTCUSDT: 55_000, ETHUSDT: 1_900 });
    expect(r.rows.length).toBe(2);
    const btc = r.rows.find((x) => x.symbol === "BTCUSDT")!;
    const eth = r.rows.find((x) => x.symbol === "ETHUSDT")!;
    expect(btc.side).toBe("long");
    expect(eth.side).toBe("short");
    // Filled at 50,000 plus 5 bps slippage, marked at 55,000: 0.1 coins of long.
    expect(btc.pnl).toBeCloseTo(0.1 * (55_000 - 50_025), 6);
    // Sold at 2,000 minus slippage, marked at 1,900: the short is in profit.
    expect(eth.pnl).toBeCloseTo(99, 6);
    expect(r.longUsd).toBeGreaterThan(0);
    expect(r.shortUsd).toBeGreaterThan(0);
    expect(r.netUsd).toBeCloseTo(r.longUsd - r.shortUsd, 6);
    expect(r.unrealized).toBeCloseTo(btc.pnl + eth.pnl, 6);
  });

  it("stresses the book with a shared move and says what equity would be left", () => {
    const acc = build();
    const r = bookRisk(acc, { BTCUSDT: 55_000, ETHUSDT: 1_900 });
    const down5 = r.stress.find((s) => s.movePct === -5)!;
    expect(down5.pnl).toBeLessThan(0);
    expect(down5.equityAfter).toBeLessThan(r.equity);
    const up5 = r.stress.find((s) => s.movePct === 5)!;
    expect(up5.pnl).toBeGreaterThan(0);
  });

  it("warns when one pair dominates the book", () => {
    let acc = newAccount(10_000);
    const a = placeOrder(acc, "BTCUSDT", "buy", 0.15, 50_000, { feeBps: 0, slippageBps: 0 }, 1);
    if ("error" in a) throw new Error(a.error);
    acc = a.account;
    const r = bookRisk(acc, { BTCUSDT: 50_000 });
    expect(r.largestSharePct).toBeGreaterThan(50);
    expect(r.warnings.join(" ")).toContain("concentrated");
  });

  it("reports fee drag as a share of gross profit", () => {
    const acc = build();
    const r = bookRisk(acc, { BTCUSDT: 55_000, ETHUSDT: 1_900 });
    expect(r.fees).toBeGreaterThan(0);
    expect(r.feeDragPct === null || r.feeDragPct > 0).toBe(true);
  });

  it("returns an empty book without positions", () => {
    const r = bookRisk(newAccount(5_000), {});
    expect(r.rows).toEqual([]);
    expect(r.stress).toEqual([]);
    expect(r.largestSharePct).toBe(0);
  });
});

describe("equity samples", () => {
  it("measures the deepest peak-to-trough fall", () => {
    const dd = maxDrawdown([{ t: 1, equity: 100 }, { t: 2, equity: 120 }, { t: 3, equity: 90 }, { t: 4, equity: 130 }])!;
    expect(dd.pct).toBeCloseTo(25, 6);
    expect(dd.peak).toBe(120);
    expect(dd.trough).toBe(90);
  });
  it("says nothing with fewer than two samples or a monotonic rise", () => {
    expect(maxDrawdown([{ t: 1, equity: 100 }])).toBeNull();
    expect(maxDrawdown([{ t: 1, equity: 100 }, { t: 2, equity: 110 }])).toBeNull();
  });
  it("replaces a sample inside the gap and caps the series", () => {
    const s = appendSample([{ t: 1_000, equity: 100 }], { t: 31_000, equity: 105 });
    expect(s.length).toBe(1);
    expect(s[0].equity).toBe(105);
    const two = appendSample([{ t: 1_000, equity: 100 }], { t: 10_000_000, equity: 105 });
    expect(two.length).toBe(2);
    const capped = appendSample(Array.from({ length: 5 }, (_, i) => ({ t: i * 1_000_000, equity: 100 + i })), { t: 9_000_000, equity: 200 }, 5);
    expect(capped.length).toBe(5);
    expect(capped[capped.length - 1].equity).toBe(200);
  });
});

describe("liquidationPrice", () => {
  it("a 10x long from 47,000 with a 0.5% maintenance margin liquidates at 42,535", () => {
    const r = liquidationPrice({ entry: 47000, leverage: 10, side: "long", mmrPct: 0.5 }) as any;
    expect("error" in r).toBe(false);
    expect(r.liqPrice).toBeCloseTo(42535, 6);
    expect(r.distancePct).toBeCloseTo(9.5, 9);
    expect(r.initialMarginPct).toBeCloseTo(10, 9);
  });

  it("the same 10x short liquidates the other way, at 51,465", () => {
    const r = liquidationPrice({ entry: 47000, leverage: 10, side: "short", mmrPct: 0.5 }) as any;
    expect(r.liqPrice).toBeCloseTo(51465, 6);
    expect(r.distancePct).toBeCloseTo(9.5, 9);
  });

  it("a long is liquidated below entry and a short above it", () => {
    expect((liquidationPrice({ entry: 100, leverage: 5, side: "long", mmrPct: 0.5 }) as any).liqPrice).toBeLessThan(100);
    expect((liquidationPrice({ entry: 100, leverage: 5, side: "short", mmrPct: 0.5 }) as any).liqPrice).toBeGreaterThan(100);
  });

  it("refuses a maintenance margin at or above the initial margin instead of printing a nonsense price", () => {
    const r = liquidationPrice({ entry: 100, leverage: 200, side: "long", mmrPct: 0.6 });
    expect("error" in r).toBe(true);
  });

  it("refuses zero leverage and a non-positive entry", () => {
    expect("error" in liquidationPrice({ entry: 100, leverage: 0, side: "long", mmrPct: 0.5 })).toBe(true);
    expect("error" in liquidationPrice({ entry: 0, leverage: 10, side: "long", mmrPct: 0.5 })).toBe(true);
  });
});

describe("riskReward", () => {
  // The worked example in the report: 10,000 equity, 1% risk, 47,000 entry, 46,000 stop, 50,000 target, 0.10% a side.
  const sized = positionSize({ equity: 10000, riskPct: 1, entry: 47000, stop: 46000, feeBps: 10, targetR: 3 }) as any;

  it("reports 3 to 1 in both directions from the sized quantity", () => {
    const r = riskReward({ entry: 47000, stop: 46000, target: 50000, qty: sized.qty, side: "long" }) as any;
    expect(r.rewardToRisk).toBeCloseTo(3, 9);
    expect(r.riskToReward).toBeCloseTo(1 / 3, 9);
    expect(r.riskUsd).toBeCloseTo(1000 * sized.qty, 9);
    expect(r.rewardUsd).toBeCloseTo(3000 * sized.qty, 9);
    expect(r.riskUsd).toBeCloseTo(91.49, 1);
    expect(r.rewardUsd).toBeCloseTo(274.47, 1);
    expect(r.stopPct).toBeCloseTo((1000 / 47000) * 100, 9);
    expect(r.targetPct).toBeCloseTo((3000 / 47000) * 100, 9);
  });

  it("rejects a target on the wrong side of entry for the direction", () => {
    expect("error" in riskReward({ entry: 100, stop: 99, target: 98, qty: 1, side: "long" })).toBe(true);
    expect("error" in riskReward({ entry: 100, stop: 101, target: 102, qty: 1, side: "short" })).toBe(true);
  });

  it("sizes a short the same way with the stop above entry", () => {
    const r = riskReward({ entry: 100, stop: 105, target: 90, qty: 2, side: "short" }) as any;
    expect(r.rewardToRisk).toBeCloseTo(2, 9);
    expect(r.riskUsd).toBeCloseTo(10, 9);
    expect(r.rewardUsd).toBeCloseTo(20, 9);
  });
});

describe("a blank maintenance margin", () => {
  it("falls back to the documented default rather than 0%", () => {
    expect(mmrFromInput("")).toBe(0.5);
    expect(mmrFromInput("   ")).toBe(0.5);
    expect(mmrFromInput("2")).toBe(2);
    const blank = liquidationPrice({ entry: 100, leverage: 10, side: "long", mmrPct: mmrFromInput("") });
    const zero = liquidationPrice({ entry: 100, leverage: 10, side: "long", mmrPct: 0 });
    expect("liqPrice" in blank && "liqPrice" in zero).toBe(true);
    if ("liqPrice" in blank && "liqPrice" in zero) expect(blank.liqPrice).toBeGreaterThan(zero.liqPrice);
  });
});

describe("fees against the move", () => {
  it("reports fees above the stop distance", () => {
    const r = positionSize({ equity: 1000, riskPct: 1, entry: 46700, stop: 46690, feeBps: 200 });
    expect("feesOverMove" in r).toBe(true);
    if ("feesOverMove" in r) expect(r.feesOverMove).toBeGreaterThan(1);
    const ok = positionSize({ equity: 1000, riskPct: 1, entry: 46700, stop: 45000, feeBps: 5 });
    if ("feesOverMove" in ok) expect(ok.feesOverMove).toBeLessThan(1);
  });
});
