import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, indLabel, sanitizeParams } from "./params";
describe("indicator params", () => {
  it("defaults on junk", () => { expect(sanitizeParams(null)).toEqual(DEFAULT_PARAMS); expect(sanitizeParams({ emaA: "x" })).toEqual(DEFAULT_PARAMS); });
  it("clamps and rounds", () => { const p = sanitizeParams({ emaA: 9999, rsi: 0, bbK: 2.26, emaB: 33.6 }); expect(p.emaA).toBe(400); expect(p.rsi).toBe(2); expect(p.bbK).toBe(2.3); expect(p.emaB).toBe(34); });
  it("labels follow the periods", () => { expect(indLabel("ema20", "EMA20", { ...DEFAULT_PARAMS, emaA: 9 })).toBe("EMA9"); expect(indLabel("volume", "Volume", DEFAULT_PARAMS)).toBe("Volume"); });
});
