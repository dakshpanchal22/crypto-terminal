import { describe, expect, it } from "vitest";
import { parseOkxFunding as parseFuturesOkxFunding } from "./derivatives";
import { annualizeFunding, countdown, fetchFundingOi, fundingSpread, parseBitgetHistory, parseBitgetOi, parseBitgetTicker, parseGeckoRows, parseOkxFunding, parseOkxHistory, parseOkxOi, parseStoredDeriv, storedHistoryNote, type FundingVenue } from "./derivdata";

const futuresRow = (venue: string) => ({ venue, fundingRate: null, intervalHours: 8, nextFundingTime: null, openInterestBase: null, openInterestUsd: null, markPrice: null, error: null });
const mk = (venue: string, funding: number | null): FundingVenue => ({ venue, source: "aggregate", funding, intervalHours: 8, nextFunding: null, oiCcy: null, oiUsd: null, mark: null, history: [], error: null });

describe("funding maths", () => {
  it("annualises an 8h rate and refuses a zero interval", () => {
    expect(annualizeFunding(0.0001)).toBeCloseTo(0.1095, 6);
    expect(annualizeFunding(0.0001, 0)).toBe(0);
    expect(annualizeFunding(0.0001, 4)).toBeCloseTo(0.219, 6);
  });
  it("counts down to the next payment", () => {
    const now = 1_000_000;
    expect(countdown(now + 3 * 3600_000 + 12 * 60_000, now)).toBe("3h 12m");
    expect(countdown(now + 25 * 60_000, now)).toBe("25m");
    expect(countdown(now - 1, now)).toBe("now");
    expect(countdown(null, now)).toBe("-");
  });
});

describe("parsers on real payload shapes", () => {
  it("reads OKX funding, history, open interest and mark", () => {
    const r = parseOkxFunding({ data: [{ fundingRate: "0.0000123", nextFundingTime: "1796840000000", fundingTime: "1796810000000" }] }, mk("OKX", null));
    expect(r.funding).toBeCloseTo(0.0000123, 12);
    // fundingTime is the next settlement; nextFundingTime is the one after it. Counting to the wrong one put the
    // F1 clock eight hours late while the Futures page showed the right one for the same venue.
    expect(r.nextFunding).toBe(1796810000000);
    expect(r.intervalHours).toBeCloseTo(30000000 / 3600000, 9);
    expect(parseOkxHistory({ data: [{ fundingRate: "0.0003" }, { fundingRate: "-0.0001" }] })).toEqual([-0.0001, 0.0003]);
    const oi = parseOkxOi({ data: [{ oiCcy: "32334.4", oiUsd: "1571772689.4" }] }, r);
    expect(oi.oiCcy).toBeCloseTo(32334.4, 6); expect(oi.oiUsd).toBeCloseTo(1571772689.4, 2);
  });
  it("agrees with the futures page on when OKX settles, from the same feed", () => {
    const payload = { data: [{ fundingRate: "0.0000123", fundingTime: "1796810000000", nextFundingTime: "1796840000000" }] };
    const terminal = parseOkxFunding(payload, mk("OKX", null));
    const futures = parseFuturesOkxFunding(payload, futuresRow("OKX"));
    expect(terminal.nextFunding).toBe(futures.nextFundingTime);
    expect(countdown(terminal.nextFunding, 1796790000000)).toBe("5h 33m");
  });
  it("reads Bitget ticker, open interest and history", () => {
    const r = parseBitgetTicker({ data: [{ lastPr: "48602.3", fundingRate: "0.0001", nextFundingTime: "1796840000000" }] }, mk("Bitget", null));
    expect(r.mark).toBeCloseTo(48602.3, 6); expect(r.funding).toBeCloseTo(0.0001, 12);
    expect(parseBitgetOi({ data: { openInterestList: [{ size: "36846.28" }] } }, r).oiCcy).toBeCloseTo(36846.28, 6);
    expect(parseBitgetHistory({ data: [{ fundingRate: "0.0002" }, { fundingRate: "0.0003" }] })).toEqual([0.0003, 0.0002]);
  });
  it("turns CoinGecko percent funding into a fraction and keeps the USDT perp per venue", () => {
    const rows = parseGeckoRows([
      { market: "Binance (Futures)", symbol: "BTCUSDT", contract_type: "perpetual", funding_rate: 0.001689, open_interest: 5374908629.89, price: "48523.97" },
      { market: "Binance (Futures)", symbol: "BTCUSDC", contract_type: "perpetual", funding_rate: -0.005, open_interest: 1489597946.4, price: "48500" },
      { market: "Bybit (Futures)", symbol: "BTCUSDT", contract_type: "perpetual", funding_rate: 0.000851, open_interest: 1674732807.5, price: "48510" },
      { market: "Some Spot", symbol: "BTCUSDT", contract_type: "spot", funding_rate: 1, open_interest: 1, price: "1" },
      { market: "Other (Futures)", symbol: "ETHUSDT", contract_type: "perpetual", funding_rate: 1, open_interest: 1, price: "1" },
    ], "BTC");
    expect(rows.map((r) => r.venue)).toEqual(["Binance", "Bybit"]); // biggest open interest first
    expect(rows[0].funding).toBeCloseTo(0.00001689, 12); expect(rows[0].oiUsd).toBeCloseTo(5374908629.89, 2); expect(rows[0].source).toBe("aggregate");
  });
  it("reports the funding spread between the highest and lowest venue", () => {
    const s = fundingSpread([mk("A", 0.0003), mk("B", -0.0001), mk("C", null)])!;
    expect(s.high.venue).toBe("A"); expect(s.low.venue).toBe("B"); expect(s.spread).toBeCloseTo(0.0004, 12);
    expect(fundingSpread([mk("A", 0.1)])).toBeNull();
  });
  it("survives junk payloads without inventing numbers", () => {
    expect(parseOkxHistory(null)).toEqual([]); expect(parseOkxHistory({ data: "x" })).toEqual([]);
    expect(parseGeckoRows({ not: "an array" }, "BTC")).toEqual([]);
    expect(parseOkxFunding({}, mk("OKX", null)).funding).toBeNull();
  });
  it("fetchFundingOi is exported for the panel", () => { expect(typeof fetchFundingOi).toBe("function"); });
});

