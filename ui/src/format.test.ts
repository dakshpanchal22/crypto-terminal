import { describe, expect, it } from "vitest";
import { ageWords, freshness, qtyShort } from "./format";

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
    expect(qtyShort(0)).toBe("0");
  });

  it("says nothing rather than zero when there is no number", () => {
    expect(qtyShort(null)).toBe("-");
    expect(qtyShort(Number.NaN)).toBe("-");
    expect(qtyShort(Number.POSITIVE_INFINITY)).toBe("-");
  });
});

describe("how old a read is, in words", () => {
  it("turns a wall-clock time into an age so a stale feed cannot read as current", () => {
    expect(ageWords(4_000)).toBe("4s");
    expect(ageWords(90_000)).toBe("1m");
    expect(ageWords(3_600_000)).toBe("1h 0m");
    expect(ageWords(3_900_000)).toBe("1h 5m");
  });
  it("only prints the age when a panel asks for it", () => {
    const at = Date.UTC(2026, 11, 10, 14, 50, 0);
    const plain = freshness(at, at + 3_600_000, { every: "every minute" });
    expect(plain.text).not.toContain("ago");
    const aged = freshness(at, at + 3_600_000, { every: "every minute", showAge: true });
    expect(aged.text).toContain("1h 0m ago");
    // freshness marks staleness only against a staleAfterMs it is given, so this asserts the pair the panel uses:
    // with a three-minute limit an hour-old read is stale, and the text says so rather than looking current.
    const stale = freshness(at, at + 3_600_000, { showAge: true, staleAfterMs: 180_000 });
    expect(stale.stale).toBe(true);
    expect(stale.text).toContain("stale");
  });
});
