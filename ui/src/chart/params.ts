// Editable indicator periods. One shared store for every chart in the grid, saved in this browser only.
import { useSyncExternalStore } from "react";

export type IndParams = { emaA: number; emaB: number; sma: number; rsi: number; bbN: number; bbK: number; stN: number; stK: number };
export const DEFAULT_PARAMS: IndParams = { emaA: 20, emaB: 50, sma: 200, rsi: 14, bbN: 20, bbK: 2, stN: 10, stK: 3 };
const LIMITS: Record<keyof IndParams, [number, number, boolean]> = { emaA: [2, 400, true], emaB: [2, 400, true], sma: [2, 400, true], rsi: [2, 100, true], bbN: [2, 200, true], bbK: [0.5, 5, false], stN: [2, 100, true], stK: [0.5, 10, false] };
const KEY = "ks.indparams.v1";

export function sanitizeParams(v: unknown): IndParams {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const r = { ...DEFAULT_PARAMS };
  for (const k of Object.keys(r) as (keyof IndParams)[]) {
    const x = o[k], [lo, hi, int] = LIMITS[k];
    if (typeof x === "number" && Number.isFinite(x)) { const c = Math.min(hi, Math.max(lo, x)); r[k] = int ? Math.round(c) : Math.round(c * 10) / 10; }
  }
  return r;
}
let cur: IndParams = DEFAULT_PARAMS;
try { cur = sanitizeParams(JSON.parse(localStorage.getItem(KEY) ?? "{}")); } catch { /* none saved */ }
const subs = new Set<() => void>();
export const getParams = () => cur;
export function setParams(patch: Partial<IndParams>): void {
  cur = sanitizeParams({ ...cur, ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* blocked */ }
  subs.forEach((f) => f());
}
export function resetParams(): void { setParams(DEFAULT_PARAMS); }
export function useParams(): IndParams { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getParams); }

/** Chip label with the current periods, for the indicators that take them. */
export function indLabel(key: string, base: string, p: IndParams): string {
  switch (key) {
    case "ema20": return `EMA${p.emaA}`;
    case "ema50": return `EMA${p.emaB}`;
    case "sma200": return `SMA${p.sma}`;
    case "rsi": return `RSI${p.rsi}`;
    case "bb": return `Bollinger ${p.bbN},${p.bbK}`;
    case "supertrend": return `Supertrend ${p.stN},${p.stK}`;
    default: return base;
  }
}
