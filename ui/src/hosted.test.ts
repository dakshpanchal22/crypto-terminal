import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { candlesUrl, fetchCandles, parseKlines, streamUrl } from "./hosted";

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

describe("fetchCandles", () => {
  const realFetch = globalThis.fetch;
  const realDebug = console.debug;
  beforeEach(() => { console.debug = () => {}; });
  afterEach(() => { globalThis.fetch = realFetch; console.debug = realDebug; });

  it("fails instead of hanging when the request never settles", async () => {
    globalThis.fetch = ((_u: string, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
      })) as typeof fetch;
    await expect(fetchCandles("BTCUSDT", "5m", 10, 40)).rejects.toThrow(/no candles came back within/);
  });

  it("returns the parsed rows when the request settles in time", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(new Response(JSON.stringify([[1700000000000, "1", "2", "0.5", "1.5", "9"]]), { status: 200 }))) as typeof fetch;
    // 3m is not an engine interval, so this goes through the Binance parse path
    const rows = await fetchCandles("BTCUSDT", "3m", 10, 500);
    expect(rows).toHaveLength(1);
    expect(rows[0].close).toBe(1.5);
  });

  it("still reports an http failure as itself", async () => {
    globalThis.fetch = (() => Promise.resolve(new Response("nope", { status: 429 }))) as typeof fetch;
    await expect(fetchCandles("BTCUSDT", "5m", 10, 500)).rejects.toThrow(/429/);
  });
});
