import { describe, expect, it } from "vitest";
import { VENUES, compareQuotes, parseBinanceSpot, parseBitgetSpot, parseBybitSpot, parseCoinbaseSpot, parseGateSpot, parseKrakenSpot, parseMexcSpot, parseOkxSpot, type SpotQuote } from "./spotVenues";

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
  it("reads Binance spot through its data mirror", () => {
    const q = parseBinanceSpot({ symbol: "BTCUSDT", bidPrice: "48268.37000000", askPrice: "48268.38000000", lastPrice: "48268.38000000", quoteVolume: "2172414978.33146020" }, "BTC", at);
    expect(q.venue).toBe("Binance");
    expect(q.bid).toBe(48268.37);
    expect(q.ask).toBe(48268.38);
    expect(q.volumeUsd).toBeCloseTo(2172414978.33, 2);
    expect(q.error).toBeNull();
  });
  it("reads Bybit spot, and reports the venue's own message when it answers with none", () => {
    const q = parseBybitSpot({ retCode: 0, result: { category: "spot", list: [{ symbol: "BTCUSDT", bid1Price: "49760.7", ask1Price: "49760.8", lastPrice: "49760.76", turnover24h: "402661608.07" }] } }, "BTC", at);
    expect(q.bid).toBe(49760.7);
    expect(q.volumeUsd).toBeCloseTo(402661608.07, 2);
    const bad = parseBybitSpot({ retCode: 10001, retMsg: "params error" }, "BTC", at);
    expect(bad.error).toBe("venue said: params error");
    expect(bad.bid).toBeNull();
  });
  it("reads MEXC spot and reports a missing row as an error rather than a zero", () => {
    const q = parseMexcSpot({ symbol: "BTCUSDT", bidPrice: "49744.13", askPrice: "49744.14", lastPrice: "49744.14", quoteVolume: "180000000.5" }, "BTC", at);
    expect(q.ask).toBe(49744.14);
    expect(q.volumeUsd).toBeCloseTo(180000000.5, 1);
    const bad = parseMexcSpot({ msg: "Invalid symbol" }, "BTC", at);
    expect(bad.error).toBe("venue said: Invalid symbol");
    expect(bad.last).toBeNull();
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
    expect(c.refused).toEqual([{ venue: "Kraken", reason: "no row" }]);
    expect(c.notes.join(" ")).not.toContain("Not answering");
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

describe("the answering list is derived, not written down", () => {
  it("splits the refresh into who answered and what the rest said", () => {
    const c = compareQuotes([
      quote("Binance", 100, 100.1, 9e8),
      quote("OKX", 100, 100.2, 5e8),
      { ...quote("Bybit", null, null, null), error: "Failed to fetch" },
      { ...quote("MEXC", null, null, null), error: "Failed to fetch" },
    ], at);
    expect(c.answered).toEqual(["Binance", "OKX"]);
    expect(c.refused).toEqual([
      { venue: "Bybit", reason: "Failed to fetch" },
      { venue: "MEXC", reason: "Failed to fetch" },
    ]);
    // The sentence can never claim a venue is refused while its row shows a live quote: both come from this array.
    expect(c.answered).not.toContain("Bybit");
  });
  it("keeps a venue in the probe list even when it has never answered", () => {
    const ids = VENUES.map((v) => v.id);
    expect(ids).toContain("binance");
    expect(ids).toContain("bybit");
    expect(ids).toContain("mexc");
    expect(new Set(ids).size).toBe(ids.length);
  });
});
