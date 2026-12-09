// Editable indicator periods. One shared store for every chart in the grid, saved in this browser only.
import { useSyncExternalStore } from "react";

export type IndParams = { emaA: number; emaB: number; sma: number; rsi: number; bbN: number; bbK: number; stN: number; stK: number; macdF: number; macdS: number; macdG: number; atrN: number; stochN: number; adxN: number; cciN: number; wrN: number; mfiN: number; rocN: number; cmfN: number; donN: number; kcN: number; kcM: number; pnfK: number; pnfR: number; kagiK: number };
export const DEFAULT_PARAMS: IndParams = { emaA: 20, emaB: 50, sma: 200, rsi: 14, bbN: 20, bbK: 2, stN: 10, stK: 3, macdF: 12, macdS: 26, macdG: 9, atrN: 14, stochN: 14, adxN: 14, cciN: 20, wrN: 14, mfiN: 14, rocN: 12, cmfN: 20, donN: 20, kcN: 20, kcM: 2, pnfK: 1, pnfR: 3, kagiK: 1 };
const LIMITS: Record<keyof IndParams, [number, number, boolean]> = { emaA: [2, 400, true], emaB: [2, 400, true], sma: [2, 400, true], rsi: [2, 100, true], bbN: [2, 200, true], bbK: [0.5, 5, false], stN: [2, 100, true], stK: [0.5, 10, false], macdF: [2, 100, true], macdS: [3, 200, true], macdG: [2, 100, true], atrN: [2, 100, true], stochN: [2, 100, true], adxN: [2, 100, true], cciN: [2, 200, true], wrN: [2, 100, true], mfiN: [2, 100, true], rocN: [1, 200, true], cmfN: [2, 200, true], donN: [2, 200, true], kcN: [2, 200, true], kcM: [0.5, 5, false], pnfK: [0.1, 10, false], pnfR: [1, 9, true], kagiK: [0.1, 10, false] };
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
    case "macd": return `MACD ${p.macdF},${p.macdS},${p.macdG}`;
    case "atr": return `ATR${p.atrN}`;
    case "stoch": return `Stoch${p.stochN}`;
    case "adx": return `ADX${p.adxN}`;
    case "cci": return `CCI${p.cciN}`;
    case "willr": return `Williams %R ${p.wrN}`;
    case "mfi": return `MFI${p.mfiN}`;
    case "roc": return `ROC${p.rocN}`;
    case "cmf": return `CMF${p.cmfN}`;
    case "donchian": return `Donchian${p.donN}`;
    case "keltner": return `Keltner ${p.kcN},${p.kcM}`;
    case "supertrend": return `Supertrend ${p.stN},${p.stK}`;
    default: return base;
  }
}