describe("stored collector history", () => {
  const payload = {
    coin: "BTC", hours: 24,
    venues: [{
      venue: "OKX", src: "okx", samples: 3,
      last: { ts: 1796820900, funding: -0.0000101, oi_usd: 1594680259.55, oi_ccy: 32163.0, mark: null },
      oi_usd_change: { h1: null, h4: { from: 1500000000, to: 1594680259.55, pct: 6.31, at: 1796800000 }, h24: null },
      funding_change: { h1: null, h4: null, h24: null },
    }],
  };
  it("reads the collector payload and keeps empty windows null", () => {
    const d = parseStoredDeriv(payload);
    expect(d.coin).toBe("BTC"); expect(d.venues).toHaveLength(1);
    const v = d.venues[0];
    expect(v.samples).toBe(3); expect(v.oiUsd).toBeCloseTo(1594680259.55, 2); expect(v.mark).toBeNull();
    expect(v.oiUsdChange.h1).toBeNull(); expect(v.oiUsdChange.h24).toBeNull();
    expect(v.oiUsdChange.h4?.pct).toBeCloseTo(6.31, 6);
    expect(v.fundingChange.h4).toBeNull();
  });
  it("sorts by open interest and drops rows with no venue name", () => {
    const d = parseStoredDeriv({ coin: "ETH", venues: [
      { venue: "Small", last: { oi_usd: 10 } }, { venue: "Big", last: { oi_usd: 99 } }, { last: { oi_usd: 50 } },
    ] });
    expect(d.venues.map((v) => v.venue)).toEqual(["Big", "Small"]);
  });
  it("survives junk and reports the collector's own error", () => {
    expect(parseStoredDeriv(null).venues).toEqual([]);
    expect(parseStoredDeriv({ venues: "x" }).venues).toEqual([]);
    expect(parseStoredDeriv({ error: "deriv table not created yet" }).error).toBe("deriv table not created yet");
    const c = parseStoredDeriv({ venues: [{ venue: "V", last: { funding: "abc" }, oi_usd_change: { h1: { from: "x" } } }] }).venues[0];
    expect(c.funding).toBeNull(); expect(c.oiUsdChange.h1).toBeNull();
  });
});

describe("stored history failures are worded for a visitor", () => {
  it("never prints the server's own table name", () => {
    const note = storedHistoryNote("deriv table not created yet");
    expect(note).not.toContain("deriv");
    expect(note).not.toContain("table not created");
    expect(note).toContain("not available yet");
    expect(note).toContain("live table above is unaffected");
  });
  it("says a timeout was a timeout and keeps unknown errors vague", () => {
    expect(storedHistoryNote("no answer before the timeout")).toContain("did not answer in time");
    const unknown = storedHistoryNote("boom");
    expect(unknown).toContain("could not be read just now");
    expect(unknown).not.toContain("boom");
  });
});
