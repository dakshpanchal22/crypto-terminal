// Pure maths for the Krypto Shesha chart engine: scales, ticks, Renko, volume profile, merging.
// No DOM here, so everything in this file is unit tested.
import type { Candle } from "../types";

export const INTERVAL_SECONDS: Record<string, number> = {
  "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "2h": 7200, "4h": 14400,
  "6h": 21600, "12h": 43200, "1d": 86400, "3d": 259200, "1w": 604800, "1M": 2592000,
};
export const ALL_INTERVALS = Object.keys(INTERVAL_SECONDS);

/** Merge two candle lists by open time. Newer data wins. Result is sorted and unique. */
export function mergeCandles(a: Candle[], b: Candle[]): Candle[] {
  const m = new Map<number, Candle>();
  for (const c of a) m.set(c.time, c);
  for (const c of b) m.set(c.time, c);
  return [...m.values()].sort((x, y) => x.time - y.time);
}

/** Round a raw step to 1, 2, 2.5 or 5 times a power of ten. */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  const n = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return n * p;
}

export function niceTicks(min: number, max: number, count: number): number[] {
  if (!(max > min)) return [min];
  const step = niceStep((max - min) / Math.max(1, count));
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** Push label y-positions apart so they never overlap, keeping them inside [lo, hi]. Input order is preserved, so a
 *  caller can keep drawing its lines at the true positions and only move the text. */
export function spreadLabels(ys: number[], minGap = 12, lo = -Infinity, hi = Infinity): number[] {
  const n = ys.length;
  if (n === 0) return [];
  if (n === 1) return [Math.max(lo, Math.min(hi, ys[0]))];
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = order.map((o) => o.y);
  for (let k = 1; k < n; k++) if (out[k] - out[k - 1] < minGap) out[k] = out[k - 1] + minGap;
  if (out[n - 1] > hi) {
    out[n - 1] = hi;
    for (let k = n - 2; k >= 0; k--) if (out[k + 1] - out[k] < minGap) out[k] = out[k + 1] - minGap;
    if (out[0] < lo) { const shift = lo - out[0]; for (let k = 0; k < n; k++) out[k] += shift; }
  }
  const res = new Array<number>(n);
  order.forEach((o, k) => { res[o.i] = out[k]; });
  return res;
}

/** Decimal places that make a price readable for its size. */
export function priceDecimals(p: number): number {
  const a = Math.abs(p);
  if (a >= 1000) return 2;
  if (a >= 10) return 2;
  if (a >= 1) return 3;
  if (a >= 0.1) return 4;
  if (a >= 0.01) return 5;
  return 7;
}
export function fmtPrice(p: number): string {
  if (!Number.isFinite(p)) return "-";
  return p.toLocaleString("en-US", { minimumFractionDigits: priceDecimals(p), maximumFractionDigits: priceDecimals(p) });
}
export function fmtVol(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (v / 1e3).toFixed(2) + "K";
  return v.toFixed(2);
}

export type Scale = { y: (p: number) => number; p: (y: number) => number; log: boolean };
/** Map prices to pixels. Log scale falls back to linear when the range touches zero or below. */
export function makeScale(min: number, max: number, top: number, height: number, wantLog: boolean): Scale {
  const log = wantLog && min > 0 && max > 0;
  const f = log ? Math.log : (v: number) => v;
  const inv = log ? Math.exp : (v: number) => v;
  const lo = f(min), hi = f(max), span = hi - lo || 1;
  return { log, y: (p) => top + height - ((f(p) - lo) / span) * height, p: (y) => inv(lo + ((top + height - y) / height) * span) };
}

/** Price range of the visible candles with some padding. */
export function priceRange(c: Candle[], lo: number, hi: number, pad = 0.06): { min: number; max: number } | null {
  let min = Infinity, max = -Infinity;
  for (let i = Math.max(0, lo); i <= Math.min(c.length - 1, hi); i++) { if (c[i].low < min) min = c[i].low; if (c[i].high > max) max = c[i].high; }
  if (!Number.isFinite(min)) return null;
  if (max === min) { max += Math.abs(max) * 0.01 || 1; min -= Math.abs(min) * 0.01 || 1; }
  const d = (max - min) * pad;
  return { min: min - d, max: max + d };
}

/** Average true range over the last `n` candles. */
export function atr(c: Candle[], n = 14): number {
  if (c.length < 2) return 0;
  const from = Math.max(1, c.length - n);
  let s = 0, k = 0;
  for (let i = from; i < c.length; i++) { s += Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close)); k++; }
  return k ? s / k : 0;
}

