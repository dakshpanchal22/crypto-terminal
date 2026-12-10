import { describe, expect, it } from "vitest";
import { numberOrNull } from "./invariants";

describe("numberOrNull: an empty field is not zero", () => {
  it("returns null for a blank field, never 0", () => {
    expect(numberOrNull("")).toBeNull();
    expect(numberOrNull("   ")).toBeNull();
    expect(numberOrNull("\t")).toBeNull();
  });

  it("keeps a typed zero as a real zero", () => {
    expect(numberOrNull("0")).toBe(0);
    expect(numberOrNull(" 0 ")).toBe(0);
  });

  it("reads a typed number as that number", () => {
    expect(numberOrNull("12.5")).toBe(12.5);
    expect(numberOrNull("-3")).toBe(-3);
  });

  it("leaves a non-numeric entry as NaN so the caller's finiteness check still decides", () => {
    expect(Number.isNaN(numberOrNull("abc"))).toBe(true);
  });
});
