import { describe, expect, it } from "vitest";
import { candlesUrl, parseKlines, streamUrl } from "./hosted";

describe("parseKlines", () => {
  it("converts rows and ms to seconds", () => {
    const c = parseKlines([[1700000000000, "100.0", "110.5", "95.25", "105.0", "12.5", 0]]);
    expect(c).toEqual([{ time: 1700000000, open: 100, high: 110.5, low: 95.25, close: 105, volume: 12.5 }]);
  });
  it("skips broken rows and non-arrays", () => {
    expect(parseKlines(["garbage", [], [1, 2], [1, "x", 1, 1, 1, 1]])).toEqual([]);
    expect(parseKlines(null)).toEqual([]);
    expect(parseKlines({})).toEqual([]);
  });
});

describe("urls", () => {
  it("stream has every stream type for every symbol", () => {
    const u = streamUrl(["BTCUSDT", "ETHUSDT"]);
    expect(u.startsWith("wss://data-stream.binance.vision/stream?streams=")).toBe(true);
    for (const s of ["btcusdt", "ethusdt"]) for (const k of ["miniTicker", "trade", "depth20@1000ms"]) expect(u).toContain(`${s}@${k}`);
  });
  it("candles url validates input and clamps limit", () => {
    expect(candlesUrl("BTCUSDT", "5m", 5000)).toContain("limit=1000");
    expect(candlesUrl("BTCUSDT", "5m", 0)).toContain("limit=1");
    expect(() => candlesUrl("btc usdt&x=1", "5m", 10)).toThrow();
    expect(() => candlesUrl("BTCUSDT", "7m", 10)).toThrow();
  });
});
