// What a backtest actually ran on, pinned so the same numbers can be found again.
//
// A result without its sample is a number nobody can check: "the rule made 4.2% on BTC 5m" means nothing until
// you know which candles, which end of the window, and whether the last bar was still forming when it ran. This
// module answers all three. The identity carries times to the minute rather than days, because two runs a day
// apart on 5-minute candles are different tests. It also carries a hash of every close, so a sample that was
// re-read and came back different is a different sample, not the same one with a fresh timestamp.

import type { Candle } from "./types";
import type { SplitResult, BacktestResult, FoldResult } from "./backtest";
import { fmtDateTime } from "./format";

const MS: Record<string, number> = {
  "1m": 60_000, "3m": 180_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
  "1h": 3_600_000, "2h": 7_200_000, "4h": 14_400_000, "6h": 21_600_000, "12h": 43_200_000,
  "1d": 86_400_000, "3d": 259_200_000, "1w": 604_800_000, "1M": 2_592_000_000,
};

/** Length of one candle for an interval the exchange accepts. 0 means unknown, and the caller must not guess. */
export function intervalMs(interval: string): number {
  return MS[interval] ?? 0;
}

export interface SampleIdentity {
  symbol: string;
  interval: string;
  /** Open time of the first candle. */
  fromMs: number;
  /** Close time of the last candle: its open plus one interval, not its open. */
  toMs: number;
  candles: number;
  /** 8 hex characters over the symbol, interval, both ends and every close. */
  seriesHash: string;
  /** Candles the exchange sent that had not finished forming, so they were left out. */
  droppedForming: number;
}

/** FNV-1a. Short, stable across browsers, and enough to tell two samples apart. Not a security hash. */
function hashSeries(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Drop the candle that is still forming and describe what is left.
 * The exchange sends the current bar as a normal row whose close keeps moving, so a run that included it could
 * never be reproduced: the same press a minute later would print a different number on the same "sample".
 */
export function pinSample(
  symbol: string,
  interval: string,
  candles: Candle[],
  now: number,
): { candles: Candle[]; sample: SampleIdentity } {
  const step = intervalMs(interval);
  const closed = step > 0 ? candles.filter((c) => c.time * 1000 + step <= now) : candles.slice(0, -1);
  const dropped = candles.length - closed.length;
  const first = closed[0];
  const last = closed[closed.length - 1];
  const series = closed.map((c) => c.close.toPrecision(8)).join(",");
  return {
    candles: closed,
    sample: {
      symbol,
      interval,
      fromMs: first ? first.time * 1000 : 0,
      toMs: last ? last.time * 1000 + step : 0,
      candles: closed.length,
      seriesHash: hashSeries(`${symbol}|${interval}|${first?.time ?? 0}|${last?.time ?? 0}|${closed.length}|${series}`),
      droppedForming: dropped,
    },
  };
}

/** One line a reader can check against their own chart: pair, interval, both ends to the minute, size, hash. */
export function sampleLine(s: SampleIdentity): string {
  const span = s.candles > 0
    ? `${fmtDateTime(s.fromMs)} to ${fmtDateTime(s.toMs)}`
    : "no closed candles";
  return `${s.symbol} ${s.interval} · ${span} · ${s.candles} closed candles · series ${s.seriesHash}`;
}

/**
 * What the visitor chose. Slippage is deliberately not in here: with auto-slippage the panel measures it at run
 * time, so it moves between two presses with nothing touched. Treating a value the market supplied as one of the
 * visitor's inputs means a stored run almost never matches again, and a banner that can never fire is worse than
 * no banner, because the code reads as though the problem is solved.
 */
export interface RunInputs {
  feeBps: number;
  splitPct: number;
  size: number | null;
}

export interface StoredRun {
  v: 2;
  sample: SampleIdentity;
  takenAtMs: number;
  inputs: RunInputs;
  /** The slippage this run actually used, measured when it ran (or typed by the visitor). Pinned with the result. */
  resolvedSlippageBps: number;
  split: SplitResult;
  legacy: BacktestResult | null;
  folds: FoldResult[];
  costRows: CostRow[];
}

const PREFIX = "ks:backtest:run:";

/** The key carries the series hash, so a different sample is a different key rather than an overwrite. */
export function runKey(s: SampleIdentity): string {
  return `${PREFIX}${s.symbol}:${s.interval}:${s.seriesHash}`;
}

export function loadRun(s: SampleIdentity): StoredRun | null {
  try {
    const raw = localStorage.getItem(runKey(s));
    if (!raw) return null;
    const r = JSON.parse(raw) as StoredRun;
    // The hash is in the key, but check it again: a hand-edited or half-written entry must not be shown as this sample.
    // v1 stored slippage inside the inputs, so a v1 entry cannot say which part of it the visitor chose. It is
    // dropped rather than guessed at: a stored run has to be able to name the inputs it belongs to.
    if (r?.v !== 2 || r.sample?.seriesHash !== s.seriesHash) return null;
    return r;
  } catch {
    return null;
  }
}

/** A run that cannot be stored (quota, private mode) is still a run: the caller shows it and says it was not kept. */
export function saveRun(run: StoredRun): boolean {
  try {
    localStorage.setItem(runKey(run.sample), JSON.stringify(run));
    return true;
  } catch {
    return false;
  }
}

/** Same choices, same run. Slippage is compared separately because the panel may have measured it. */
export function sameInputs(a: RunInputs, b: RunInputs): boolean {
  return a.feeBps === b.feeBps
    && a.splitPct === b.splitPct
    && (a.size ?? null) === (b.size ?? null);
}

/** What the visitor has changed since a stored run, in words, for the banner. Empty when nothing moved. */
export function inputDrift(stored: RunInputs, now: RunInputs): string[] {
  const out: string[] = [];
  if (stored.feeBps !== now.feeBps) out.push(`fee ${stored.feeBps} bps → ${now.feeBps} bps`);
  if (stored.splitPct !== now.splitPct) out.push(`fit ${stored.splitPct}% → ${now.splitPct}%`);
  if ((stored.size ?? null) !== (now.size ?? null)) {
    out.push(`size ${stored.size ?? "none"} → ${now.size ?? "none"}`);
  }
  return out;
}

export interface CostRow {
  mult: number;
  feeBps: number;
  slippageBps: number;
  netPct: number | null;
  trades: number | null;
}
