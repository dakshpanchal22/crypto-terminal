// More indicators for the chart engine. Pure functions over candles, unit tested.
// Arrays always have the same length as the input; values that cannot be computed yet are NaN.
import type { Candle } from "../types";

const nan = (n: number) => new Array<number>(n).fill(NaN);

/** Wilder smoothing (RMA) seeded with the simple average of the first `n` values. */
export function rma(v: number[], n: number): number[] {
  const out = nan(v.length);
  let sum = 0, cnt = 0, prev = NaN;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) continue;
    if (Number.isNaN(prev)) { sum += v[i]; cnt++; if (cnt === n) { prev = sum / n; out[i] = prev; } }
    else { prev = (prev * (n - 1) + v[i]) / n; out[i] = prev; }
  }
  return out;
}
function smaArr(v: number[], n: number): number[] {
  const out = nan(v.length);
  for (let i = n - 1; i < v.length; i++) { let s = 0, ok = true; for (let j = i - n + 1; j <= i; j++) { if (!Number.isFinite(v[j])) { ok = false; break; } s += v[j]; } if (ok) out[i] = s / n; }
  return out;
}
function emaArr(v: number[], n: number): number[] {
  const out = nan(v.length), k = 2 / (n + 1);
  let prev = NaN;
  for (let i = 0; i < v.length; i++) { if (!Number.isFinite(v[i])) continue; prev = Number.isNaN(prev) ? v[i] : v[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

export function trueRange(c: Candle[]): number[] {
  return c.map((k, i) => (i === 0 ? k.high - k.low : Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close))));
}
export function atrSeries(c: Candle[], n = 14): number[] { return rma(trueRange(c), n); }

export function donchian(c: Candle[], n = 20) {
  const up = nan(c.length), lo = nan(c.length), mid = nan(c.length);
  for (let i = n - 1; i < c.length; i++) { let h = -Infinity, l = Infinity; for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, c[j].high); l = Math.min(l, c[j].low); } up[i] = h; lo[i] = l; mid[i] = (h + l) / 2; }
  return { upper: up, lower: lo, mid };
}

export function keltner(c: Candle[], n = 20, atrN = 10, mult = 2) {
  const mid = emaArr(c.map((k) => k.close), n), a = atrSeries(c, atrN);
  return { mid, upper: mid.map((m, i) => m + mult * a[i]), lower: mid.map((m, i) => m - mult * a[i]) };
}

/** Supertrend. `dir` is 1 while the trend is up (line below price) and -1 while down. */
export function supertrend(c: Candle[], n = 10, mult = 3) {
  const a = atrSeries(c, n), line = nan(c.length), dir = nan(c.length);
  let fu = NaN, fl = NaN, d = 1;
  for (let i = 0; i < c.length; i++) {
    if (!Number.isFinite(a[i])) continue;
    const hl2 = (c[i].high + c[i].low) / 2, bu = hl2 + mult * a[i], bl = hl2 - mult * a[i];
    const pc = i > 0 ? c[i - 1].close : c[i].close;
    fu = Number.isNaN(fu) || bu < fu || pc > fu ? bu : fu;
    fl = Number.isNaN(fl) || bl > fl || pc < fl ? bl : fl;
    if (d === 1 && c[i].close < fl) d = -1; else if (d === -1 && c[i].close > fu) d = 1;
    dir[i] = d; line[i] = d === 1 ? fl : fu;
  }
  return { line, dir };
}

/** Ichimoku. The cloud spans are shifted forward 26 bars, but only the part that lands on loaded candles is returned (no future projection). */
export function ichimoku(c: Candle[], tn = 9, kn = 26, sn = 52, shift = 26) {
  const mid = (i: number, n: number) => { if (i < n - 1) return NaN; let h = -Infinity, l = Infinity; for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, c[j].high); l = Math.min(l, c[j].low); } return (h + l) / 2; };
  const tenkan = c.map((_, i) => mid(i, tn)), kijun = c.map((_, i) => mid(i, kn));
  const rawA = c.map((_, i) => (Number.isFinite(tenkan[i]) && Number.isFinite(kijun[i]) ? (tenkan[i] + kijun[i]) / 2 : NaN));
  const rawB = c.map((_, i) => mid(i, sn));
  const spanA = c.map((_, i) => (i - shift >= 0 ? rawA[i - shift] : NaN)), spanB = c.map((_, i) => (i - shift >= 0 ? rawB[i - shift] : NaN));
  return { tenkan, kijun, spanA, spanB };
}

export function stochastic(c: Candle[], n = 14, kSmooth = 3, dSmooth = 3) {
  const raw = nan(c.length);
  for (let i = n - 1; i < c.length; i++) { let h = -Infinity, l = Infinity; for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, c[j].high); l = Math.min(l, c[j].low); } raw[i] = h > l ? (100 * (c[i].close - l)) / (h - l) : 50; }
  const k = smaArr(raw, kSmooth);
  return { k, d: smaArr(k, dSmooth) };
}

export function obv(c: Candle[]): number[] {
  const out: number[] = []; let s = 0;
  c.forEach((k, i) => { if (i > 0) s += k.close > c[i - 1].close ? k.volume : k.close < c[i - 1].close ? -k.volume : 0; out.push(s); });
  return out;
}

/** ADX with +DI and -DI (Wilder, period n). */
export function adx(c: Candle[], n = 14) {
  const pdm = [0], mdm = [0];
  for (let i = 1; i < c.length; i++) { const up = c[i].high - c[i - 1].high, dn = c[i - 1].low - c[i].low; pdm.push(up > dn && up > 0 ? up : 0); mdm.push(dn > up && dn > 0 ? dn : 0); }
  const tr = rma(trueRange(c), n), p = rma(pdm, n), m = rma(mdm, n);
  const pdi = p.map((v, i) => (tr[i] > 0 ? (100 * v) / tr[i] : NaN)), mdi = m.map((v, i) => (tr[i] > 0 ? (100 * v) / tr[i] : NaN));
  const dx = pdi.map((v, i) => (Number.isFinite(v) && Number.isFinite(mdi[i]) && v + mdi[i] > 0 ? (100 * Math.abs(v - mdi[i])) / (v + mdi[i]) : NaN));
  return { adx: rma(dx.map((v) => v), n), pdi, mdi };
}

/** Anchored VWAP from candle index `from` to the end. */
export function anchoredVwap(c: Candle[], from: number): number[] {
  const out = nan(c.length); let pv = 0, v = 0;
  for (let i = Math.max(0, from); i < c.length; i++) { const tp = (c[i].high + c[i].low + c[i].close) / 3; pv += tp * c[i].volume; v += c[i].volume; out[i] = v > 0 ? pv / v : NaN; }
  return out;
}

/** Classic floor-trader pivots from the high, low and close of the visible-history window just before `i`. */
export function pivots(c: Candle[], from: number, to: number) {
  let h = -Infinity, l = Infinity;
  for (let i = Math.max(0, from); i <= Math.min(c.length - 1, to); i++) { h = Math.max(h, c[i].high); l = Math.min(l, c[i].low); }
  const cl = c[Math.min(c.length - 1, to)]?.close;
  if (!Number.isFinite(h) || !Number.isFinite(l) || cl === undefined) return null;
  const p = (h + l + cl) / 3;
  return { p, r1: 2 * p - l, s1: 2 * p - h, r2: p + (h - l), s2: p - (h - l), r3: h + 2 * (p - l), s3: l - 2 * (h - p) };
}
