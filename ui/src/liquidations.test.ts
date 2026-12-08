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