/** Renko bricks from closes. A reversal needs a full extra brick. Volume goes on the first brick a candle makes. */
/** Three-line break (or n-line break): a new line only when the close breaks the extreme of the last `n` lines, so small moves are filtered out. At most one line per source candle. */
export function lineBreak(c: Candle[], n = 3): Candle[] {
  if (c.length < 2) return [];
  const out: Candle[] = [];
  const push = (k: Candle, o: number, cl: number) => out.push({ time: k.time, open: o, close: cl, high: Math.max(o, cl), low: Math.min(o, cl), volume: k.volume });
  push(c[1], c[0].close, c[1].close);
  if (out[0].open === out[0].close) out.pop();
  for (let i = 2; i < c.length; i++) {
    const k = c[i], last = out[out.length - 1];
    if (!last) { if (k.close !== c[0].close) push(k, c[0].close, k.close); continue; }
    const up = last.close > last.open;
    const recent = out.slice(-n);
    const hi = Math.max(...recent.map((l) => l.high)), lo = Math.min(...recent.map((l) => l.low));
    if (up) { if (k.close > last.close) push(k, last.close, k.close); else if (k.close < lo) push(k, last.open, k.close); }
    else { if (k.close < last.close) push(k, last.close, k.close); else if (k.close > hi) push(k, last.open, k.close); }
  }
  return out;
}
export function renko(c: Candle[], brick: number): Candle[] {
  if (c.length === 0 || !(brick > 0)) return [];
  const out: Candle[] = [];
  let level = c[0].close;
  const push = (t: number, o: number, cl: number, v: number) => out.push({ time: t, open: o, close: cl, high: Math.max(o, cl), low: Math.min(o, cl), volume: v });
  for (const k of c) {
    let vol = k.volume;
    const add = (o: number, cl: number) => { push(k.time, o, cl, vol); vol = 0; };
    const last = out[out.length - 1];
    if (!last) {
      while (k.close >= level + brick) { add(level, level + brick); level += brick; }
      while (k.close <= level - brick) { add(level, level - brick); level -= brick; }
      continue;
    }
    let up = last.close > last.open;
    let cur = last.close;
    if (up && k.close <= last.open - brick) { add(last.open, last.open - brick); cur = last.open - brick; up = false; }
    else if (!up && k.close >= last.open + brick) { add(last.open, last.open + brick); cur = last.open + brick; up = true; }
    if (up) while (k.close >= cur + brick) { add(cur, cur + brick); cur += brick; }
    else while (k.close <= cur - brick) { add(cur, cur - brick); cur -= brick; }
  }
  return out;
}

/** Point and Figure columns (close-based, box-aligned, n-box reversal). One Candle per column: an up column (X) has open = bottom edge and close = top edge, a down column (O) the reverse. This is an approximation: real P&F has no time axis, and here each column is placed at the candle where it started. Uses closes only, not highs and lows. */
export function pointFigure(c: Candle[], box: number, rev = 3): Candle[] {
  if (c.length < 2 || !(box > 0)) return [];
  const ix = (p: number) => Math.floor(p / box + 1e-9);
  type Col = { up: boolean; lo: number; hi: number; time: number; vol: number };
  const cols: Col[] = [];
  const i0 = ix(c[0].close);
  let vol = c[0].volume;
  for (let n = 1; n < c.length; n++) {
    const k = c[n], i = ix(k.close); vol += k.volume;
    const last = cols[cols.length - 1];
    if (!last) {
      if (i > i0) { cols.push({ up: true, lo: i0, hi: i, time: k.time, vol }); vol = 0; }
      else if (i < i0) { cols.push({ up: false, lo: i, hi: i0, time: k.time, vol }); vol = 0; }
      continue;
    }
    if (last.up) {
      if (i > last.hi) { last.hi = i; last.vol += vol; vol = 0; }
      else if (i <= last.hi - rev) { cols.push({ up: false, lo: i, hi: last.hi - 1, time: k.time, vol }); vol = 0; }
    } else {
      if (i < last.lo) { last.lo = i; last.vol += vol; vol = 0; }
      else if (i >= last.lo + rev) { cols.push({ up: true, lo: last.lo + 1, hi: i, time: k.time, vol }); vol = 0; }
    }
  }
  return cols.map((q) => { const bot = q.lo * box, top = (q.hi + 1) * box; return { time: q.time, open: q.up ? bot : top, close: q.up ? top : bot, high: top, low: bot, volume: q.vol }; });
}

/** Kagi lines from closes: the line keeps its direction until price reverses by `rev` (price units). One Candle per line: open = where it started, close = where it ended. Approximation: closes only, one slot per line, no true time axis. */
export function kagi(c: Candle[], rev: number): Candle[] {
  if (c.length < 2 || !(rev > 0)) return [];
  const out: Candle[] = [];
  let dir = 0, start = c[0].close, ext = start, t = c[0].time, vol = c[0].volume;
  for (let n = 1; n < c.length; n++) {
    const p = c[n].close; vol += c[n].volume;
    if (dir === 0) { if (p >= start + rev) { dir = 1; ext = p; t = c[n].time; } else if (p <= start - rev) { dir = -1; ext = p; t = c[n].time; } continue; }
    if (dir === 1) {
      if (p > ext) { ext = p; t = c[n].time; }
      else if (p <= ext - rev) { out.push({ time: t, open: start, close: ext, high: ext, low: start, volume: vol }); vol = 0; start = ext; ext = p; dir = -1; t = c[n].time; }
    } else {
      if (p < ext) { ext = p; t = c[n].time; }
      else if (p >= ext + rev) { out.push({ time: t, open: start, close: ext, high: start, low: ext, volume: vol }); vol = 0; start = ext; ext = p; dir = 1; t = c[n].time; }
    }
  }
  if (dir !== 0) out.push({ time: t, open: start, close: ext, high: Math.max(start, ext), low: Math.min(start, ext), volume: vol });
  return out;
}
/** Thick (yang) or thin (yin) flag per Kagi line: thick after a close above the prior swing high, thin after a close below the prior swing low. */
export function kagiThick(k: Candle[]): boolean[] {
  const r: boolean[] = [];
  for (let i = 0; i < k.length; i++) {
    const up = k[i].close > k[i].open;
    if (i === 0) { r.push(up); continue; }
    const pv = k[i - 1].open;
    r.push(up ? (k[i].close > pv ? true : r[i - 1]) : (k[i].close < pv ? false : r[i - 1]));
  }
  return r;
}

