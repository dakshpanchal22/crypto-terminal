import { describe, expect, it } from "vitest";
import { absorb, cascade, cascadeTone, fillsPerMinute, formatUsd, Liq, parseGate, parseGateDetail, parseOkx, parseOkxDetail, readBuffer, sampleSpan, spanText, summarize, tone, type VenueBuffer, liqVerdict } from "./liquidations";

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
    expect(cascadeTone(c)).toMatch(/^Forced/);
  });

  it("refuses to call it quiet when a venue did not answer", () => {
    const c = cascade([], now);
    expect(cascadeTone(c, { unavailable: ["OKX"] })).toMatch(/Cannot read the cascade/);
    expect(cascadeTone(c, { unavailable: ["OKX"] })).toMatch(/no data, not a quiet market/);
    expect(cascadeTone(c)).toMatch(/returned no records at all/);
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
    expect(cascadeTone(c)).toMatch(/not enough history/);
  });

  it("says the window is empty when the freshest record is older than it, instead of reporting zero inside it", () => {
    // The audit case: 389 records across three pairs, the newest 1008 seconds old. The last minute holds nothing
    // because the feed does not reach it, and that is not the same as a calm market.
    const stale = Array.from({ length: 30 }, (_, i) => ev(17 + i, 10_000, "short"));
    const c = cascade(stale, now);
    expect(c.windowCovered).toBe(false);
    expect(c.count).toBe(0);
    const text = cascadeTone(c, { pairs: "BTC, ETH and SOL" });
    expect(text).toMatch(/^No records inside the last minute across BTC, ETH and SOL\./);
    expect(text).toMatch(/newest of the 30 records is 17\.0 minutes old/);
    expect(text).toMatch(/cannot say whether anything is being forced right now/);
    expect(text).not.toMatch(/Nothing forced/);
    expect(text).not.toMatch(/\$0/);
  });

  it("does report zero when the feed does reach the last minute and nothing happened in it", () => {
    const quiet = Array.from({ length: 30 }, (_, i) => ev(2 + i, 10_000, "long"));
    const c = cascade([...quiet, ev(0.5, 1, "long")], now);
    expect(c.windowCovered).toBe(true);
    expect(cascadeTone(c)).toMatch(/No fills in the last minute|Nothing forced/);
  });

  it("prints both halves of the comparison or neither, never the phrase alone", () => {
    const quiet = Array.from({ length: 30 }, (_, i) => ev(2 + i, 10_000, "long"));
    const c = cascade([...quiet, ev(0.2, 400_000, "long")], now);
    const text = cascadeTone(c, { pairs: "BTC, ETH and SOL" });
    // A rate for the minute, a rate for the hour, both in the same sentence.
    expect(text).toMatch(/\$400\.0K of longs liquidated in the last minute/);
    expect(text).toMatch(/against \$\d[\d.]*[KM]?\/min over the trailing \d+ min/);
    expect(text).not.toMatch(/usual pace/);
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

// The two live shapes, trimmed to what the parsers read.
const OKX_LIVE = { data: [{ instId: "BTC-USDT-SWAP", details: [
  { sz: "0.49", bkPx: "48135.4", posSide: "short", side: "buy", ts: "1796901116162" },
  { sz: "2", bkPx: "48135.4", posSide: "short", side: "buy", ts: "1796901116162" },
] }] };
const GATE_LIVE = [
  { size: "56", order_size: "-56", fill_price: "48080.1", order_price: "47943.7", time: 1796901430, left: "0" },
  { size: "20", order_size: "-60", fill_price: "48080.1", order_price: "47943.7", time: 1796901431, left: "-40" },
];

describe("a row is a fill, not an order", () => {
  it("keeps two OKX rows that share a timestamp and a price as two fills", () => {
    const p = parseOkxDetail(OKX_LIVE, 0.01, "BTC-USDT-SWAP");
    expect(p.fills).toHaveLength(2);
    expect(p.fills[0].usd).toBeCloseTo(0.49 * 0.01 * 48135.4);
  });

  it("counts a Gate row whose filled size is smaller than its order size as a partial fill", () => {
    const p = parseGateDetail(GATE_LIVE, 0.0001);
    expect(p.fills).toHaveLength(2);
    expect(p.partials).toBe(1);
    expect(p.fills[0].usd).toBeCloseTo(56 * 0.0001 * 48080.1);
  });

  it("refuses to price a row whose instrument it has no contract size for, and says how many", () => {
    const other = { data: [{ instId: "BTC-USDT-260327", details: [{ sz: "1", bkPx: "48000", posSide: "long", ts: "1796901116162" }] }] };
    const p = parseOkxDetail(other, 0.01, "BTC-USDT-SWAP");
    expect(p.fills).toHaveLength(0);
    expect(p.unvalued).toBe(1);
  });
});

describe("the window a venue's records cover", () => {
  const mk = (time: number): Liq => ({ venue: "OKX", time, price: 100, usd: 1, side: "long" });

  it("measures the span of the records themselves, not a window we chose", () => {
    expect(sampleSpan([mk(1000), mk(151500), mk(4000)])).toEqual({ ms: 150500, oldest: 1000, newest: 151500 });
    expect(sampleSpan([])).toEqual({ ms: 0, oldest: null, newest: null });
  });

  it("prints that span the way a reader can check it", () => {
    expect(spanText(9000)).toBe("9s");
    expect(spanText(151500)).toBe("2m 32s"); // 151.5s rounds to the nearest second
    expect(spanText(3390000)).toBe("56m 30s");
    expect(spanText(3840000)).toBe("1h 4m");
  });

  it("gives a rate, which is the only figure comparable across venues", () => {
    // 100 records over 2m31s and 46 records over 56m30s: a factor of about 24, not the factor of two the counts imply.
    expect(fillsPerMinute(100, 151500)!).toBeCloseTo(39.6, 0);
    expect(fillsPerMinute(46, 3390000)!).toBeCloseTo(0.81, 1);
  });

  it("refuses a rate when the span is too short to divide by", () => {
    expect(fillsPerMinute(100, 2000)).toBeNull();
    expect(fillsPerMinute(0, 60000)).toBeNull();
  });
});

describe("what this tab has seen since it opened", () => {
  const mk = (time: number, usd = 10): Liq => ({ venue: "OKX", time, price: 100, usd, side: "long" });

  it("starts from the first answer and does not count the same fill twice on the next poll", () => {
    let b: VenueBuffer | undefined = absorb(undefined, "OKX", [mk(1000), mk(2000)], 0);
    expect(b.fills).toHaveLength(2);
    b = absorb(b, "OKX", [mk(1000), mk(2000), mk(3000)], 60000);
    expect(b.fills).toHaveLength(3);
  });

  it("keeps fills that share a timestamp as separate fills", () => {
    const b = absorb(undefined, "OKX", [mk(1000), mk(1000)], 0);
    expect(b.fills).toHaveLength(2);
  });

  it("labels the accumulation with its own duration and reports a polling gap instead of hiding it", () => {
    let b = absorb(undefined, "OKX", [mk(1000)], 0);
    b = absorb(b, "OKX", [mk(4000)], 10 * 60000); // a poll ten minutes late
    expect(b.gaps).toBe(1);
    const r = readBuffer(b, 10 * 60000);
    expect(Math.round(r.minutes)).toBe(10);
    expect(r.fills).toBe(2);
    // One fill arrived while the tab was open, over ten minutes: the seed never enters the rate.
    expect(r.seeded).toBe(1);
    expect(r.added).toBe(1);
    expect(r.perMin).toBeCloseTo(0.1, 5);
  });

  it("keeps the seed out of the rate, so the venue's capped window cannot become a rate for this tab's age", () => {
    // A hundred fills seeded at load, one more after five minutes: the observed rate is 0.2/min, not 20/min.
    const seed = Array.from({ length: 100 }, (_, i) => mk(1000 + i));
    let b = absorb(undefined, "OKX", seed, 0);
    const atLoad = readBuffer(b, 0);
    expect(atLoad.seeded).toBe(100);
    expect(atLoad.added).toBe(0);
    expect(atLoad.perMin).toBeNull();
    b = absorb(b, "OKX", [mk(400000)], 5 * 60000);
    const r = readBuffer(b, 5 * 60000);
    expect(r.fills).toBe(101);
    expect(r.added).toBe(1);
    expect(r.perMin).toBeCloseTo(0.2, 5);
  });

  it("says nothing about a rate before a minute has passed", () => {
    const r = readBuffer(absorb(undefined, "OKX", [mk(1000)], 0), 30000);
    expect(r.perMin).toBeNull();
  });
});

describe("the cascade read is unchanged", () => {
  it("still compares the last minute with the trailing hour from the same two venues", () => {
    const now = 3600e3;
    const liqs: Liq[] = [];
    for (let i = 0; i < 60; i++) liqs.push({ venue: "OKX", time: now - i * 60000 - 5000, price: 100, usd: 1000, side: "long" });
    liqs.push({ venue: "Gate", time: now - 1000, price: 100, usd: 500000, side: "long" });
    const c = cascade(liqs, now);
    expect(c.verdict).toBe("forced");
    expect(c.side).toBe("long");
  });
});

describe("which line the venue table earns", () => {
  // The empty branch cannot be forced in a browser: both venues keep answering with their last records, so the panel
  // never receives an empty answer. The decision is tested here instead, and the report says so.
  it("calls an all-failed read all-failed, not empty", () => {
    expect(liqVerdict([{ error: "no answer" }, { error: "no answer" }])).toBe("all-failed");
  });
  it("calls zero venues answered-with-nothing empty", () => {
    expect(liqVerdict([])).toBe("empty");
  });
  it("says nothing when at least one venue brought fills", () => {
    expect(liqVerdict([{ error: "no answer" }, {}])).toBeNull();
    expect(liqVerdict([{}, {}])).toBeNull();
  });
});
