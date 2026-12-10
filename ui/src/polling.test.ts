import { describe, expect, it } from "vitest";
import { BARS_ONLY_REFRESH_MS, candleRefreshMs, CHART_REFRESH_MS } from "./polling";

describe("candle refresh cadence", () => {
  it("keeps the chart's own 20-second read while the chart is the visible tab", () => {
    expect(candleRefreshMs("chart", true)).toBe(CHART_REFRESH_MS);
    expect(candleRefreshMs("chart", false)).toBe(CHART_REFRESH_MS);
  });

  it("drops to a minute on a hidden chart while a panel still reads the bars", () => {
    expect(candleRefreshMs("backtest", true)).toBe(BARS_ONLY_REFRESH_MS);
    expect(candleRefreshMs("cloud", true)).toBe(BARS_ONLY_REFRESH_MS);
    expect(candleRefreshMs("ai", true)).toBe(BARS_ONLY_REFRESH_MS);
  });

  it("stops entirely when no visible panel reads the bars", () => {
    expect(candleRefreshMs("backtest", false)).toBeNull();
    expect(candleRefreshMs("cloud", false)).toBeNull();
    expect(candleRefreshMs("ai", false)).toBeNull();
  });

  it("gives a chart behind a section page the slow read, never the fast one", () => {
    expect(candleRefreshMs("chart", true, false)).toBe(BARS_ONLY_REFRESH_MS);
    expect(candleRefreshMs("chart", false, false)).toBeNull();
  });

  it("never gives a hidden chart the 20-second cadence", () => {
    for (const tab of ["backtest", "cloud", "ai"] as const) {
      expect(candleRefreshMs(tab, true)).not.toBe(CHART_REFRESH_MS);
    }
  });

  it("is slower, not faster, every time the chart stops being visible", () => {
    const visible = candleRefreshMs("chart", true) as number;
    for (const tab of ["backtest", "cloud", "ai"] as const) {
      const hidden = candleRefreshMs(tab, true) as number;
      expect(hidden).toBeGreaterThan(visible);
    }
  });
});
