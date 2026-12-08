import { describe, expect, it } from "vitest";
import { breadth, formatUsd, heatColor, heatmap, parseOkxSpot, Row, screen } from "./screener";

const d = (id: string, last: number, open: number, high: number, low: number, vol: number) => ({ instId: id, last: String(last), open24h: String(open), high24h: String(high), low24h: String(low), volCcy24h: String(vol) });
const row = (symbol: string, changePct: number, volUsd: number, rangePos = 0.5, rangePct = 5): Row => ({ symbol, last: 1, changePct, volUsd, rangePct, rangePos });

describe("parseOkxSpot", () => {
  it("keeps USDT pairs and computes fields", () => {
    const r = parseOkxSpot({ data: [d("BTC-USDT", 110, 100, 120, 100, 5e6), d("ETH-EUR", 1, 1, 1, 1, 1)] });
    expect(r).toHaveLength(1);
    expect(r[0].symbol).toBe("BTC");
    expect(r[0].changePct).toBeCloseTo(10, 6);
    expect(r[0].rangePct).toBeCloseTo(20, 6);
    expect(r[0].rangePos).toBeCloseTo(0.5, 6);
  });
  it("drops stablecoins, zero prices and junk", () => {
    const r = parseOkxSpot({ data: [d("USDC-USDT", 1, 1, 1, 1, 1e6), d("X-USDT", 0, 1, 1, 1, 1), d("Y-USDT", 1, 1, 1, 1, NaN), null, {}] });
    expect(r).toEqual([]);
    expect(parseOkxSpot(null)).toEqual([]);
  });
  it("flat day gives mid range position", () => {
    expect(parseOkxSpot({ data: [d("Z-USDT", 1, 1, 1, 1, 10)] })[0].rangePos).toBe(0.5);
  });
});

describe("screen", () => {
  const rows = [row("A", 5, 1e6), row("B", -8, 5e5), row("C", 12, 10), row("D", 1, 9e6, 0.95, 30), row("E", 2, 2e6, 0.05, 2)];
  it("applies the volume floor", () => {
    expect(screen(rows, "gainers", 1e5).map((r) => r.symbol)).toEqual(["A", "E", "D", "B"]);
    expect(screen(rows, "gainers", 1e5).some((r) => r.symbol === "C")).toBe(false);
  });
  it("sorts gainers, losers, volume", () => {
    expect(screen(rows, "gainers", 0)[0].symbol).toBe("C");
    expect(screen(rows, "losers", 1e5)[0].symbol).toBe("B");
    expect(screen(rows, "volume", 0)[0].symbol).toBe("D");
  });
  it("near high, near low, volatile", () => {
    expect(screen(rows, "nearHigh", 1e5)[0].symbol).toBe("D");
    expect(screen(rows, "nearLow", 1e5)[0].symbol).toBe("E");
    expect(screen(rows, "volatile", 1e5)[0].symbol).toBe("D");
  });
  it("respects the limit", () => {
    expect(screen(rows, "volume", 0, 2)).toHaveLength(2);
  });
});

describe("heatmap and helpers", () => {
  it("takes the top n by volume with sqrt weights", () => {
    const h = heatmap([row("A", 1, 100), row("B", 1, 400), row("C", 1, 900)], 2);
    expect(h.map((x) => x.row.symbol)).toEqual(["C", "B"]);
    expect(h[0].weight).toBe(30);
  });
  it("colors by direction and strength", () => {
    expect(heatColor(0)).toBe("rgb(40, 40, 40)");
    expect(heatColor(10)).toBe("rgb(30, 160, 90)");
    expect(heatColor(50)).toBe("rgb(30, 160, 90)");
    expect(heatColor(-10)).toBe("rgb(200, 55, 60)");
  });
  it("breadth", () => {
    expect(breadth([row("A", 1, 1), row("B", -1, 1), row("C", 2, 1), row("D", 0, 1)])).toEqual({ up: 2, down: 1, pctUp: (2 / 3) * 100 });
    expect(breadth([]).pctUp).toBe(0);
  });
  it("formats usd", () => {
    expect(formatUsd(2.5e9)).toBe("$2.50B");
    expect(formatUsd(3.2e6)).toBe("$3.2M");
    expect(formatUsd(4000)).toBe("$4K");
    expect(formatUsd(12)).toBe("$12");
  });
});