/** Volume profile of a candle range. Each candle's volume is spread evenly over its low-high range. This is an approximation from candles, not tick data. */
export function volumeProfile(c: Candle[], from: number, to: number, buckets = 48): { lo: number; hi: number; total: number[]; up: number[] } | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.max(0, from); i <= Math.min(c.length - 1, to); i++) { lo = Math.min(lo, c[i].low); hi = Math.max(hi, c[i].high); }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / buckets;
  const total = new Array<number>(buckets).fill(0), up = new Array<number>(buckets).fill(0);
  for (let i = Math.max(0, from); i <= Math.min(c.length - 1, to); i++) {
    const k = c[i];
    const a = Math.min(buckets - 1, Math.floor((k.low - lo) / step)), b = Math.min(buckets - 1, Math.floor((k.high - lo) / step));
    const n = b - a + 1;
    for (let j = a; j <= b; j++) { total[j] += k.volume / n; if (k.close >= k.open) up[j] += k.volume / n; }
  }
  return { lo, hi, total, up };
}

/** Fractional bar index for a timestamp (seconds). Outside the data it extrapolates using the interval. */
export function timeToIndex(times: number[], t: number, step: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (t <= times[0]) return (t - times[0]) / step;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / step;
  let l = 0, h = n - 1;
  while (h - l > 1) { const m = (l + h) >> 1; if (times[m] <= t) l = m; else h = m; }
  return l + (t - times[l]) / (times[h] - times[l] || 1);
}
export function indexToTime(times: number[], i: number, step: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (i <= 0) return times[0] + i * step;
  if (i >= n - 1) return times[n - 1] + (i - (n - 1)) * step;
  const l = Math.floor(i);
  return times[l] + (i - l) * (times[l + 1] - times[l]);
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");
export function fmtTimeLabel(t: number, step: number, prev: number | null): string {
  const d = new Date(t * 1000);
  const day = `${d.getDate()} ${MON[d.getMonth()]}`;
  if (step >= 86400) {
    const pd = prev === null ? null : new Date(prev * 1000);
    return pd && pd.getFullYear() === d.getFullYear() ? day : `${day} ${d.getFullYear()}`;
  }
  if (prev !== null && new Date(prev * 1000).getDate() !== d.getDate()) return day;
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
export function fmtFull(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** Point of control and the 70% value area of a volume profile, as prices (bucket edges). */
export function profileStats(vp: { lo: number; hi: number; total: number[] }): { poc: number; vah: number; val: number } {
  const n = vp.total.length, bh = (vp.hi - vp.lo) / n, sum = vp.total.reduce((a, b) => a + b, 0);
  let p = 0; for (let j = 1; j < n; j++) if (vp.total[j] > vp.total[p]) p = j;
  let lo = p, hi = p, acc = vp.total[p];
  while (acc < sum * 0.7 && (lo > 0 || hi < n - 1)) {
    const dn = lo > 0 ? vp.total[lo - 1] : -1, upv = hi < n - 1 ? vp.total[hi + 1] : -1;
    if (upv >= dn) { hi++; acc += vp.total[hi]; } else { lo--; acc += vp.total[lo]; }
  }
  return { poc: vp.lo + bh * (p + 0.5), vah: vp.lo + bh * (hi + 1), val: vp.lo + bh * lo };
}

/** Footprint-style split of one candle's volume across price bins. Not real bid/ask data: the buy/sell split comes
 *  from where the candle closed inside its range, and each side is weighted towards the end of the range it pushes
 *  towards. Returns per-bin buy and sell volume, low bin first. */
export function footprintBins(k: Candle, bins = 8): { buy: number[]; sell: number[] } {
  const n = Math.max(1, Math.round(bins)), buy = new Array<number>(n).fill(0), sell = new Array<number>(n).fill(0);
  if (!(k.high > k.low) || !(k.volume > 0)) { buy[n - 1] = k.volume; return { buy, sell }; }
  const buyShare = Math.min(1, Math.max(0, (k.close - k.low) / (k.high - k.low)));
  let wb = 0, ws = 0;
  for (let j = 0; j < n; j++) { const t = (j + 0.5) / n; wb += t; ws += 1 - t; }
  for (let j = 0; j < n; j++) {
    const t = (j + 0.5) / n;
    buy[j] = (k.volume * buyShare * t) / wb;
    sell[j] = (k.volume * (1 - buyShare) * (1 - t)) / ws;
  }
  return { buy, sell };
}

/** A mark's own timestamp can fall outside the candles on screen: the chart is live, and a visitor can scroll back
 *  to older bars while the fill that was made today sits past the right edge. A fill the book really made is not
 *  something to drop silently, so pin its arrow to the edge it lies past and say which way it points. */
export function pinMarkX(rawX: number, plotW: number): { x: number; lead: string } {
  if (!Number.isFinite(rawX)) return { x: 2, lead: "" };
  if (rawX < 2) return { x: 2, lead: "\u25c0 " };
  if (rawX > plotW - 2) return { x: Math.max(2, plotW - 2), lead: "\u25b6 " };
  return { x: rawX, lead: "" };
}
 *  caller can keep drawing its lines at the true positions and only move the text. */
export function spreadLabels(ys: number[], minGap = 12, lo = -Infinity, hi = Infinity): number[] {
  const n = ys.length;
  if (n === 0) return [];
  if (n === 1) return [Math.max(lo, Math.min(hi, ys[0]))];
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = order.map((o) => o.y);
  for (let k = 1; k < n; k++) if (out[k] - out[k - 1] < minGap) out[k] = out[k - 1] + minGap;
  if (out[n - 1] > hi) {
    out[n - 1] = hi;
    for (let k = n - 2; k >= 0; k--) if (out[k + 1] - out[k] < minGap) out[k] = out[k + 1] - minGap;
    if (out[0] < lo) { const shift = lo - out[0]; for (let k = 0; k < n; k++) out[k] += shift; }
  }
  const res = new Array<number>(n);
  order.forEach((o, k) => { res[o.i] = out[k]; });
  return res;
}

/** Decimal places that make a price readable for its size. */
export function priceDecimals(p: number): number {
  const a = Math.abs(p);
  if (a >= 1000) return 2;
  if (a >= 10) return 2;
  if (a >= 1) return 3;
  if (a >= 0.1) return 4;
  if (a >= 0.01) return 5;
  return 7;
}
export function fmtPrice(p: number): string {
  if (!Number.isFinite(p)) return "-";
  return p.toLocaleString("en-US", { minimumFractionDigits: priceDecimals(p), maximumFractionDigits: priceDecimals(p) });
}
export function fmtVol(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (v / 1e3).toFixed(2) + "K";
  return v.toFixed(2);
}

export type Scale = { y: (p: number) => number; p: (y: number) => number; log: boolean };
/** Map prices to pixels. Log scale falls back to linear when the range touches zero or below. */
export function makeScale(min: number, max: number, top: number, height: number, wantLog: boolean): Scale {
  const log = wantLog && min > 0 && max > 0;
  const f = log ? Math.log : (v: number) => v;
  const inv = log ? Math.exp : (v: number) => v;
  const lo = f(min), hi = f(max), span = hi - lo || 1;
  return { log, y: (p) => top + height - ((f(p) - lo) / span) * height, p: (y) => inv(lo + ((top + height - y) / height) * span) };
}

/** Price range of the visible candles with some padding. */
export function priceRange(c: Candle[], lo: number, hi: number, pad = 0.06): { min: number; max: number } | null {
  let min = Infinity, max = -Infinity;
  for (let i = Math.max(0, lo); i <= Math.min(c.length - 1, hi); i++) { if (c[i].low < min) min = c[i].low; if (c[i].high > max) max = c[i].high; }
  if (!Number.isFinite(min)) return null;
  if (max === min) { max += Math.abs(max) * 0.01 || 1; min -= Math.abs(min) * 0.01 || 1; }
  const d = (max - min) * pad;
  return { min: min - d, max: max + d };
}

/** Average true range over the last `n` candles. */
export function atr(c: Candle[], n = 14): number {
  if (c.length < 2) return 0;
  const from = Math.max(1, c.length - n);
  let s = 0, k = 0;
  for (let i = from; i < c.length; i++) { s += Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close)); k++; }
  return k ? s / k : 0;
}

/** Renko bricks from closes. A reversal needs a full extra brick. Volume goes on the first brick a candle makes. */
/** Three-line break (or n-line break): a new line only when the close breaks the extreme of the last `n` lines, so small moves are filtered out. At most one line per source candle. */
export function lineBreak(c: Candle[], n = 3): Candle[] {
  if (c.length < 2) return [];
  const out: Candle[] = [];
  const push = (k: Candle, o: number, cl: number) => out.push({ time: k.time, open: o, close: cl, high: Math.max(o, cl), low: Math.min(o, cl), volume: k.volume });
  push(c[1], c[0].close, c[1].close);
  if (out[0].open === out[0].close) out.pop();
  for (let i = 2; i < c.length; i++) {
    const k = c[i], last = out[out.length - 1];
    if (!last) { if (k.close !== c[0].close) push(k, c[0].close, k.close); continue; }
    const up = last.close > last.open;
    const recent = out.slice(-n);
    const hi = Math.max(...recent.map((l) => l.high)), lo = Math.min(...recent.map((l) => l.low));
    if (up) { if (k.close > last.close) push(k, last.close, k.close); else if (k.close < lo) push(k, last.open, k.close); }
    else { if (k.close < last.close) push(k, last.close, k.close); else if (k.close > hi) push(k, last.open, k.close); }
  }
  return out;
}
export function renko(c: Candle[], brick: number): Candle[] {
  if (c.length === 0 || !(brick > 0)) return [];
  const out: Candle[] = [];
  let level = c[0].close;
  const push = (t: number, o: number, cl: number, v: number) => out.push({ time: t, open: o, close: cl, high: Math.max(o, cl), low: Math.min(o, cl), volume: v });
  for (const k of c) {
    let vol = k.volume;
    const add = (o: number, cl: number) => { push(k.time, o, cl, vol); vol = 0; };
    const last = out[out.length - 1];
    if (!last) {
      while (k.close >= level + brick) { add(level, level + brick); level += brick; }
      while (k.close <= level - brick) { add(level, level - brick); level -= brick; }
      continue;
    }
    let up = last.close > last.open;
    let cur = last.close;
    if (up && k.close <= last.open - brick) { add(last.open, last.open - brick); cur = last.open - brick; up = false; }
    else if (!up && k.close >= last.open + brick) { add(last.open, last.open + brick); cur = last.open + brick; up = true; }
    if (up) while (k.close >= cur + brick) { add(cur, cur + brick); cur += brick; }
    else while (k.close <= cur - brick) { add(cur, cur - brick); cur -= brick; }
  }
  return out;
}

/** Point and Figure columns (close-based, box-aligned, n-box reversal). One Candle per column: an up column (X) has open = bottom edge and close = top edge, a down column (O) the reverse. This is an approximation: real P&F has no time axis, and here each column is placed at the candle where it started. Uses closes only, not highs and lows. */
export function pointFigure(c: Candle[], box: number, rev = 3): Candle[] {
  if (c.length < 2 || !(box > 0)) return [];
  const ix = (p: number) => Math.floor(p / box + 1e-9);
  type Col = { up: boolean; lo: number; hi: number; time: number; vol: number };
  const cols: Col[] = [];
  const i0 = ix(c[0].close);
  let vol = c[0].volume;
  for (let n = 1; n < c.length; n++) {
    const k = c[n], i = ix(k.close); vol += k.volume;
    const last = cols[cols.length - 1];
    if (!last) {
      if (i > i0) { cols.push({ up: true, lo: i0, hi: i, time: k.time, vol }); vol = 0; }
      else if (i < i0) { cols.push({ up: false, lo: i, hi: i0, time: k.time, vol }); vol = 0; }
      continue;
    }
    if (last.up) {
      if (i > last.hi) { last.hi = i; last.vol += vol; vol = 0; }
      else if (i <= last.hi - rev) { cols.push({ up: false, lo: i, hi: last.hi - 1, time: k.time, vol }); vol = 0; }
    } else {
      if (i < last.lo) { last.lo = i; last.vol += vol; vol = 0; }
      else if (i >= last.lo + rev) { cols.push({ up: true, lo: last.lo + 1, hi: i, time: k.time, vol }); vol = 0; }
    }
  }
  return cols.map((q) => { const bot = q.lo * box, top = (q.hi + 1) * box; return { time: q.time, open: q.up ? bot : top, close: q.up ? top : bot, high: top, low: bot, volume: q.vol }; });
}

/** Kagi lines from closes: the line keeps its direction until price reverses by `rev` (price units). One Candle per line: open = where it started, close = where it ended. Approximation: closes only, one slot per line, no true time axis. */
export function kagi(c: Candle[], rev: number): Candle[] {
  if (c.length < 2 || !(rev > 0)) return [];
  const out: Candle[] = [];
  let dir = 0, start = c[0].close, ext = start, t = c[0].time, vol = c[0].volume;
  for (let n = 1; n < c.length; n++) {
    const p = c[n].close; vol += c[n].volume;
    if (dir === 0) { if (p >= start + rev) { dir = 1; ext = p; t = c[n].time; } else if (p <= start - rev) { dir = -1; ext = p; t = c[n].time; } continue; }
    if (dir === 1) {
      if (p > ext) { ext = p; t = c[n].time; }
      else if (p <= ext - rev) { out.push({ time: t, open: start, close: ext, high: ext, low: start, volume: vol }); vol = 0; start = ext; ext = p; dir = -1; t = c[n].time; }
    } else {
      if (p < ext) { ext = p; t = c[n].time; }
      else if (p >= ext + rev) { out.push({ time: t, open: start, close: ext, high: start, low: ext, volume: vol }); vol = 0; start = ext; ext = p; dir = 1; t = c[n].time; }
    }
  }
  if (dir !== 0) out.push({ time: t, open: start, close: ext, high: Math.max(start, ext), low: Math.min(start, ext), volume: vol });
  return out;
}
/** Thick (yang) or thin (yin) flag per Kagi line: thick after a close above the prior swing high, thin after a close below the prior swing low. */
export function kagiThick(k: Candle[]): boolean[] {
  const r: boolean[] = [];
  for (let i = 0; i < k.length; i++) {
    const up = k[i].close > k[i].open;
    if (i === 0) { r.push(up); continue; }
    const pv = k[i - 1].open;
    r.push(up ? (k[i].close > pv ? true : r[i - 1]) : (k[i].close < pv ? false : r[i - 1]));
  }
  return r;
}

/** Volume profile of a candle range. Each candle's volume is spread evenly over its low-high range. This is an approximation from candles, not tick data. */
export function volumeProfile(c: Candle[], from: number, to: number, buckets = 48): { lo: number; hi: number; total: number[]; up: number[] } | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.max(0, from); i <= Math.min(c.length - 1, to); i++) { lo = Math.min(lo, c[i].low); hi = Math.max(hi, c[i].high); }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / buckets;
  const total = new Array<number>(buckets).fill(0), up = new Array<number>(buckets).fill(0);
  for (let i = Math.max(0, from); i <= Math.min(c.length - 1, to); i++) {
    const k = c[i];
    const a = Math.min(buckets - 1, Math.floor((k.low - lo) / step)), b = Math.min(buckets - 1, Math.floor((k.high - lo) / step));
    const n = b - a + 1;
    for (let j = a; j <= b; j++) { total[j] += k.volume / n; if (k.close >= k.open) up[j] += k.volume / n; }
  }
  return { lo, hi, total, up };
}

