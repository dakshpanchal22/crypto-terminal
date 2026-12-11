import { describe, expect, it } from "vitest";
import { equity, markPrice, newAccount, placeOrder, staleQuoteError, unrealizedPnl } from "./paper";

const free = { feeBps: 0, slippageBps: 0 };
const ok = (r: any) => {
  expect(r.error).toBeUndefined();
  return r.account;
};

describe("paper trading", () => {
  it("buy then sell higher makes profit", () => {
    let a = ok(placeOrder(newAccount(1000), "BTCUSDT", "buy", 1, 100, free, 1));
    expect(a.cash).toBe(900);
    a = ok(placeOrder(a, "BTCUSDT", "sell", 1, 110, free, 2));
    expect(a.cash).toBe(1010);
    expect(a.realizedPnl).toBe(10);
    expect(a.positions.length).toBe(0);
  });
  it("short profits when price falls", () => {
    let a = ok(placeOrder(newAccount(1000), "X", "sell", 2, 100, free, 1));
    expect(equity(a, { X: 90 })).toBe(1020);
    a = ok(placeOrder(a, "X", "buy", 2, 90, free, 2));
    expect(a.realizedPnl).toBe(20);
  });
  it("fees and slippage always cost money", () => {
    const o = { feeBps: 10, slippageBps: 5 };
    let a = ok(placeOrder(newAccount(1000), "X", "buy", 1, 100, o, 1));
    a = ok(placeOrder(a, "X", "sell", 1, 100, o, 2));
    expect(equity(a, {})).toBeLessThan(1000);
    expect(a.feesPaid).toBeGreaterThan(0);
  });
  it("rejects bad quantity and overspending", () => {
    expect((placeOrder(newAccount(100), "X", "buy", 0, 10, free, 1) as any).error).toBeTruthy();
    expect((placeOrder(newAccount(100), "X", "buy", 100, 10, free, 1) as any).error).toBeTruthy();
  });
  it("averages entry price when adding", () => {
    let a = ok(placeOrder(newAccount(1000), "X", "buy", 1, 100, free, 1));
    a = ok(placeOrder(a, "X", "buy", 1, 120, free, 2));
    expect(a.positions[0].avgPrice).toBe(110);
    expect(unrealizedPnl(a.positions[0], 130)).toBe(40);
  });
  it("flipping long to short realizes the closed part", () => {
    let a = ok(placeOrder(newAccount(1000), "X", "buy", 1, 100, free, 1));
    a = ok(placeOrder(a, "X", "sell", 2, 110, free, 2));
    expect(a.realizedPnl).toBe(10);
    expect(a.positions[0].qty).toBe(-1);
    expect(a.positions[0].avgPrice).toBe(110);
  });
});

describe("markPrice", () => {
  it("prefers the live price, falls back to the last close, then zero", () => {
    expect(markPrice({ BTCUSDT: 49000 }, "BTCUSDT", 48000)).toBe(49000);
    expect(markPrice({ BTCUSDT: 0 }, "BTCUSDT", 48000)).toBe(48000);
    expect(markPrice(undefined, "BTCUSDT", 48000)).toBe(48000);
    expect(markPrice({}, "BTCUSDT", null)).toBe(0);
    expect(markPrice({ BTCUSDT: NaN }, "BTCUSDT", 48000)).toBe(48000);
  });
});

describe("a stale quote", () => {
  it("refuses a fill and says how old the print is", () => {
    expect(staleQuoteError(null)).toBeNull();
    expect(staleQuoteError(30_000)).toBeNull();
    expect(staleQuoteError(60_000)).toBeNull();
    const m = staleQuoteError(90_000);
    expect(m).toContain("stale quote");
    expect(m).toContain("90s");
  });
});
