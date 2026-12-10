import { describe, expect, it } from "vitest";
import { BYTES_PER_PRINT, capBytes, estimateBytes, hydrateThenMerge, pruneOld, recordKey, seriesKey } from "./tapeStore";
import type { Trade } from "./types";

const t = (id: number, time: number, price = 100, qty = 1): Trade => ({ id, time, price, qty, isSell: id % 2 === 0 });

describe("keys", () => {
  it("separates venue, pair and market so perp and spot never mix", () => {
    const perp = seriesKey({ venue: "OKX", pair: "btc", market: "perp" });
    const spot = seriesKey({ venue: "OKX", pair: "BTC", market: "spot" });
    expect(perp).toBe("okx:BTC:perp");
    expect(spot).toBe("okx:BTC:spot");
    expect(perp).not.toBe(spot);
    expect(recordKey({ venue: "okx", pair: "BTC", market: "perp" }, 42)).toBe("okx:BTC:perp:42");
  });
});

describe("pruning", () => {
  it("drops prints older than the age window and keeps the rest", () => {
    const now = 100 * 3_600_000;
    const prints = [t(1, now - 7 * 3_600_000), t(2, now - 5 * 3_600_000), t(3, now - 1_000)];
    const kept = pruneOld(prints, now, 6 * 3_600_000);
    expect(kept.map((p) => p.id)).toEqual([2, 3]);
  });
  it("keeps the newest prints when the byte cap bites", () => {
    const prints = Array.from({ length: 100 }, (_, i) => t(i, 1000 + i));
    const kept = capBytes(prints, BYTES_PER_PRINT * 10);
    expect(kept.length).toBe(10);
    expect(kept[kept.length - 1].id).toBe(99);
    expect(estimateBytes(10)).toBe(640);
  });
});

describe("hydrate then dedupe", () => {
  it("does not double-count a print that was stored and then streamed again", () => {
    const now = 10_000;
    const stored = [t(1, 1_000), t(2, 2_000), t(3, 3_000)];
    const live = [t(3, 3_000), t(4, 4_000)];
    const merged = hydrateThenMerge(stored, live, now);
    expect(merged.map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });
  it("orders a rehydrated buffer oldest first and prunes it", () => {
    const now = 100 * 3_600_000;
    const stored = [t(5, now - 100), t(2, now - 9 * 3_600_000)];
    const merged = hydrateThenMerge(stored, [t(9, now - 50)], now);
    expect(merged.map((p) => p.id)).toEqual([5, 9]);
  });
  it("returns an empty tape when there is nothing stored and nothing live", () => {
    expect(hydrateThenMerge([], [], Date.now())).toEqual([]);
  });
  it("leaves a row written before the venue existed unlabelled rather than calling it OKX", () => {
    const now = 10_000;
    const stored: Trade[] = [{ id: 11, time: now - 100, price: 100, qty: 1, isSell: false }];
    const merged = hydrateThenMerge(stored, [], now);
    expect(merged[0].venue).toBeUndefined();
  });
  it("keeps both venues when their trade ids collide", () => {
    const now = 10_000;
    const stored: Trade[] = [{ id: 7, time: now - 100, price: 100, qty: 1, isSell: false, venue: "BITGET" }];
    const live: Trade[] = [{ id: 7, time: now - 50, price: 101, qty: 2, isSell: true, venue: "OKX" }];
    const merged = hydrateThenMerge(stored, live, now);
    expect(merged.length).toBe(2);
    expect(merged.map((p) => p.venue).sort()).toEqual(["BITGET", "OKX"]);
  });
  it("keeps a stored print's venue, so a reloaded Bitget print is not relabelled OKX", () => {
    const now = 10_000;
    const stored: Trade[] = [{ id: 3, time: now - 100, price: 100, qty: 1, isSell: false, venue: "BITGET" }];
    const merged = hydrateThenMerge(stored, [], now);
    expect(merged[0].venue).toBe("BITGET");
  });
  it("keeps the byte cap on the merged result", () => {
    const now = 10_000;
    const stored = Array.from({ length: 50 }, (_, i) => t(i, 100 + i));
    const merged = hydrateThenMerge(stored, [t(99, 999)], now, 6 * 60 * 60_000, BYTES_PER_PRINT * 20);
    expect(merged.length).toBe(20);
    expect(merged[merged.length - 1].id).toBe(99);
  });
});
