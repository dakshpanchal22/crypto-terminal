import { describe, expect, it } from "vitest";
import { heikinAshi, vwap, rebasePct, cleanPair, isPair, parseTickers } from "./chartTools";
import { sanitizeWorkspace, sanitizeLists, sanitizePanels, sanitizeInd, upsertWorkspace, DEFAULT_PANELS, DEFAULT_IND } from "./workspace";
import { normalizeTheme } from "./theme";
import type { Candle } from "./types";

const c = (time: number, o: number, h: number, l: number, cl: number, volume = 1): Candle => ({ time, open: o, high: h, low: l, close: cl, volume });

describe("chart tools", () => {
  it("heikin-ashi follows the formula", () => {
    const ha = heikinAshi([c(1, 10, 12, 9, 11), c(2, 11, 13, 10, 12)]);
    expect(ha[0].close).toBe(10.5); expect(ha[0].open).toBe(10.5);
    expect(ha[1].open).toBe(10.5); expect(ha[1].close).toBe(11.5);
    expect(ha[1].high).toBe(13); expect(ha[1].low).toBe(10);
    expect(heikinAshi([])).toEqual([]);
  });
  it("vwap weights by volume and is NaN with no volume", () => {
    const v = vwap([c(1, 1, 1, 1, 1, 1), c(2, 3, 3, 3, 3, 3)]);
    expect(v[0]).toBe(1); expect(v[1]).toBe(2.5);
    expect(vwap([c(1, 1, 1, 1, 1, 0)])[0]).toBeNaN();
  });
  it("rebasePct uses the first shared time and ignores unshared candles", () => {
    const a = [c(1, 0, 0, 0, 100), c(2, 0, 0, 0, 110), c(3, 0, 0, 0, 121)];
    const b = [c(2, 0, 0, 0, 50), c(3, 0, 0, 0, 55)];
    const r = rebasePct(a, b);
    expect(r.a.map((p) => p.time)).toEqual([2, 3]);
    expect(r.a[0].value).toBe(0); expect(r.b[1].value).toBeCloseTo(10);
    expect(r.a[1].value).toBeCloseTo(10);
    expect(rebasePct(a, [c(9, 0, 0, 0, 1)])).toEqual({ a: [], b: [] });
  });
  it("pairs", () => {
    expect(cleanPair(" eth/usdt ")).toBe("ETHUSDT"); expect(isPair("ETHUSDT")).toBe(true); expect(isPair("eth")).toBe(false); expect(isPair("A".repeat(25))).toBe(false);
  });
  it("parses tickers and skips junk", () => {
    expect(parseTickers([{ symbol: "BTCUSDT", lastPrice: "100.5", priceChangePercent: "-1.2" }, { symbol: "X", lastPrice: "bad", priceChangePercent: "1" }, null])).toEqual({ BTCUSDT: { last: 100.5, changePct: -1.2 } });
    expect(parseTickers({})).toEqual({});
  });
});

describe("workspaces and storage shapes", () => {
  it("keeps up to three compare symbols and drops junk ones", () => {
    const w = sanitizeWorkspace({ name: "x", symbol: "BTCUSDT", interval: "5m", chartType: "candles", compare: ["ETHUSDT", "bad symbol", "SOLUSDT", "BNBUSDT", "XRPUSDT"], ind: {}, panels: {} })!;
    expect(w.compare).toEqual(["ETHUSDT", "SOLUSDT", "BNBUSDT"]);
    const none = sanitizeWorkspace({ name: "y", symbol: "BTCUSDT", interval: "5m", chartType: "candles", compare: "nope", ind: {}, panels: {} })!;
    expect(none.compare).toEqual([]);
  });
  it("sanitizes a workspace and rejects nameless ones", () => {
    expect(sanitizeWorkspace({ symbol: "BTCUSDT" })).toBeNull();
    expect(sanitizeWorkspace("x")).toBeNull();
    const w = sanitizeWorkspace({ name: " Swing ", symbol: "bad symbol", interval: "7m", chartType: "weird", compare: "ETHUSDT", ind: { rsi: true, ema20: "yes" }, panels: { paper: true } })!;
    expect(w.name).toBe("Swing"); expect(w.symbol).toBe("BTCUSDT"); expect(w.interval).toBe("5m"); expect(w.chartType).toBe("candles");
    expect(w.compare).toEqual(["ETHUSDT"]); expect(w.ind.rsi).toBe(true); expect(w.ind.ema20).toBe(DEFAULT_IND.ema20); expect(w.panels.paper).toBe(true);
  });
  it("Paper panel is hidden by default", () => { expect(DEFAULT_PANELS.paper).toBe(false); expect(sanitizePanels(undefined).paper).toBe(false); expect(sanitizeInd(null)).toEqual(DEFAULT_IND); });
  it("upsert replaces by name and sorts", () => {
    const base = sanitizeWorkspace({ name: "B" })!; const a = sanitizeWorkspace({ name: "A" })!;
    const l = upsertWorkspace(upsertWorkspace([base], a), { ...base, interval: "1h" });
    expect(l.map((x) => x.name)).toEqual(["A", "B"]); expect(l[1].interval).toBe("1h");
  });
  it("watchlists dedupe, validate and fall back", () => {
    expect(sanitizeLists({ Main: ["BTCUSDT", "BTCUSDT", "bad", 5] })).toEqual({ Main: ["BTCUSDT"] });
    expect(Object.keys(sanitizeLists("junk"))).toEqual(["Main"]);
    expect(Object.keys(sanitizeLists({}))).toEqual(["Main"]);
  });
  it("theme normalises", () => { expect(normalizeTheme("light")).toBe("light"); expect(normalizeTheme("x")).toBe("dark"); expect(normalizeTheme(null)).toBe("dark"); });
});
