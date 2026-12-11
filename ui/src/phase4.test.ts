import { describe, expect, it } from "vitest";
import { parseExpiry, parseOptions, expiries, chainFor, putCallRatio, maxPain, atmIv, termStructure, skew10, skew25, dvolStats, itmSide, parseFutures, parseDvol, parseFundingHist } from "./options";
import { parseRoute } from "./router";

const row = (name: string, o: Record<string, unknown> = {}) => ({ instrument_name: name, mark_iv: 50, bid_price: 0.01, ask_price: 0.02, mark_price: 0.015, open_interest: 10, volume: 1, underlying_price: 100000, ...o });
const payload = { result: [row("BTC-9DEC26-90000-C", { open_interest: 5 }), row("BTC-9DEC26-90000-P", { open_interest: 1 }), row("BTC-9DEC26-100000-C", { open_interest: 2 }), row("BTC-9DEC26-100000-P", { open_interest: 2 }), row("BTC-9DEC26-110000-C", { open_interest: 1 }), row("BTC-9DEC26-110000-P", { open_interest: 6 }), row("BAD"), row("BTC-XX-1-C"), row("BTC-9DEC26-x-C")] };

describe("options", () => {
  it("parses expiry at 08:00 UTC and rejects junk", () => {
    expect(parseExpiry("9DEC26")).toBe(Date.UTC(2026, 11, 9, 8));
    expect(parseExpiry("29JAN27")).toBe(Date.UTC(2027, 0, 29, 8));
    expect(parseExpiry("PERPETUAL")).toBeNull();
    expect(parseExpiry("9XYZ26")).toBeNull();
  });
  it("parses options, skips malformed rows, converts to USD", () => {
    const o = parseOptions(payload);
    expect(o.length).toBe(6);
    expect(o[0].markUsd).toBeCloseTo(1500); expect(o[0].bid).toBeCloseTo(1000);
    expect(parseOptions(null)).toEqual([]);
    expect(parseOptions({ result: [row("BTC-9DEC26-90000-C", { mark_iv: null })] })[0].markIv).toBeNull();
  });
  it("builds chain, put/call ratio, max pain", () => {
    const o = parseOptions(payload);
    expect(expiries(o).map((e) => e.tag)).toEqual(["9DEC26"]);
    const ch = chainFor(o, "9DEC26");
    expect(ch.map((s) => s.strike)).toEqual([90000, 100000, 110000]);
    expect(putCallRatio(o)).toBeCloseTo(9 / 8);
    expect(putCallRatio([])).toBeNull();
    // payouts: K=90000 -> calls 0, puts 2*10000+6*20000=140000; K=100000 -> calls 5*10000=50000, puts 6*10000=60000 => 110000; K=110000 -> calls 5*20000+2*10000=120000
    expect(maxPain(ch)).toBe(100000);
    expect(maxPain([])).toBeNull();
  });
  it("atm iv, skew and term structure", () => {
    const o = parseOptions(payload);
    const ch = chainFor(o, "9DEC26");
    expect(atmIv(ch, 100000)).toBe(50);
    expect(atmIv(ch, null)).toBeNull();
    expect(skew10(ch, 100000)).toBe(0);
    expect(skew10(ch, null)).toBeNull();
    const t = termStructure(o, Date.UTC(2026, 11, 8, 8));
    expect(t.length).toBe(1); expect(t[0].days).toBeCloseTo(1); expect(t[0].maxPain).toBe(100000);
    expect(termStructure(o, Date.UTC(2026, 11, 10)).length).toBe(0);
  });
  it("parses futures with annualised basis and perp without one", () => {
    const now = Date.UTC(2026, 11, 8, 8);
    const f = parseFutures({ result: [{ instrument_name: "BTC-PERPETUAL", mark_price: 100, estimated_delivery_price: 100, open_interest: 5 }, { instrument_name: "BTC-8JAN27", mark_price: 102, estimated_delivery_price: 100, open_interest: 9, volume_usd: 3 }, { instrument_name: "BTC-BAD", mark_price: 1, estimated_delivery_price: 1 }, { instrument_name: "BTC-8JAN27", mark_price: 1, estimated_delivery_price: 0 }] }, now);
    expect(f.length).toBe(2);
    expect(f[0].name).toBe("BTC-PERPETUAL"); expect(f[0].basisApr).toBeNull();
    expect(f[1].basisPct).toBeCloseTo(2); expect(f[1].days).toBeCloseTo(31); expect(f[1].basisApr).toBeCloseTo(2 * 365 / 31);
  });
  it("parses dvol and funding history defensively", () => {
    expect(parseDvol({ result: { data: [[1, 1, 1, 1, 55], ["x"], [2, 1, 1, 1, 60]] } })).toEqual([{ t: 1, v: 55 }, { t: 2, v: 60 }]);
    expect(parseDvol({ result: [] })).toEqual([]);
    expect(parseFundingHist({ result: [{ timestamp: 1, interest_8h: 0.0001 }, { timestamp: 2 }] })).toEqual([{ t: 1, rate8h: 0.0001 }]);
    expect(parseFundingHist(null)).toEqual([]);
  });
  it("routes options", () => { expect(parseRoute("#/options")).toEqual({ view: "options" }); });
});

