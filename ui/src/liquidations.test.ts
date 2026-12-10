import { describe, expect, it } from "vitest";
import { formatUsd, Liq, parseGate, parseOkx, summarize, tone } from "./liquidations";

describe("parsers", () => {
  it("parses OKX liquidations using contract value", () => {
    const j = { data: [{ details: [
      { bkPx: "47634.6", posSide: "long", side: "sell", sz: "1.84", ts: "1796712333603" },
      { bkPx: "47621.4", posSide: "short", side: "buy", sz: "5.96", ts: "1796712322557" },
    ] }] };
    const l = parseOkx(j, 0.01);
    expect(l.length).toBe(2);
    expect(l[0].side).toBe("long");
    expect(l[0].usd).toBeCloseTo(1.84 * 0.01 * 47634.6);
    expect(l[1].side).toBe("short");
  });
  it("parses Gate liquidations: positive size is a long", () => {
    const l = parseGate([
      { size: "168", fill_price: "47464.4", time: 1796710223 },
      { size: "-1619", fill_price: "47602.2", time: 1796711202 },
    ], 0.0001);
    expect(l[0].side).toBe("long");
    expect(l[1].side).toBe("short");
    expect(l[1].usd).toBeCloseTo(1619 * 0.0001 * 47602.2);
    expect(l[0].time).toBe(1796710223000);
  });
  it("survives junk payloads", () => {
    expect(parseOkx({}, 1)).toEqual([]);
    expect(parseGate({} as any, 1)).toEqual([]);
    expect(parseOkx({ data: [{ details: [{ bkPx: "x", sz: "1" }] }] }, 1)).toEqual([]);
  });
});

describe("summary", () => {
  const mk = (side: "long" | "short", usd: number, time: number): Liq => ({ venue: "OKX", time, price: 100, usd, side });
  it("sums by side inside the window and finds the biggest", () => {
    const s = summarize([mk("long", 100, 1000), mk("short", 50, 2000), mk("long", 900, 10)], 500);
    expect(s.longUsd).toBe(100);
    expect(s.shortUsd).toBe(50);
    expect(s.count).toBe(2);
    expect(s.biggest?.usd).toBe(100);
  });
  it("describes the imbalance", () => {
    expect(tone(summarize([], 0))).toMatch(/No liquidations/);
    expect(tone(summarize([mk("long", 90, 1), mk("short", 10, 1)], 0))).toMatch(/flush down/);
    expect(tone(summarize([mk("long", 10, 1), mk("short", 90, 1)], 0))).toMatch(/squeeze up/);
    expect(tone(summarize([mk("long", 50, 1), mk("short", 50, 1)], 0))).toMatch(/equally/);
  });
  it("formats dollars", () => {
    expect(formatUsd(2500000)).toBe("$2.50M");
    expect(formatUsd(1500)).toBe("$1.5K");
    expect(formatUsd(40)).toBe("$40");
  });
});

import { cascade, cascadeTone } from "./liquidations";
describe("cascade read", () => {
  const now = 1_700_000_000_000;
  const ev = (minAgo: number, usd: number, side: "long" | "short"): any => ({ venue: "OKX", time: now - minAgo * 60_000, price: 100, usd, side });

  it("calls a burst forced when it dwarfs the hour's own pace", () => {
    const quiet = Array.from({ length: 30 }, (_, i) => ev(2 + i, 10_000, i % 2 ? "long" : "short")); // ~$10k/min
    const burst = [ev(0.2, 400_000, "long"), ev(0.5, 300_000, "long")];
    const c = cascade([...quiet, ...burst], now);
    expect(c.verdict).toBe("forced");
    expect(c.side).toBe("long");
    expect(c.ratio).toBeGreaterThan(4);
    expect(cascadeTone(c)).toMatch(/Forced/);
  });

  it("refuses to call it quiet when a venue did not answer", () => {
    const c = cascade([], now);
    expect(cascadeTone(c, { unavailable: ["OKX"] })).toMatch(/Cannot read the cascade/);
    expect(cascadeTone(c, { unavailable: ["OKX"] })).toMatch(/no data, not a quiet market/);
    expect(cascadeTone(c)).toMatch(/Not enough/);
  });

  it("stays quiet on a small burst even at a big ratio", () => {
    const quiet = Array.from({ length: 30 }, (_, i) => ev(2 + i, 500, "long")); // $500/min
    const c = cascade([...quiet, ev(0.1, 20_000, "short")], now);
    expect(c.ratio).toBeGreaterThan(4);
    expect(c.verdict).toBe("quiet"); // the dollar floor stops a tiny tape reading as a cascade
  });

  it("refuses to judge on a thin sample", () => {
    const c = cascade([ev(0.2, 500_000, "long")], now);
    expect(c.verdict).toBe("unknown");
    expect(c.ratio).toBeNull();
    expect(cascadeTone(c)).toMatch(/Not enough/);
  });

  it("splits the side and reports the pace", () => {
    const quiet = Array.from({ length: 40 }, (_, i) => ev(2 + i, 5_000, "long"));
    const c = cascade([...quiet, ev(0.3, 120_000, "short"), ev(0.6, 60_000, "short")], now);
    expect(c.side).toBe("short");
    expect(c.count).toBe(2);
    expect(c.lastMinUsd).toBe(180_000);
    expect(c.baselinePerMin).toBeGreaterThan(0);
  });
});