/** Fractional bar index for a timestamp (seconds). Outside the data it extrapolates using the interval. */
export function timeToIndex(times: number[], t: number, step: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (t <= times[0]) return (t - times[0]) / step;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / step;
  let l = 0, h = n - 1;
  while (h - l > 1) { const m = (l + h) >> 1; if (times[m] <= t) l = m; else h = m; }
  return l + (t - times[l]) / (times[h] - times[l] || 1);
}
export function indexToTime(times: number[], i: number, step: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (i <= 0) return times[0] + i * step;
  if (i >= n - 1) return times[n - 1] + (i - (n - 1)) * step;
  const l = Math.floor(i);
  return times[l] + (i - l) * (times[l + 1] - times[l]);
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");
export function fmtTimeLabel(t: number, step: number, prev: number | null): string {
  const d = new Date(t * 1000);
  const day = `${d.getDate()} ${MON[d.getMonth()]}`;
  if (step >= 86400) {
    const pd = prev === null ? null : new Date(prev * 1000);
    return pd && pd.getFullYear() === d.getFullYear() ? day : `${day} ${d.getFullYear()}`;
  }
  if (prev !== null && new Date(prev * 1000).getDate() !== d.getDate()) return day;
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
export function fmtFull(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** Point of control and the 70% value area of a volume profile, as prices (bucket edges). */
export function profileStats(vp: { lo: number; hi: number; total: number[] }): { poc: number; vah: number; val: number } {
  const n = vp.total.length, bh = (vp.hi - vp.lo) / n, sum = vp.total.reduce((a, b) => a + b, 0);
  let p = 0; for (let j = 1; j < n; j++) if (vp.total[j] > vp.total[p]) p = j;
  let lo = p, hi = p, acc = vp.total[p];
  while (acc < sum * 0.7 && (lo > 0 || hi < n - 1)) {
    const dn = lo > 0 ? vp.total[lo - 1] : -1, upv = hi < n - 1 ? vp.total[hi + 1] : -1;
    if (upv >= dn) { hi++; acc += vp.total[hi]; } else { lo--; acc += vp.total[lo]; }
  }
  return { poc: vp.lo + bh * (p + 0.5), vah: vp.lo + bh * (hi + 1), val: vp.lo + bh * lo };
}

/** Footprint-style split of one candle's volume across price bins. Not real bid/ask data: the buy/sell split comes
 *  from where the candle closed inside its range, and each side is weighted towards the end of the range it pushes
 *  towards. Returns per-bin buy and sell volume, low bin first. */
export function footprintBins(k: Candle, bins = 8): { buy: number[]; sell: number[] } {
  const n = Math.max(1, Math.round(bins)), buy = new Array<number>(n).fill(0), sell = new Array<number>(n).fill(0);
  if (!(k.high > k.low) || !(k.volume > 0)) { buy[n - 1] = k.volume; return { buy, sell }; }
  const buyShare = Math.min(1, Math.max(0, (k.close - k.low) / (k.high - k.low)));
  let wb = 0, ws = 0;
  for (let j = 0; j < n; j++) { const t = (j + 0.5) / n; wb += t; ws += 1 - t; }
  for (let j = 0; j < n; j++) {
    const t = (j + 0.5) / n;
    buy[j] = (k.volume * buyShare * t) / wb;
    sell[j] = (k.volume * (1 - buyShare) * (1 - t)) / ws;
  }
  return { buy, sell };
}

/** A mark's own timestamp can fall outside the candles on screen: the chart is live, and a visitor can scroll back
 *  to older bars while the fill that was made today sits past the right edge. A fill the book really made is not
 *  something to drop silently, so pin its arrow to the edge it lies past and say which way it points. */
export function pinMarkX(rawX: number, plotW: number): { x: number; lead: string } {
  if (!Number.isFinite(rawX)) return { x: 2, lead: "" };
  if (rawX < 2) return { x: 2, lead: "\u25c0 " };
  if (rawX > plotW - 2) return { x: Math.max(2, plotW - 2), lead: "\u25b6 " };
  return { x: rawX, lead: "" };
}
 *  caller can keep drawing its lines at the true positions and only move the text. */
export function spreadLabels(ys: number[], minGap = 12, lo = -Infinity, hi = Infinity): number[] {
  const n = ys.length;
  if (n === 0) return [];
  if (n === 1) return [Math.max(lo, Math.min(hi, ys[0]))];
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = order.map((o) => o.y);
  for (let k = 1; k < n; k++) if (out[k] - out[k - 1] < minGap) out[k] = out[k - 1] + minGap;
  if (out[n - 1] > hi) {
    out[n - 1] = hi;
    for (let k = n - 2; k >= 0; k--) if (out[k + 1] - out[k] < minGap) out[k] = out[k + 1] - minGap;
    if (out[0] < lo) { const shift = lo - out[0]; for (let k = 0; k < n; k++) out[k] += shift; }
  }
  const res = new Array<number>(n);
  order.forEach((o, k) => { res[o.i] = out[k]; });
  return res;
}

/** Decimal places that make a price readable for its size. */
export function priceDecimals(p: number): number {
  const a = Math.abs(p);
  if (a >= 1000) return 2;
  if (a >= 10) return 2;
  if (a >= 1) return 3;
  if (a >= 0.1) return 4;
  if (a >= 0.01) return 5;
  return 7;
}
export function fmtPrice(p: number): string {
  if (!Number.isFinite(p)) return "-";
  return p.toLocaleString("en-US", { minimumFractionDigits: priceDecimals(p), maximumFractionDigits: priceDecimals(p) });
}
export function fmtVol(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (v / 1e3).toFixed(2) + "K";
  return v.toFixed(2);
}

export type Scale = { y: (p: number) => number; p: (y: number) => number; log: boolean };
/** Map prices to pixels. Log scale falls back to linear when the range touches zero or below. */
export function makeScale(min: number, max: number, top: number, height: number, wantLog: boolean): Scale {
  const log = wantLog && min > 0 && max > 0;
  const f = log ? Math.log : (v: number) => v;
  const inv = log ? Math.exp : (v: number) => v;
  const lo = f(min), hi = f(max), span = hi - lo || 1;
  return { log, y: (p) => top + height - ((f(p) - lo) / span) * height, p: (y) => inv(lo + ((top + height - y) / height) * span) };
}

/** Price range of the visible candles with some padding. */
export function priceRange(c: Candle[], lo: number, hi: number, pad = 0.06): { min: number; max: number } | null {
  let min = Infinity, max = -Infinity;
  for (let i = Math.max(0, lo); i <= Math.min(c.length - 1, hi); i++) { if (c[i].low < min) min = c[i].low; if (c[i].high > max) max = c[i].high; }
  if (!Number.isFinite(min)) return null;
  if (max === min) { max += Math.abs(max) * 0.01 || 1; min -= Math.abs(min) * 0.01 || 1; }
  const d = (max - min) * pad;
  return { min: min - d, max: max + d };
}

/** Average true range over the last `n` candles. */
export function atr(c: Candle[], n = 14): number {
  if (c.length < 2) return 0;
  const from = Math.max(1, c.length - n);
  let s = 0, k = 0;
  for (let i = from; i < c.length; i++) { s += Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close)); k++; }
  return k ? s / k : 0;
}

/** Renko bricks from closes. A reversal needs a full extra brick. Volume goes on the first brick a candle makes. */
/** Three-line break (or n-line break): a new line only when the close breaks the extreme of the last `n` lines, so small moves are filtered out. At most one line per source candle. */
export function lineBreak(c: Candle[], n = 3): Candle[] {
  if (c.length < 2) return [];
  const out: Candle[] = [];
  const push = (k: Candle, o: number, cl: number) => out.push({ time: k.time, open: o, close: cl, high: Math.max(o, cl), low: Math.min(o, cl), volume: k.volume });
  push(c[1], c[0].close, c[1].close);
  if (out[0].open === out[0].close) out.pop();
  for (let i = 2; i < c.length; i++) {
    const k = c[i], last = out[out.length - 1];
    if (!last) { if (k.close !== c[0].close) push(k, c[0].close, k.close); continue; }
    const up = last.close > last.open;
    const recent = out.slice(-n);
    const hi = Math.max(...recent.map((l) => l.high)), lo = Math.min(...recent.map((l) => l.low));
    if (up) { if (k.close > last.close) push(k, last.close, k.close); else if (k.close < lo) push(k, last.open, k.close); }
    else { if (k.close < last.close) push(k, last.close, k.close); else if (k.close > hi) push(k, last.open, k.close); }
  }
  return out;
}
export function renko(c: Candle[], brick: number): Candle[] {
  if (c.length === 0 || !(brick > 0)) return [];
  const out: Candle[] = [];
  let level = c[0].close;
  const push = (t: number, o: number, cl: number, v: number) => out.push({ time: t, open: o, close: cl, high: Math.max(o, cl), low: Math.min(o, cl), volume: v });
  for (const k of c) {
    let vol = k.volume;
    const add = (o: number, cl: number) => { push(k.time, o, cl, vol); vol = 0; };
    const last = out[out.length - 1];
    if (!last) {
      while (k.close >= level + brick) { add(level, level + brick); level += brick; }
      while (k.close <= level - brick) { add(level, level - brick); level -= brick; }
      continue;
    }
    let up = last.close > last.open;
    let cur = last.close;
    if (up && k.close <= last.open - brick) { add(last.open, last.open - brick); cur = last.open - brick; up = false; }
    else if (!up && k.close >= last.open + brick) { add(last.open, last.open + brick); cur = last.open + brick; up = true; }
    if (up) while (k.close >= cur + brick) { add(cur, cur + brick); cur += brick; }
    else while (k.close <= cur - brick) { add(cur, cur - brick); cur -= brick; }
  }
  return out;
}

/** Point and Figure columns (close-based, box-aligned, n-box reversal). One Candle per column: an up column (X) has open = bottom edge and close = top edge, a down column (O) the reverse. This is an approximation: real P&F has no time axis, and here each column is placed at the candle where it started. Uses closes only, not highs and lows. */
export function pointFigure(c: Candle[], box: number, rev = 3): Candle[] {
  if (c.length < 2 || !(box > 0)) return [];
  const ix = (p: number) => Math.floor(p / box + 1e-9);
  type Col = { up: boolean; lo: number; hi: number; time: number; vol: number };
  const cols: Col[] = [];
  const i0 = ix(c[0].close);
  let vol = c[0].volume;
  for (let n = 1; n < c.length; n++) {
    const k = c[n], i = ix(k.close); vol += k.volume;
    const last = cols[cols.length - 1];
    if (!last) {
      if (i > i0) { cols.push({ up: true, lo: i0, hi: i, time: k.time, vol }); vol = 0; }
      else if (i < i0) { cols.push({ up: false, lo: i, hi: i0, time: k.time, vol }); vol = 0; }
      continue;
    }
    if (last.up) {
      if (i > last.hi) { last.hi = i; last.vol += vol; vol = 0; }
      else if (i <= last.hi - rev) { cols.push({ up: false, lo: i, hi: last.hi - 1, time: k.time, vol }); vol = 0; }
    } else {
      if (i < last.lo) { last.lo = i; last.vol += vol; vol = 0; }
      else if (i >= last.lo + rev) { cols.push({ up: true, lo: last.lo + 1, hi: i, time: k.time, vol }); vol = 0; }
    }
  }
  return cols.map((q) => { const bot = q.lo * box, top = (q.hi + 1) * box; return { time: q.time, open: q.up ? bot : top, close: q.up ? top : bot, high: top, low: bot, volume: q.vol }; });
}

/** Kagi lines from closes: the line keeps its direction until price reverses by `rev` (price units). One Candle per line: open = where it started, close = where it ended. Approximation: closes only, one slot per line, no true time axis. */
export function kagi(c: Candle[], rev: number): Candle[] {
  if (c.length < 2 || !(rev > 0)) return [];
  const out: Candle[] = [];
  let dir = 0, start = c[0].close, ext = start, t = c[0].time, vol = c[0].volume;
  for (let n = 1; n < c.length; n++) {
    const p = c[n].close; vol += c[n].volume;
    if (dir === 0) { if (p >= start + rev) { dir = 1; ext = p; t = c[n].time; } else if (p <= start - rev) { dir = -1; ext = p; t = c[n].time; } continue; }
    if (dir === 1) {
      if (p > ext) { ext = p; t = c[n].time; }
      else if (p <= ext - rev) { out.push({ time: t, open: start, close: ext, high: ext, low: start, volume: vol }); vol = 0; start = ext; ext = p; dir = -1; t = c[n].time; }
    } else {
      if (p < ext) { ext = p; t = c[n].time; }
      else if (p >= ext + rev) { out.push({ time: t, open: start, close: ext, high: start, low: ext, volume: vol }); vol = 0; start = ext; ext = p; dir = 1; t = c[n].time; }
    }
  }
  if (dir !== 0) out.push({ time: t, open: start, close: ext, high: Math.max(start, ext), low: Math.min(start, ext), volume: vol });
  return out;
}
/** Thick (yang) or thin (yin) flag per Kagi line: thick after a close above the prior swing high, thin after a close below the prior swing low. */
export function kagiThick(k: Candle[]): boolean[] {
  const r: boolean[] = [];
  for (let i = 0; i < k.length; i++) {
    const up = k[i].close > k[i].open;
    if (i === 0) { r.push(up); continue; }
    const pv = k[i - 1].open;
    r.push(up ? (k[i].close > pv ? true : r[i - 1]) : (k[i].close < pv ? false : r[i - 1]));
  }
  return r;
}

/** Volume profile of a candle range. Each candle's volume is spread evenly over its low-high range. This is an approximation from candles, not tick data. */
export function volumeProfile(c: Candle[], from: number, to: number, buckets = 48): { lo: number; hi: number; total: number[]; up: number[] } | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.max(0, from); i <= Math.min(c.length - 1, to); i++) { lo = Math.min(lo, c[i].low); hi = Math.max(hi, c[i].high); }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / buckets;
  const total = new Array<number>(buckets).fill(0), up = new Array<number>(buckets).fill(0);
  for (let i = Math.max(0, from); i <= Math.min(c.length - 1, to); i++) {
    const k = c[i];
    const a = Math.min(buckets - 1, Math.floor((k.low - lo) / step)), b = Math.min(buckets - 1, Math.floor((k.high - lo) / step));
    const n = b - a + 1;
    for (let j = a; j <= b; j++) { total[j] += k.volume / n; if (k.close >= k.open) up[j] += k.volume / n; }
  }
  return { lo, hi, total, up };
}

