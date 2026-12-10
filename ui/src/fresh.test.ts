import { describe, expect, it } from "vitest";
import { baseOf, dirClass, freshness, hhmmss, num0, num2, pctOf, price } from "./format";

describe("panel freshness", () => {
  it("says nothing was read yet rather than showing a fake time", () => {
    expect(freshness(null, Date.now())).toEqual({ text: "reading...", stale: false });
  });
  it("prints the read time, the refresh cadence and flags a stalled panel", () => {
    const at = Date.UTC(2026, 11, 9, 20, 58, 34);
    const fresh = freshness(at, at + 30_000, { every: "every minute", staleAfterMs: 180_000 });
    expect(fresh.stale).toBe(false);
    expect(fresh.text).toContain("refreshes every minute");
    const stale = freshness(at, at + 400_000, { every: "every minute", staleAfterMs: 180_000 });
    expect(stale.stale).toBe(true);
    expect(stale.text).toContain("stale");
  });
  it("formats the clock consistently", () => {
    expect(hhmmss(Date.UTC(2026, 11, 9, 20, 5, 4))).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });
});

describe("one price rule", () => {
  it("rounds by size and never invents a value", () => {
    expect(price(50000.5)).toBe("50,000.50");
    expect(price(1.23456)).toBe("1.2346");
    expect(price(0.0488123)).toBe("0.048812");
    expect(price(null)).toBe("-");
  });
});

describe("one count rule and one money rule", () => {
  it("counts carry thousands separators and no decimals", () => {
    expect(num0(979465)).toBe("979,465");
    expect(num0(0)).toBe("0");
    expect(num0(null)).toBe("-");
  });
  it("money that is not compacted keeps two decimals", () => {
    expect(num2(1234.5)).toBe("1,234.50");
    expect(num2(null)).toBe("-");
  });
});

describe("pctOf", () => {
  it("formats an already-percentage value with no sign and a dash for gaps", () => {
    expect(pctOf(12.345, 1)).toBe("12.3%");
    expect(pctOf(0, 0)).toBe("0%");
    expect(pctOf(-3.2, 1)).toBe("-3.2%");
    expect(pctOf(null)).toBe("-");
    expect(pctOf(NaN)).toBe("-");
  });
});

describe("baseOf", () => {
  it("strips the quote asset from the pairs this site trades", () => {
    expect(baseOf("BTCUSDT")).toBe("BTC");
    expect(baseOf("ETHUSDT")).toBe("ETH");
    expect(baseOf("BTC")).toBe("BTC");
  });

  it("names a failed read instead of passing the last good one off as current", () => {
    const at = Date.UTC(2026, 11, 10, 0, 20, 14);
    const failedAt = at + 60_000;
    const f = freshness(at, failedAt + 2_000, { every: "1 min", failedAt });
    expect(f.stale).toBe(true);
    expect(f.text).toContain("did not land");
    expect(f.text).toContain("last good read");
    // An older failure than the read itself is not news: the read landed after it.
    expect(freshness(at, at + 2_000, { every: "1 min", failedAt: at - 60_000 }).stale).toBe(false);
    // No failure at all keeps the old wording: no failure clause, and not marked stale.
    const plain = freshness(at, at + 2_000, { every: "1 min" });
    expect(plain.stale).toBe(false);
    expect(plain.text).not.toContain("did not land");
    expect(plain.text.endsWith("local, refreshes 1 min")).toBe(true);
  });
});

describe("dirClass", () => {
  it("marks a gain up and a loss down", () => {
    expect(dirClass(1.2)).toBe("up");
    expect(dirClass(-0.3)).toBe("down");
    expect(dirClass(0)).toBe("up");
  });

  it("never gives a missing value the gain colour", () => {
    expect(dirClass(null)).toBe("dim");
    expect(dirClass(undefined)).toBe("dim");
    expect(dirClass(NaN)).toBe("dim");
  });
});
