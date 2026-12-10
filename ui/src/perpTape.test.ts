import { describe, expect, it } from "vitest";
import { parseBitgetTrades, parseOkxTrades, printSize, sizeUnit, streamSpec } from "./perpTape";
import { backoffMs, mergePrints, tapeWindow } from "./perpTape";
import type { Trade } from "./types";

const t = (id: number, time: number, price = 100): Trade => ({ id, price, qty: 1, time, isSell: false });

describe("tape buffer", () => {
  it("dedupes by trade id so a replayed page cannot inflate the tape", () => {
    const now = 1_800_000_000_000;
    const a = mergePrints([], [t(1, now - 3000), t(2, now - 2000)], now);
    const b = mergePrints(a, [t(2, now - 2000), t(3, now - 1000)], now);
    expect(b.map((x) => x.id)).toEqual([1, 2, 3]);
  });
  it("keeps prints in time order even when a batch arrives out of order", () => {
    const now = 1_800_000_000_000;
    const out = mergePrints([t(5, now - 1000)], [t(4, now - 2000)], now);
    expect(out.map((x) => x.id)).toEqual([4, 5]);
  });
  it("drops prints older than the age limit", () => {
    const now = 1_800_000_000_000;
    const out = mergePrints([], [t(1, now - 7 * 3600_000), t(2, now - 1000)], now);
    expect(out.map((x) => x.id)).toEqual([2]);
  });
  it("keeps the newest prints when the buffer is over its cap", () => {
    const now = 1_800_000_000_000;
    const batch = Array.from({ length: 10 }, (_, i) => t(i + 1, now - 10_000 + i * 100));
    const out = mergePrints([], batch, now, 4);
    expect(out.length).toBe(4);
    expect(out[out.length - 1].id).toBe(10);
  });
  it("reports the window it actually spans", () => {
    expect(tapeWindow([])).toBe(0);
    expect(tapeWindow([t(1, 1000)])).toBe(0);
    expect(tapeWindow([t(1, 1000), t(2, 4000)])).toBe(3000);
  });
  it("backs off and then holds at fifteen seconds", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([1000, 2000, 4000, 8000, 15000, 15000, 15000]);
  });
});

describe("contract size", () => {
  it("converts to coins only when the contract value is known", () => {
    expect(printSize(10, 0.01)).toBeCloseTo(0.1, 9);
    expect(printSize(10, null)).toBe(10);
    expect(printSize(10, 0)).toBe(10);
    expect(printSize(10, Number.NaN)).toBe(10);
  });
  it("names the unit the panel is showing", () => {
    expect(sizeUnit(0.01)).toBe("coins");
    expect(sizeUnit(null)).toBe("contracts");
    expect(sizeUnit(0)).toBe("contracts");
  });
});

describe("venue tagging", () => {
  it("tags every OKX print with its venue and converts contracts to coins", () => {
    const rows = [{ px: "50000", sz: "2", ts: "1800000000000", side: "sell", tradeId: "11" }];
    const out = parseOkxTrades(rows, 0.01);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ price: 50000, qty: 0.02, time: 1_800_000_000_000, isSell: true, venue: "OKX" });
  });

  it("tags Bitget prints and does not apply OKX's contract value to them", () => {
    // Bitget reports the base-coin size already. Scaling it by a contract value would inflate every Bitget print.
    const rows = [{ price: "50000", size: "2", ts: "1800000000000", side: "buy" }];
    const out = parseBitgetTrades(rows);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ price: 50000, qty: 2, isSell: false, venue: "BITGET" });
  });

  it("drops a Bitget print with no aggressor side instead of assuming it was a buy", () => {
    // A guessed side would silently corrupt every bucket the print lands in, and the cell would still look measured.
    const rows = [
      { price: "50000", size: "1", ts: "1800000000000" },
      { price: "50000", size: "1", ts: "1800000000000", side: "unknown" },
      { price: "50000", size: "2", ts: "1800000000000", side: "sell" },
    ];
    const out = parseBitgetTrades(rows);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ qty: 2, isSell: true });
  });

  it("skips a row without a usable price, size or time instead of guessing", () => {
    const rows = [
      { px: "0", sz: "1", ts: "1800000000000" },
      { px: "50000", sz: "nope", ts: "1800000000000" },
      { px: "50000", sz: "1" },
      null,
    ];
    expect(parseOkxTrades(rows, null)).toHaveLength(0);
    expect(parseOkxTrades("not an array", null)).toHaveLength(0);
    expect(parseBitgetTrades(rows)).toHaveLength(0);
    expect(parseBitgetTrades(undefined)).toHaveLength(0);
  });

  it("subscribes each venue to its own instrument and channel", () => {
    const okx = streamSpec("OKX", "BTC");
    expect(okx.url).toContain("okx.com");
    expect(JSON.stringify(okx.subscribe)).toContain("BTC-USDT-SWAP");
    const bitget = streamSpec("BITGET", "BTC");
    expect(bitget.url).toContain("bitget.com");
    expect(JSON.stringify(bitget.subscribe)).toContain("BTCUSDT");
  });

  it("keeps two venues' prints apart even when their trade ids collide", () => {
    // Both venues number their own trades, so a bare id would let one venue's print swallow the other's.
    const now = 1_800_000_000_000;
    const okx: Trade = { id: 7, price: 100, qty: 1, time: now - 2000, isSell: false, venue: "OKX" };
    const bitget: Trade = { id: 7, price: 101, qty: 2, time: now - 1000, isSell: true, venue: "BITGET" };
    const merged = mergePrints([okx], [bitget], now);
    expect(merged).toHaveLength(2);
    expect(merged.map((x) => x.venue)).toEqual(["OKX", "BITGET"]);
    // The same print arriving twice is still deduped.
    expect(mergePrints(merged, [bitget], now)).toHaveLength(2);
  });
});
