// Pure helpers for chart types, extra indicators and symbol comparison.
import type { Candle } from "./types";

export type ChartType = "candles" | "bars" | "line" | "area" | "heikin" | "hollow" | "renko" | "linebreak" | "pnf" | "kagi" | "footprint";
export const CHART_TYPES: { id: ChartType; label: string }[] = [
  { id: "candles", label: "Candles" }, { id: "heikin", label: "Heikin-Ashi" }, { id: "bars", label: "Bars" }, { id: "line", label: "Line" }, { id: "area", label: "Area" }, { id: "hollow", label: "Hollow" }, { id: "renko", label: "Renko" }, { id: "linebreak", label: "Line break" }, { id: "pnf", label: "Point & Figure" }, { id: "kagi", label: "Kagi" }, { id: "footprint", label: "Footprint" },
];

/** Heikin-Ashi candles: smoothed candles built from the real ones. Volume is kept as is. */
export function heikinAshi(c: Candle[]): Candle[] {
  const out: Candle[] = [];
  c.forEach((k, i) => {
    const close = (k.open + k.high + k.low + k.close) / 4;
    const open = i === 0 ? (k.open + k.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    out.push({ time: k.time, open, close, high: Math.max(k.high, open, close), low: Math.min(k.low, open, close), volume: k.volume });
  });
  return out;
}

/** Volume-weighted average price, cumulative over the candles loaded (not reset per session). */
export function vwap(c: Candle[]): number[] {
  let pv = 0, v = 0;
  return c.map((k) => {
    const tp = (k.high + k.low + k.close) / 3;
    pv += tp * k.volume; v += k.volume;
    return v > 0 ? pv / v : NaN;
  });
}

export type LinePoint = { time: number; value: number };

/** Rebase two series to percent change from their first shared timestamp, so different prices can be compared. */
export function rebasePct(a: Candle[], b: Candle[]): { a: LinePoint[]; b: LinePoint[] } {
  const bm = new Map(b.map((k) => [k.time, k.close]));
  const shared = a.filter((k) => bm.has(k.time));
  if (shared.length < 2) return { a: [], b: [] };
  const a0 = shared[0].close, b0 = bm.get(shared[0].time) as number;
  if (!(a0 > 0) || !(b0 > 0)) return { a: [], b: [] };
  return {
    a: shared.map((k) => ({ time: k.time, value: (k.close / a0 - 1) * 100 })),
    b: shared.map((k) => ({ time: k.time, value: ((bm.get(k.time) as number) / b0 - 1) * 100 })),
  };
}

export const isPair = (s: string) => /^[A-Z0-9]{5,20}$/.test(s);
export const cleanPair = (s: string) => s.trim().toUpperCase().replace(/[\/\-_ ]/g, "");

export type Quote = { last: number; changePct: number };
/** Binance /ticker/24hr rows -> map. Rows with bad numbers are skipped. */
export function parseTickers(rows: unknown): Record<string, Quote> {
  const out: Record<string, Quote> = {};
  if (!Array.isArray(rows)) return out;
  for (const r of rows) {
    const last = Number(r?.lastPrice), pct = Number(r?.priceChangePercent);
    if (typeof r?.symbol === "string" && Number.isFinite(last) && Number.isFinite(pct)) out[r.symbol] = { last, changePct: pct };
  }
  return out;
}
