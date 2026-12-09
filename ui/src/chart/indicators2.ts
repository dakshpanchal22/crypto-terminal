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

/** Commodity Channel Index. */
export function cci(c: Candle[], n = 20): number[] {
  const tp = c.map((k) => (k.high + k.low + k.close) / 3), out = nan(c.length);
  for (let i = n - 1; i < c.length; i++) {
    let m = 0; for (let j = i - n + 1; j <= i; j++) m += tp[j]; m /= n;
    let d = 0; for (let j = i - n + 1; j <= i; j++) d += Math.abs(tp[j] - m); d /= n;
    out[i] = d > 0 ? (tp[i] - m) / (0.015 * d) : 0;
  }
  return out;
}
/** Williams %R, range -100..0. */
export function williamsR(c: Candle[], n = 14): number[] {
  const out = nan(c.length);
  for (let i = n - 1; i < c.length; i++) {
    let h = -Infinity, l = Infinity; for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, c[j].high); l = Math.min(l, c[j].low); }
    out[i] = h > l ? (-100 * (h - c[i].close)) / (h - l) : -50;
  }
  return out;
}
/** Money Flow Index (volume weighted RSI), 0..100. */
export function mfi(c: Candle[], n = 14): number[] {
  const tp = c.map((k) => (k.high + k.low + k.close) / 3), out = nan(c.length);
  for (let i = n; i < c.length; i++) {
    let pos = 0, neg = 0;
    for (let j = i - n + 1; j <= i; j++) { const f = tp[j] * c[j].volume; if (tp[j] > tp[j - 1]) pos += f; else if (tp[j] < tp[j - 1]) neg += f; }
    out[i] = neg === 0 ? (pos === 0 ? 50 : 100) : 100 - 100 / (1 + pos / neg);
  }
  return out;
}
/** Rate of change in percent. */
export function roc(c: Candle[], n = 12): number[] {
  return c.map((k, i) => (i >= n && c[i - n].close !== 0 ? (100 * (k.close - c[i - n].close)) / c[i - n].close : NaN));
}
/** Stochastic RSI (%K smoothed, %D), 0..100. */
export function stochRsi(c: Candle[], n = 14, kSmooth = 3, dSmooth = 3) {
  const closes = c.map((k) => k.close), r = nan(c.length);
  // Wilder RSI
  let ag = 0, al = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1], g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= n) { ag += g / n; al += l / n; if (i === n) r[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
    else { ag = (ag * (n - 1) + g) / n; al = (al * (n - 1) + l) / n; r[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
  }
  const raw = nan(c.length);
  for (let i = 0; i < c.length; i++) {
    if (i < 2 * n - 1) continue;
    let h = -Infinity, l = Infinity; for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, r[j]); l = Math.min(l, r[j]); }
    raw[i] = h > l ? (100 * (r[i] - l)) / (h - l) : 50;
  }
  const k = smaArr(raw, kSmooth);
  return { k, d: smaArr(k, dSmooth) };
}
/** Chaikin Money Flow, -1..1. */
export function cmf(c: Candle[], n = 20): number[] {
  const out = nan(c.length);
  for (let i = n - 1; i < c.length; i++) {
    let mf = 0, v = 0;
    for (let j = i - n + 1; j <= i; j++) { const r = c[j].high - c[j].low; mf += (r > 0 ? ((c[j].close - c[j].low - (c[j].high - c[j].close)) / r) : 0) * c[j].volume; v += c[j].volume; }
    out[i] = v > 0 ? mf / v : 0;
  }
  return out;
}
function wmaArr(v: number[], n: number): number[] {
  const out = nan(v.length), den = (n * (n + 1)) / 2;
  for (let i = n - 1; i < v.length; i++) { let s = 0, ok = true; for (let j = 0; j < n; j++) { const x = v[i - n + 1 + j]; if (!Number.isFinite(x)) { ok = false; break; } s += x * (j + 1); } if (ok) out[i] = s / den; }
  return out;
}
/** Hull moving average. */
export function hma(c: Candle[], n = 21): number[] {
  const closes = c.map((k) => k.close), h = Math.max(2, Math.round(n / 2)), s = Math.max(2, Math.round(Math.sqrt(n)));
  const a = wmaArr(closes, h), b = wmaArr(closes, n);
  return wmaArr(a.map((v, i) => 2 * v - b[i]), s);
}
/** Parabolic SAR (Wilder, step 0.02, max 0.2). `dir` 1 = long (dots under price). */
export function psar(c: Candle[], step = 0.02, max = 0.2) {
  const sar = nan(c.length), dir = nan(c.length);
  if (c.length < 2) return { sar, dir };
  let up = c[1].close >= c[0].close, ep = up ? c[0].high : c[0].low, af = step, s = up ? c[0].low : c[0].high;
  for (let i = 1; i < c.length; i++) {
    s = s + af * (ep - s);
    if (up) { s = Math.min(s, c[i - 1].low, i > 1 ? c[i - 2].low : c[i - 1].low); } else { s = Math.max(s, c[i - 1].high, i > 1 ? c[i - 2].high : c[i - 1].high); }
    if (up ? c[i].low < s : c[i].high > s) { up = !up; s = ep; ep = up ? c[i].high : c[i].low; af = step; }
    else if (up ? c[i].high > ep : c[i].low < ep) { ep = up ? c[i].high : c[i].low; af = Math.min(af + step, max); }
    sar[i] = s; dir[i] = up ? 1 : -1;
  }
  return { sar, dir };
}

