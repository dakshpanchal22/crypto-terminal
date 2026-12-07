import { describe, expect, it } from "vitest";
import { ema, rsi, sma } from "./indicators";
import { evaluate } from "./signals";

describe("indicators", () => {
  it("sma averages the last N values", () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([NaN, 1.5, 2.5, 3.5]);
  });
  it("ema of a flat series stays flat", () => {
    const out = ema(Array(30).fill(10), 5);
    expect(out[29]).toBeCloseTo(10);
  });
  it("rsi is 100 when price only rises", () => {
    const up = Array.from({ length: 30 }, (_, i) => i + 1);
    expect(rsi(up)[29]).toBe(100);
  });
});

describe("signals", () => {
  it("needs enough history", () => {
    expect(evaluate([1, 2, 3])).toBeNull();
  });
  it("a long steady rise gives a trend vote of +1", () => {
    const rising = Array.from({ length: 120 }, (_, i) => 100 + i);
    const result = evaluate(rising)!;
    expect(result.rules[0].vote).toBe(1);
    expect(result.rules).toHaveLength(4);
  });
  it("a long steady fall gives a trend vote of -1", () => {
    const falling = Array.from({ length: 120 }, (_, i) => 300 - i);
    expect(evaluate(falling)!.rules[0].vote).toBe(-1);
  });
});
