import { describe, expect, it } from "vitest";
import { compareQuotes, parseBitgetSpot, parseCoinbaseSpot, parseGateSpot, parseKrakenSpot, parseOkxSpot, type SpotQuote } from "./spotVenues";

const at = Date.UTC(2026, 11, 9, 19, 22, 0);

describe("venue parsers", () => {
  it("reads OKX", () => {
    const q = parseOkxSpot({ code: "0", data: [{ last: "49761", askPx: "49752.3", bidPx: "49752.2", volCcy24h: "412345678.9" }] }, "BTC", at);
    expect(q.bid).toBe(49752.2);
    expect(q.ask).toBe(49752.3);
    expect(q.volumeUsd).toBe(412345678.9);
    expect(q.quoteCcy).toBe("USDT");
  });
  it("reads Bitget", () => {
    const q = parseBitgetSpot({ code: "00000", data: [{ lastPr: "49760.76", bidPr: "49760.7", askPr: "49760.8", quoteVolume: "402661608.07" }] }, "BTC", at);
    expect(q.last).toBe(49760.76);
    expect(q.volumeUsd).toBeCloseTo(402661608.07, 2);
  });
  it("reads Gate", () => {
    const q = parseGateSpot([{ last: "49725", lowest_ask: "49725.1", highest_bid: "49725", quote_volume: "1200000" }], "BTC", at);
    expect(q.bid).toBe(49725);
    expect(q.ask).toBe(49725.1);
  });
  it("reads Kraken and converts base volume to dollars", () => {
    const q = parseKrakenSpot({ error: [], result: { XBTUSDT: { a: ["49765.1", "1", "1"], b: ["49742.2", "1", "1"], c: ["49792.5", "0.0002"], v: ["273.1", "297.58"] } } }, "BTC", at);
    expect(q.bid).toBe(49742.2);
    expect(q.ask).toBe(49765.1);
    expect(q.volumeUsd).toBeCloseTo(297.58 * 49792.5, 1);
  });
  it("marks Coinbase as USD and says so when it does not answer", () => {
    const q = parseCoinbaseSpot({ ask: "49744.14", bid: "49744.13", price: "49744.14", volume: "21290.7" }, "BTC", at);
    expect(q.quoteCcy).toBe("USD");
    expect(q.volumeUsd).toBeGreaterThan(0);
    const bad = parseCoinbaseSpot({ message: "not found" }, "BTC", at);
    expect(bad.error).toBeTruthy();
    expect(bad.bid).toBeNull();
  });
});

const quote = (venue: string, bid: number | null, ask: number | null, volumeUsd: number | null, quoteCcy: "USDT" | "USD" = "USDT"): SpotQuote =>
  ({ venue, symbol: "BTC", quoteCcy, bid, ask, last: ask, volumeUsd, at, error: null });

describe("comparison", () => {
  it("finds the best bid and ask among venues quoting the same currency and leaves the USD venue out", () => {
    const c = compareQuotes([
      quote("OKX", 100, 100.1, 5e8),
      quote("Gate", 100.4, 100.5, 2e8),
      quote("Coinbase", 100.6, 100.7, 1e8, "USD"),
    ], at);
    expect(c.bestBid).toEqual({ venue: "Gate", price: 100.4 });
    expect(c.bestAsk).toEqual({ venue: "OKX", price: 100.1 });
    expect(c.gapBps).toBeCloseTo(((100.4 - 100.1) / 100.1) * 10_000, 6);
    expect(c.excluded.join(" ")).toContain("Coinbase");
    expect(c.notes.join(" ")).toContain("quote another currency");
  });
  it("says there is no gap when the books overlap", () => {
    const c = compareQuotes([quote("OKX", 100, 100.2, 5e8), quote("Gate", 99.9, 100.05, 2e8)], at);
    expect(c.gapBps).toBeLessThan(0);
    expect(c.notes.join(" ")).toContain("No cross-venue gap");
  });
  it("reports the tightest venue spread and lists venues that failed", () => {
    const c = compareQuotes([
      quote("OKX", 100, 100.02, 5e8),
      quote("Gate", 100, 100.5, 2e8),
      { ...quote("Kraken", null, null, null), error: "no row" },
    ], at);
    expect(c.tightestBps).toBeCloseTo(((100.02 - 100) / 100.01) * 10_000, 4);
    expect(c.notes.join(" ")).toContain("Not answering: Kraken");
    expect(c.rows.find((r) => r.venue === "Kraken")!.error).toBe("no row");
  });
  it("handles a single venue and no venues at all", () => {
    expect(compareQuotes([], at).gapBps).toBeNull();
    const one = compareQuotes([quote("OKX", 100, 100.1, 5e8)], at);
    expect(one.bestBid?.venue).toBe("OKX");
    expect(one.bestAsk?.venue).toBe("OKX");
  });

  it("measures each venue against the median mid and flags a venue that sits far from it", () => {
    const c = compareQuotes([
      quote("OKX", 100, 100.2, 5e8),
      quote("Gate", 99.9, 100.05, 2e8),
      quote("Kraken", 100.1, 100.3, 1e8),
      // A venue quoting something other than this pair, or a stale ticker: plausible number, wrong market.
      quote("Bitget", 130, 130.2, 1e7),
    ], at);
    expect(c.median).not.toBeNull();
    const bitget = c.rows.find((r) => r.venue === "Bitget")!;
    expect(Math.abs(bitget.devBps!)).toBeGreaterThan(2000);
    const okx = c.rows.find((r) => r.venue === "OKX")!;
    expect(Math.abs(okx.devBps!)).toBeLessThan(200);
    expect(c.notes.some((n) => /Far from the median mid/.test(n) && /Bitget/.test(n))).toBe(true);
    // A venue that disagrees with the median must not set the headline gap: that would turn a bad feed into a
    // 2000 bps "opportunity".
    expect(c.bestBid?.venue).not.toBe("Bitget");
    expect(c.bestAsk?.venue).not.toBe("Bitget");
    expect(Math.abs(c.gapBps ?? 0)).toBeLessThan(200);
    expect(c.notes.some((n) => /Left out of the gap for sitting far from the median/.test(n))).toBe(true);
  });

  it("leaves the deviation empty for a venue in another currency or one that did not answer", () => {
    const c = compareQuotes([
      quote("OKX", 100, 100.2, 5e8),
      quote("Coinbase", 100, 100.1, 1e8, "USD"),
      { ...quote("Gate", null, null, null), error: "http 502" },
    ], at);
    expect(c.rows.find((r) => r.venue === "Coinbase")!.devBps).toBeNull();
    expect(c.rows.find((r) => r.venue === "Gate")!.devBps).toBeNull();
    expect(c.median).toBeCloseTo(100.1, 6);
  });
});