/**
 * Higher-timeframe EMA built from the loaded candles (no extra fetch). Candles are grouped into buckets of `htfSec`,
 * the EMA runs over bucket closes, and each candle gets the EMA of the last COMPLETED bucket, so there is no look-ahead.
 * Values are NaN until `n` buckets have completed.
 */
export function htfEma(c: Candle[], htfSec: number, n = 20): number[] {
  const out = nan(c.length);
  if (!(htfSec > 0) || c.length === 0) return out;
  const bucketOf = c.map((k) => Math.floor(k.time / htfSec));
  const closes: number[] = [], keys: number[] = [];
  c.forEach((k, i) => { if (i === 0 || bucketOf[i] !== bucketOf[i - 1]) { keys.push(bucketOf[i]); closes.push(k.close); } else closes[closes.length - 1] = k.close; });
  const e = emaArr(closes, n);
  let b = 0;
  for (let i = 0; i < c.length; i++) {
    while (keys[b] !== bucketOf[i]) b++;
    const prev = b - 1; // last completed bucket
    if (prev >= n - 1 && Number.isFinite(e[prev])) out[i] = e[prev];
  }
  return out;
}

/** Session levels from candles, in UTC: previous day high, low, close, today's open, previous week high and low (weeks start Monday UTC). A level is missing when the loaded history does not cover that period. Not exchange session times. */
export function sessionLevels(c: { time: number; open: number; high: number; low: number; close: number }[]): { label: string; price: number }[] {
  if (c.length === 0) return [];
  const DAY = 86400, day = (t: number) => Math.floor(t / DAY), week = (t: number) => Math.floor((day(t) + 3) / 7);
  const last = c[c.length - 1], dToday = day(last.time), wToday = week(last.time);
  const agg = (f: (k: (typeof c)[number]) => boolean) => { let hi = -Infinity, lo = Infinity, cl = NaN, n = 0; for (const k of c) if (f(k)) { hi = Math.max(hi, k.high); lo = Math.min(lo, k.low); cl = k.close; n++; } return n ? { hi, lo, cl } : null; };
  const out: { label: string; price: number }[] = [];
  const dPrev = dToday - 1;
  const pd = agg((k) => day(k.time) === dPrev), today = c.find((k) => day(k.time) === dToday);
  const pw = agg((k) => week(k.time) === wToday - 1);
  if (today) out.push({ label: "DO", price: today.open });
  if (pd) out.push({ label: "PDH", price: pd.hi }, { label: "PDL", price: pd.lo }, { label: "PDC", price: pd.cl });
  if (pw) out.push({ label: "PWH", price: pw.hi }, { label: "PWL", price: pw.lo });
  return out;
}

export type CandlePattern = { i: number; label: string; bias: "bull" | "bear" | "neutral" };
/** Simple rule-based candlestick patterns: doji, hammer, shooting star, bullish and bearish engulfing. Hammer and shooting star need a 3-candle move into them. These are plain rules on one to two candles, not a statistical edge. */
export function candlePatterns(c: { open: number; high: number; low: number; close: number }[], from = 0, to = c.length - 1): CandlePattern[] {
  const out: CandlePattern[] = [];
  for (let i = Math.max(1, from); i <= Math.min(c.length - 1, to); i++) {
    const k = c[i], p = c[i - 1], rng = k.high - k.low, body = Math.abs(k.close - k.open);
    if (!(rng > 0)) continue;
    const up = k.high - Math.max(k.open, k.close), dn = Math.min(k.open, k.close) - k.low;
    const down3 = i >= 4 && c[i - 1].close < c[i - 4].close, up3 = i >= 4 && c[i - 1].close > c[i - 4].close;
    const pb = Math.abs(p.close - p.open);
    if (p.close < p.open && k.close > k.open && k.open <= p.close && k.close >= p.open && body > pb) out.push({ i, label: "Eng+", bias: "bull" });
    else if (p.close > p.open && k.close < k.open && k.open >= p.close && k.close <= p.open && body > pb) out.push({ i, label: "Eng-", bias: "bear" });
    else if (body <= 0.1 * rng) out.push({ i, label: "Doji", bias: "neutral" });
    else if (dn >= 2 * body && up <= 0.25 * rng && down3) out.push({ i, label: "Hammer", bias: "bull" });
    else if (up >= 2 * body && dn <= 0.25 * rng && up3) out.push({ i, label: "Star", bias: "bear" });
  }
  return out;
}