/** Fractional bar index for a timestamp (seconds). Outside the data it extrapolates using the interval. */
export function timeToIndex(times: number[], t: number, step: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (t <= times[0]) return (t - times[0]) / step;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / step;
  let l = 0, h = n - 1;
  while (h - l > 1) { const m = (l + h) >> 1; if (times[m] <= t) l = m; else h = m; }
  return l + (t - times[l]) / (times[h] - times[l] || 1);
}
export function indexToTime(times: number[], i: number, step: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (i <= 0) return times[0] + i * step;
  if (i >= n - 1) return times[n - 1] + (i - (n - 1)) * step;
  const l = Math.floor(i);
  return times[l] + (i - l) * (times[l + 1] - times[l]);
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");
export function fmtTimeLabel(t: number, step: number, prev: number | null): string {
  const d = new Date(t * 1000);
  const day = `${d.getDate()} ${MON[d.getMonth()]}`;
  if (step >= 86400) {
    const pd = prev === null ? null : new Date(prev * 1000);
    return pd && pd.getFullYear() === d.getFullYear() ? day : `${day} ${d.getFullYear()}`;
  }
  if (prev !== null && new Date(prev * 1000).getDate() !== d.getDate()) return day;
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
export function fmtFull(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** Point of control and the 70% value area of a volume profile, as prices (bucket edges). */
export function profileStats(vp: { lo: number; hi: number; total: number[] }): { poc: number; vah: number; val: number } {
  const n = vp.total.length, bh = (vp.hi - vp.lo) / n, sum = vp.total.reduce((a, b) => a + b, 0);
  let p = 0; for (let j = 1; j < n; j++) if (vp.total[j] > vp.total[p]) p = j;
  let lo = p, hi = p, acc = vp.total[p];
  while (acc < sum * 0.7 && (lo > 0 || hi < n - 1)) {
    const dn = lo > 0 ? vp.total[lo - 1] : -1, upv = hi < n - 1 ? vp.total[hi + 1] : -1;
    if (upv >= dn) { hi++; acc += vp.total[hi]; } else { lo--; acc += vp.total[lo]; }
  }
  return { poc: vp.lo + bh * (p + 0.5), vah: vp.lo + bh * (hi + 1), val: vp.lo + bh * lo };
}

/** Footprint-style split of one candle's volume across price bins. Not real bid/ask data: the buy/sell split comes
 *  from where the candle closed inside its range, and each side is weighted towards the end of the range it pushes
 *  towards. Returns per-bin buy and sell volume, low bin first. */
export function footprintBins(k: Candle, bins = 8): { buy: number[]; sell: number[] } {
  const n = Math.max(1, Math.round(bins)), buy = new Array<number>(n).fill(0), sell = new Array<number>(n).fill(0);
  if (!(k.high > k.low) || !(k.volume > 0)) { buy[n - 1] = k.volume; return { buy, sell }; }
  const buyShare = Math.min(1, Math.max(0, (k.close - k.low) / (k.high - k.low)));
  let wb = 0, ws = 0;
  for (let j = 0; j < n; j++) { const t = (j + 0.5) / n; wb += t; ws += 1 - t; }
  for (let j = 0; j < n; j++) {
    const t = (j + 0.5) / n;
    buy[j] = (k.volume * buyShare * t) / wb;
    sell[j] = (k.volume * (1 - buyShare) * (1 - t)) / ws;
  }
  return { buy, sell };
}
