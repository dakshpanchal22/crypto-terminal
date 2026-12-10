import { describe, expect, it } from "vitest";
import { qtyShort } from "./format";

describe("qtyShort", () => {
  it("gives a negative the same precision as its positive twin", () => {
    // The bug this exists for: comparing the signed value made every negative fall through to five decimals,
    // so one column printed -349.20510 beside +515.
    expect(qtyShort(-515)).toBe("-515");
    expect(qtyShort(515)).toBe("515");
    expect(qtyShort(-349.2051)).toBe("-349");
    expect(qtyShort(-3.4542)).toBe("-3.5");
    expect(qtyShort(3.4542)).toBe("3.5");
  });

  it("scales by magnitude", () => {
    expect(qtyShort(1500)).toBe("1.5k");
    expect(qtyShort(-1500)).toBe("-1.5k");
    expect(qtyShort(0.0012345)).toBe("0.00123");
    expect(qtyShort(-0.0012345)).toBe("-0.00123");
  });

  it("keeps a real size from printing as all zeros", () => {
    expect(qtyShort(0.00012)).toBe("0.00012");
    expect(qtyShort(0)).toBe("0.00000");
  });

  it("says nothing rather than zero when there is no number", () => {
    expect(qtyShort(null)).toBe("-");
    expect(qtyShort(Number.NaN)).toBe("-");
    expect(qtyShort(Number.POSITIVE_INFINITY)).toBe("-");
  });
});
