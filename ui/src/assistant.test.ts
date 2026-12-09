import { describe, expect, it } from "vitest";
import { buildContext } from "./assistant";

const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ time: 1_700_000_000 + i * 3600, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 10 }));

describe("assistant context", () => {
  it("states only what the data holds", () => {
    const t = buildContext({ symbol: "BTCUSDT", interval: "1h", candles: mk(120), signal: null, lastPrice: 123.45 });
    expect(t).toContain("BTCUSDT"); expect(t).toContain("123.45"); expect(t).toContain("RSI(14)"); expect(t).toContain("EMA50");
  });
  it("says when there are no candles and skips indicators", () => {
    const t = buildContext({ symbol: "ETHUSDT", interval: "5m", candles: [], signal: null, lastPrice: null });
    expect(t).toContain("No candles are loaded."); expect(t).not.toContain("RSI");
  });
  it("skips indicators with too little data", () => { expect(buildContext({ symbol: "X", interval: "1d", candles: mk(10), signal: null, lastPrice: null })).not.toContain("EMA50"); });
});