import { normCdf, bsGreeks, smilePoints } from "./options";
describe("greeks and smile", () => {
  it("normal cdf matches known values", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6); expect(normCdf(1.96)).toBeCloseTo(0.975, 3); expect(normCdf(-1)).toBeCloseTo(0.158655, 5);
  });
  it("ATM greeks match Black-Scholes closed form", () => {
    // S=K=100, 365 days, 20% vol, r=0: d1=0.1, delta=N(0.1)=0.5398, gamma=phi(0.1)/(100*0.2)=0.019848, vega=100*phi(0.1)/100=0.39695
    const c = bsGreeks(100, 100, 365, 20, "C")!, p = bsGreeks(100, 100, 365, 20, "P")!;
    expect(c.delta).toBeCloseTo(0.5398, 3); expect(p.delta).toBeCloseTo(-0.4602, 3);
    expect(c.gamma).toBeCloseTo(0.019848, 4); expect(c.vegaPer1).toBeCloseTo(0.39695, 4);
    expect(c.thetaPerDay).toBeCloseTo(-(100 * 0.396953 * 0.2) / 2 / 365, 4);
    expect(c.delta - p.delta).toBeCloseTo(1, 9);
  });
  it("refuses meaningless inputs", () => {
    expect(bsGreeks(100, 100, 0.1, 20, "C")).toBeNull(); expect(bsGreeks(100, 100, 30, 0, "C")).toBeNull(); expect(bsGreeks(0, 100, 30, 20, "C")).toBeNull();
  });
  it("smile skips strikes with a one-sided quote", () => {
    const o = parseOptions({ result: [
      row("BTC-9DEC26-95000-P", { mark_iv: 70, bid_price: 0 }),
      row("BTC-9DEC26-90000-P", { mark_iv: 60, bid_price: null }),
      row("BTC-9DEC26-105000-C", { mark_iv: 55 }),
    ] });
    expect(smilePoints(chainFor(o, "9DEC26"), 100000)).toEqual([{ strike: 105000, iv: 55 }]);
  });
  it("25-delta risk reversal picks the nearest 25-delta wings", () => {
    const o = parseOptions({ result: [
      row("BTC-9DEC26-90000-P", { mark_iv: 65 }), row("BTC-9DEC26-90000-C", { mark_iv: 65 }),
      row("BTC-9DEC26-100000-P", { mark_iv: 50 }), row("BTC-9DEC26-100000-C", { mark_iv: 50 }),
      row("BTC-9DEC26-110000-C", { mark_iv: 55 }), row("BTC-9DEC26-110000-P", { mark_iv: 55 }),
    ] });
    const ch = chainFor(o, "9DEC26");
    const s = skew25(ch, 100000, 30);
    expect(s.putStrike).toBe(90000); expect(s.callStrike).toBe(110000);
    expect(s.rr).toBeCloseTo(-10, 6);
    expect(s.butterfly).toBeCloseTo((65 + 55) / 2 - 50, 6);
    expect(skew25(ch, null, 30).rr).toBeNull();
    expect(skew25(ch, 100000, 0).rr).toBeNull();
  });
  it("volatility index percentile needs a real year of closes", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ t: i, v: i + 1 }));
    const s = dvolStats(many);
    expect(s.last).toBe(100); expect(s.points).toBe(100); expect(s.percentile).toBe(99);
    expect(s.low).toBe(1); expect(s.high).toBe(100);
    const few = dvolStats([{ t: 0, v: 40 }, { t: 1, v: 44 }]);
    expect(few.last).toBe(44); expect(few.percentile).toBeNull(); expect(few.low).toBeNull();
    expect(dvolStats([])).toEqual({ last: null, percentile: null, low: null, high: null, points: 0 });
  });
  it("smile uses OTM options inside the band", () => {
    const o = parseOptions({ result: [row("BTC-9DEC26-90000-C", { mark_iv: 99 }), row("BTC-9DEC26-90000-P", { mark_iv: 60 }), row("BTC-9DEC26-110000-C", { mark_iv: 55 }), row("BTC-9DEC26-110000-P", { mark_iv: 99 }), row("BTC-9DEC26-200000-C", { mark_iv: 70 })] });
    expect(smilePoints(chainFor(o, "9DEC26"), 100000)).toEqual([{ strike: 90000, iv: 60 }, { strike: 110000, iv: 55 }]);
    expect(smilePoints([], null)).toEqual([]);
  });
});

import { SOURCES } from "./sources";
import { TABS } from "./tabs";
describe("sources table", () => {
  it("covers every tab in the nav, so the table cannot drift from the site", () => {
    // TABS is the single list the nav renders from, so this compares the coverage table with the real nav.
    expect(TABS.length).toBe(13);
    expect(new Set(SOURCES.map((r) => r.key))).toEqual(new Set(TABS.map((t) => t.key)));
    for (const r of SOURCES) { expect(r.limits.length).toBeGreaterThan(10); expect(r.source.length).toBeGreaterThan(3); }
    // and in the same order as the nav, so the table reads like the site
    const order = SOURCES.map((r) => r.key).filter((k, i, a) => a.indexOf(k) === i);
    expect(order).toEqual(TABS.map((t) => t.key));
  });
  it("every tab has a route of its own", () => {
    for (const t of TABS) expect(parseRoute(t.href).view).toBe(t.views[0]);
    expect(new Set(TABS.map((t) => t.views[0])).size).toBe(13);
  });
});

describe("in-the-money side", () => {
  it("marks the side whose IV is a model output", () => {
    expect(itmSide(90000, 100000)).toBe("call");
    expect(itmSide(110000, 100000)).toBe("put");
    expect(itmSide(100000, 100000)).toBeNull();
    expect(itmSide(90000, null)).toBeNull();
    expect(itmSide(0, 100000)).toBeNull();
  });
});
