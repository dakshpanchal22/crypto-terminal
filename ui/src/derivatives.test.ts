// Tests for the derivatives module. Parsers get real sample payloads captured
// from the venues' public APIs, so a venue changing its format fails loudly.

import { describe, expect, it } from "vitest";
import {
  annualizeFunding, formatOi, fundingSpread, fundingTone,
  parseBinance, parseBinanceOi, parseBitgetFunding, parseBitgetOi,
  parseBitgetMark, parseBybit, parseOkxFunding, parseOkxMark, parseOkxOi, VenueRow,
} from "./derivatives";

function row(venue: string): VenueRow {
  return { venue, fundingRate: null, intervalHours: 8, nextFundingTime: null, openInterestBase: null, openInterestUsd: null, markPrice: null, error: null };
}

describe("parsers", () => {
  it("parses Binance premium index and open interest", () => {
    let r = parseBinance({ symbol: "BTCUSDT", markPrice: "47800.5", lastFundingRate: "0.0001", nextFundingTime: 1796659200000 }, row("Binance"));
    expect(r.fundingRate).toBeCloseTo(0.0001);
    expect(r.markPrice).toBeCloseTo(47800.5);
    expect(r.nextFundingTime).toBe(1796659200000);
    r = parseBinanceOi({ symbol: "BTCUSDT", openInterest: "51234.56", time: 1 }, r);
    expect(r.openInterestBase).toBeCloseTo(51234.56);
  });

  it("parses OKX funding rate and open interest", () => {
    let r = parseOkxFunding({ code: "0", data: [{ fundingRate: "-0.0000875", fundingTime: "1796659200000" }] }, row("OKX"));
    expect(r.fundingRate).toBeCloseTo(-0.0000875);
    expect(r.nextFundingTime).toBe(1796659200000);
    r = parseOkxOi({ code: "0", data: [{ oi: "3456697.9", oiCcy: "34566.97", oiUsd: "1647538276.03" }] }, r);
    expect(r.openInterestBase).toBeCloseTo(34566.97);
    expect(r.openInterestUsd).toBeCloseTo(1647538276.03);
  });

  it("parses Bitget funding (with its own interval) and open interest", () => {
    let r = parseBitgetFunding({ code: "00000", data: [{ fundingRate: "-0.000103", fundingRateInterval: "8", nextUpdate: "1796659200000" }] }, row("Bitget"));
    expect(r.fundingRate).toBeCloseTo(-0.000103);
    expect(r.intervalHours).toBe(8);
    r = parseBitgetOi({ code: "00000", data: { openInterestList: [{ symbol: "BTCUSDT", size: "36747.23" }] } }, r);
    expect(r.openInterestBase).toBeCloseTo(36747.23);
  });

  it("parses Bybit linear ticker", () => {
    const r = parseBybit({ result: { list: [{ fundingRate: "0.0001", nextFundingTime: "1796659200000", openInterest: "40000", markPrice: "47900" }] } }, row("Bybit"));
    expect(r.fundingRate).toBeCloseTo(0.0001);
    expect(r.openInterestBase).toBeCloseTo(40000);
    expect(r.markPrice).toBeCloseTo(47900);
  });

  it("parses OKX mark price from its own endpoint", () => {
    // real shape: the funding-rate endpoint carries no price, so this is a second call
    const r = parseOkxMark({ code: "0", msg: "", data: [{ instType: "SWAP", instId: "BTC-USDT-SWAP", markPx: "47850.2", ts: "1796659200000" }] }, row("OKX"));
    expect(r.markPrice).toBeCloseTo(47850.2);
    expect(r.fundingRate).toBeNull(); // a mark read must not invent a funding rate
  });

  it("parses Bitget mark price from its ticker", () => {
    const r = parseBitgetMark({ code: "00000", msg: "success", requestTime: 1796659200000, data: [{ symbol: "BTCUSDT", lastPr: "47840", askPr: "47841", bidPr: "47839", markPrice: "47845.5", indexPrice: "47844.1", ts: "1796659200000" }] }, row("Bitget"));
    expect(r.markPrice).toBeCloseTo(47845.5);
    expect(r.fundingRate).toBeNull();
  });

  it("leaves a mark price null when the payload has none, rather than guessing", () => {
    expect(parseOkxMark({ code: "0", data: [{ instId: "BTC-USDT-SWAP" }] }, row("OKX")).markPrice).toBeNull();
    expect(parseBitgetMark({ code: "00000", data: [{ symbol: "BTCUSDT", lastPr: "47840" }] }, row("Bitget")).markPrice).toBeNull();
    expect(parseOkxMark({ code: "0", data: [] }, row("OKX")).markPrice).toBeNull();
  });

  it("leaves fields null on a malformed payload instead of crashing", () => {
    expect(parseOkxFunding({ code: "1" }, row("OKX")).fundingRate).toBeNull();
    expect(parseBybit({}, row("Bybit")).fundingRate).toBeNull();
  });
});

describe("helpers", () => {
  it("annualizes funding across 8h intervals", () => {
    expect(annualizeFunding(0.0001, 8)).toBeCloseTo(0.1095); // 10.95% a year
    expect(annualizeFunding(0.0001, 4)).toBeCloseTo(0.219);
  });

  it("explains funding in plain words", () => {
    expect(fundingTone(0.0001)).toMatch(/positive/);
    expect(fundingTone(-0.001)).toMatch(/crowded short/);
    expect(fundingTone(0)).toMatch(/balanced/);
  });

  it("computes the cross-venue funding spread", () => {
    const a = { ...row("A"), fundingRate: 0.0001 };
    const b = { ...row("B"), fundingRate: -0.0002 };
    expect(fundingSpread([a, b, row("C")])).toBeCloseTo(0.0003);
    expect(fundingSpread([a])).toBeNull();
  });

  it("formats open interest with suffixes", () => {
    expect(formatOi(36747.23)).toBe("36.7K");
    expect(formatOi(2500000)).toBe("2.50M");
    expect(formatOi(null)).toBe("-");
  });
});
