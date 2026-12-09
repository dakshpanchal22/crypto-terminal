import { describe, expect, it } from "vitest";
import { baseOf, compare, deviations, median, parseBitget, parseCoinbase, parseGate, parseKraken, parseOkx, Quote, verdict } from "./spot";

const q = (venue: string, bid: number, ask: number, last: number): Quote => ({ venue, quote: "USDT", bid, ask, last });

describe("parsers", () => {
  it("parses OKX", () => {
    expect(parseOkx({ data: [{ bidPx: "99", askPx: "101", last: "100" }] })).toEqual({ venue: "OKX", quote: "USDT", bid: 99, ask: 101, last: 100 });
    expect(parseOkx({ data: [] })).toBeNull();
  });
  it("parses Gate", () => {
    expect(parseGate([{ highest_bid: "9", lowest_ask: "11", last: "10" }])?.last).toBe(10);
    expect(parseGate({})).toBeNull();
  });
  it("parses Bitget", () => {
    expect(parseBitget({ data: [{ bidPr: "9", askPr: "11", lastPr: "10" }] })?.ask).toBe(11);
  });
  it("parses Kraken whatever the pair key is", () => {
    expect(parseKraken({ result: { XBTUSDT: { b: ["9"], a: ["11"], c: ["10"] } } })?.bid).toBe(9);
    expect(parseKraken({ result: {} })).toBeNull();
  });
  it("parses Coinbase as USD", () => {
    const c = parseCoinbase({ bid: "9", ask: "11", price: "10" });
    expect(c?.quote).toBe("USD");
  });
  it("rejects zero or NaN prices", () => {
    expect(parseOkx({ data: [{ bidPx: "0", askPx: "1", last: "1" }] })).toBeNull();
    expect(parseGate([{ highest_bid: "x", lowest_ask: "1", last: "1" }])).toBeNull();
  });
});

describe("compare", () => {
  it("median handles odd and even", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });
  it("finds best bid and ask and spread", () => {
    const c = compare([q("A", 99, 101, 100), q("B", 100, 102, 101), q("C", 98, 100.5, 99)]);
    expect(c.bestBid?.venue).toBe("B");
    expect(c.bestAsk?.venue).toBe("C");
    expect(c.median).toBe(100);
    expect(c.spreadPct).toBeCloseTo(2, 5);
    expect(c.crossPct).toBeLessThan(0);
  });
  it("flags crossed books across different venues", () => {
    const c = compare([q("A", 105, 106, 105), q("B", 99, 100, 100)]);
    expect(c.crossPct).toBeGreaterThan(0);
    expect(verdict(c)).toContain("crossed");
  });
  it("names the currencies when a crossed book compares USD with USDT", () => {
    const usdt: Quote = { venue: "Gate", quote: "USDT", bid: 99, ask: 100, last: 100 };
    const usd: Quote = { venue: "Coinbase", quote: "USD", bid: 105, ask: 106, last: 105 };
    const mixed = verdict(compare([usdt, usd]));
    expect(mixed).toContain("crossed");
    expect(mixed).toContain("USD");
    expect(mixed).toContain("USDT");
    expect(mixed).toContain("peg");
    // Same currency on both sides: no peg caveat.
    const same = verdict(compare([q("A", 105, 106, 105), q("B", 99, 100, 100)]));
    expect(same).not.toContain("peg");
  });
  it("says agree when close", () => {
    const c = compare([q("A", 99.99, 100.01, 100), q("B", 100, 100.02, 100.01)]);
    expect(verdict(c)).toContain("agree");
  });
  it("handles empty and single", () => {
    expect(compare([]).bestBid).toBeNull();
    expect(verdict(compare([q("A", 1, 2, 1.5)]))).toContain("at least two");
  });
  it("deviations are vs median", () => {
    const d = deviations(compare([q("A", 99, 101, 99), q("B", 99, 101, 100), q("C", 99, 101, 101)]));
    expect(d.find((x) => x.venue === "C")?.pct).toBeCloseTo(1, 5);
  });
  it("baseOf strips quote", () => {
    expect(baseOf("ETHUSDT")).toBe("ETH");
    expect(baseOf("btcusd")).toBe("BTC");
  });
});
