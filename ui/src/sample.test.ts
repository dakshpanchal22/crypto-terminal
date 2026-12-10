import { describe, it, expect, beforeEach } from "vitest";
import { pinSample, sampleLine, intervalMs, loadRun, saveRun, sameInputs, inputDrift, runKey, type StoredRun } from "./sample";
import { costSensitivity } from "./backtest";
import type { Candle } from "./types";

// These tests run in node, which has no localStorage. A small in-memory stand-in is enough: what is under test is
// our key, our version check and our sample check, not the browser's own storage.
class MemStore {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
(globalThis as unknown as { localStorage: MemStore }).localStorage = new MemStore();

const STEP = 5 * 60_000;
const START = Date.UTC(2026, 11, 9, 0, 0, 0);

function candles(n: number, base = 100): Candle[] {
  return Array.from({ length: n }, (_, i) => ({
    time: (START + i * STEP) / 1000,
    open: base + i, high: base + i + 1, low: base + i - 1, close: base + i, volume: 1,
  }));
}

describe("pinning a sample", () => {
  it("knows how long an interval is", () => {
    expect(intervalMs("5m")).toBe(300_000);
    expect(intervalMs("1d")).toBe(86_400_000);
    expect(intervalMs("nonsense")).toBe(0);
  });

  it("leaves out the candle that has not closed yet", () => {
    const cs = candles(10);
    // Now is inside the last candle: it closes at START + 10 steps, so it is still forming.
    const now = START + 9 * STEP + 60_000;
    const { candles: closed, sample } = pinSample("BTCUSDT", "5m", cs, now);
    expect(closed).toHaveLength(9);
    expect(sample.candles).toBe(9);
    expect(sample.droppedForming).toBe(1);
    // The window ends at the close of the last candle kept, not its open.
    expect(sample.toMs).toBe(START + 9 * STEP);
    expect(sample.fromMs).toBe(START);
  });

  it("keeps every candle once they have all closed", () => {
    const { candles: closed, sample } = pinSample("BTCUSDT", "5m", candles(10), START + 10 * STEP + 1);
    expect(closed).toHaveLength(10);
    expect(sample.droppedForming).toBe(0);
  });

  it("hashes the data, not just the shape: a different close is a different sample", () => {
    const a = pinSample("BTCUSDT", "5m", candles(10), START + 10 * STEP).sample;
    const b = pinSample("BTCUSDT", "5m", candles(10), START + 10 * STEP).sample;
    const moved = candles(10);
    moved[4] = { ...moved[4], close: moved[4].close + 0.5 };
    const c = pinSample("BTCUSDT", "5m", moved, START + 10 * STEP).sample;
    expect(a.seriesHash).toBe(b.seriesHash);
    expect(c.seriesHash).not.toBe(a.seriesHash);
    expect(a.seriesHash).toMatch(/^[0-9a-f]{8}$/);
  });

  it("says which pair, which minutes and which hash on one line", () => {
    const { sample } = pinSample("BTCUSDT", "5m", candles(10), START + 10 * STEP);
    const line = sampleLine(sample);
    expect(line).toContain("BTCUSDT 5m");
    expect(line).toContain("09 Dec 2026");
    expect(line).toContain("10 closed candles");
    expect(line).toContain(sample.seriesHash);
  });
});

describe("storing a run", () => {
  beforeEach(() => localStorage.clear());

  const sample = pinSample("BTCUSDT", "5m", candles(10), START + 10 * STEP).sample;

  function run(over: Partial<StoredRun> = {}): StoredRun {
    return {
      v: 2,
      sample,
      takenAtMs: Date.UTC(2026, 11, 10, 9, 45),
      inputs: { feeBps: 10, splitPct: 70, size: 0.5 },
      resolvedSlippageBps: 5.2,
      split: { ok: false, reason: "not a real run", splitIndex: 0, inBars: 0, outBars: 0, inPct: 70, clamped: false,
        inFromTime: 0, inToTime: 0, outFromTime: 0, outToTime: 0, candidates: [], chosen: null,
        inSample: null, outSample: null, inGross: null, outGross: null, outTrades: [],
        verdict: { kind: "unknown", headline: "", detail: "" } },
      legacy: null,
      folds: [],
      costRows: [],
      ...over,
    };
  }

  it("round-trips and keeps the time it was taken", () => {
    expect(saveRun(run())).toBe(true);
    const back = loadRun(sample);
    expect(back?.takenAtMs).toBe(Date.UTC(2026, 11, 10, 9, 45));
    expect(back?.inputs.feeBps).toBe(10);
    expect(back?.resolvedSlippageBps).toBe(5.2);
  });

  it("never returns a run for a different sample, even if one is stored under a similar key", () => {
    saveRun(run());
    const other = pinSample("BTCUSDT", "5m", candles(11), START + 11 * STEP).sample;
    expect(loadRun(other)).toBeNull();
    expect(runKey(other)).not.toBe(runKey(sample));
  });

  it("refuses an entry whose own sample does not match its key", () => {
    localStorage.setItem(runKey(sample), JSON.stringify({ ...run(), sample: { ...sample, seriesHash: "deadbeef" } }));
    expect(loadRun(sample)).toBeNull();
  });

  it("says so instead of throwing when the browser refuses to store it", () => {
    const store = (globalThis as unknown as { localStorage: MemStore }).localStorage;
    const real = store.setItem.bind(store);
    store.setItem = () => { throw new Error("QuotaExceededError"); };
    expect(saveRun(run())).toBe(false);
    store.setItem = real;
    expect(saveRun(run())).toBe(true);
  });

  it("tells a rerun from a different run by the choices, not by what the market measured", () => {
    const a = { feeBps: 10, splitPct: 70, size: 0.5 };
    expect(sameInputs(a, { ...a })).toBe(true);
    expect(sameInputs(a, { ...a, feeBps: 8 })).toBe(false);
    expect(sameInputs(a, { ...a, splitPct: 60 })).toBe(false);
    expect(sameInputs(a, { ...a, size: null })).toBe(false);
  });

  it("names what the visitor changed since a stored run", () => {
    const stored = { feeBps: 10, splitPct: 70, size: 0.5 };
    expect(inputDrift(stored, { ...stored })).toEqual([]);
    expect(inputDrift(stored, { feeBps: 8, splitPct: 60, size: null })).toEqual([
      "fee 10 bps → 8 bps",
      "fit 70% → 60%",
      "size 0.5 → none",
    ]);
  });

  it("drops a v1 entry rather than guess which part of it the visitor chose", () => {
    localStorage.setItem(runKey(sample), JSON.stringify({ ...run(), v: 1 }));
    expect(loadRun(sample)).toBeNull();
  });
});

describe("cost sensitivity", () => {
  it("reports half, one and two times the modelled cost with the base visible", () => {
    const cs = candles(300);
    const rows = costSensitivity(cs, { splitPct: 70, feeBps: 10, slippageBps: 4 }, { threshold: 2, longOnly: false });
    expect(rows.map((r) => r.mult)).toEqual([0.5, 1, 2]);
    expect(rows[0].feeBps).toBe(5);
    expect(rows[1].feeBps).toBe(10);
    expect(rows[2].slippageBps).toBe(8);
    // Every row is a number or an explicit null, never a blank that reads as zero.
    for (const r of rows) expect(r.netPct === null || typeof r.netPct === "number").toBe(true);
  });

  it("holds the rule fixed so only the cost moves", () => {
    const cs = candles(300);
    const rows = costSensitivity(cs, { splitPct: 70, feeBps: 10, slippageBps: 4 }, { threshold: 2, longOnly: false });
    // Same rule at every cost means the trade count cannot grow as costs rise.
    const trades = rows.map((r) => r.trades ?? 0);
    expect(trades[2]).toBeLessThanOrEqual(trades[0]);
  });
});
