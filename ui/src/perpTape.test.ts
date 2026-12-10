import { describe, expect, it } from "vitest";
import { printSize, sizeUnit } from "./perpTape";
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
