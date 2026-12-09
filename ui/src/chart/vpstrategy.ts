// Volume profile intraday setups. Research levels from candle volume only: every candle's volume is spread evenly
// over its low to high range, so the profile is an approximation, not tick or order-flow data. Not advice, no orders.
import type { Candle } from "../types";
import { profileStats, volumeProfile } from "./math";

export type VpLevels = { day: number; poc: number; vah: number; val: number; lo: number; hi: number; hvn: number[]; lvn: { lo: number; hi: number }[] };
export type SetupKind = "va-reject" | "va-retest" | "lvn-reject";
export type Setup = { i: number; time: number; kind: SetupKind; side: "long" | "short"; entry: number; stop: number; t1: number; t2: number; rr1: number; rr2: number; note: string };
export type Trade = Setup & { exit: number; exitI: number; outcome: "t1" | "stop" | "time" | "open"; r: number };
export const KIND_LABEL: Record<SetupKind, string> = { "va-reject": "Value area edge reclaim", "va-retest": "VAH/VAL breakout retest", "lvn-reject": "LVN rejection" };
export const DAY = 86400;
export const dayOf = (t: number) => Math.floor(t / DAY);

/** Profile of one UTC day: POC, 70% value area, high volume nodes (local peaks) and low volume nodes (thin interior zones). */
export function levelsFor(c: Candle[], from: number, to: number, day: number, buckets = 48): VpLevels | null {
  const vp = volumeProfile(c, from, to, buckets); if (!vp) return null;
  const sum = vp.total.reduce((a, b) => a + b, 0); if (!(sum > 0)) return null;
  const st = profileStats(vp), n = vp.total.length, bh = (vp.hi - vp.lo) / n, mean = sum / n;
  const hvn: number[] = [];
  for (let j = 1; j < n - 1; j++) if (vp.total[j] >= vp.total[j - 1] && vp.total[j] > vp.total[j + 1] && vp.total[j] >= 1.25 * mean) hvn.push(vp.lo + bh * (j + 0.5));
  const lvn: { lo: number; hi: number }[] = []; let s = -1;
  for (let j = 2; j <= n - 2; j++) {
    const thin = j < n - 2 && vp.total[j] < 0.5 * mean;
    if (thin && s < 0) s = j; else if (!thin && s >= 0) { lvn.push({ lo: vp.lo + bh * s, hi: vp.lo + bh * j }); s = -1; }
  }
  return { day, poc: st.poc, vah: st.vah, val: st.val, lo: vp.lo, hi: vp.hi, hvn, lvn };
}

/** Levels in force for each UTC day = the profile of the PREVIOUS day (so nothing looks ahead). */
export function priorDayLevels(c: Candle[]): Map<number, VpLevels> {
  const out = new Map<number, VpLevels>(), ranges = new Map<number, [number, number]>();
  c.forEach((k, i) => { const d = dayOf(k.time), r = ranges.get(d); if (r) r[1] = i; else ranges.set(d, [i, i]); });
  const days = [...ranges.keys()].sort((a, b) => a - b);
  for (let q = 1; q < days.length; q++) {
    if (days[q] !== days[q - 1] + 1) continue;
    const [f, t] = ranges.get(days[q - 1])!; if (t - f < 5) continue;
    const L = levelsFor(c, f, t, days[q - 1]); if (L) out.set(days[q], L);
  }
  return out;
}

function atrAt(c: Candle[], i: number, n = 14): number {
  let s = 0, k = 0;
  for (let j = Math.max(1, i - n + 1); j <= i; j++) { s += Math.max(c[j].high - c[j].low, Math.abs(c[j].high - c[j - 1].close), Math.abs(c[j].low - c[j - 1].close)); k++; }
  return k ? s / k : 0;
}

export type FindOpts = { minRR?: number; cooldown?: number };
/** Rule-based setups on closed candles. Signal is the candle close, so entry = that close. */
export function findSetups(c: Candle[], o: FindOpts = {}): Setup[] {
  const minRR = o.minRR ?? 1, cooldown = o.cooldown ?? 6, levels = priorDayLevels(c), out: Setup[] = [];
  const lastAt = new Map<string, number>();
  let brokeUp = -1, brokeDn = -1, curDay = -1;
  for (let i = 2; i < c.length; i++) {
    const k = c[i], p = c[i - 1], d = dayOf(k.time);
    if (d !== curDay) { curDay = d; brokeUp = -1; brokeDn = -1; }
    const L = levels.get(d); if (!L) continue;
    const a = atrAt(c, i); if (!(a > 0)) continue;
    const bull = k.close > k.open, bear = k.close < k.open;
    const push = (kind: SetupKind, side: "long" | "short", stop: number, t1: number, t2: number, note: string) => {
      const entry = k.close, risk = Math.abs(entry - stop); if (!(risk > 0)) return false;
      const dir = side === "long" ? 1 : -1, rr1 = ((t1 - entry) * dir) / risk, rr2 = ((t2 - entry) * dir) / risk;
      if (rr1 < minRR || (t1 - entry) * dir <= 0) return false;
      const key = kind + side; if (i - (lastAt.get(key) ?? -1e9) < cooldown) return false;
      lastAt.set(key, i); out.push({ i, time: k.time, kind, side, entry, stop, t1, t2, rr1, rr2, note }); return true;
    };
    const above = (x: number) => [L.poc, L.vah, L.val, ...L.hvn].filter((v) => v > x).sort((u, v) => u - v);
    const below = (x: number) => [L.poc, L.vah, L.val, ...L.hvn].filter((v) => v < x).sort((u, v) => v - u);
    // breakout bookkeeping for the retest rule
    if (p.close <= L.vah && k.close > L.vah) brokeUp = i;
    if (p.close >= L.val && k.close < L.val) brokeDn = i;
    // 1. value area edge reclaim: probe beyond the edge, close back inside, target POC then the far edge
    if (k.low < L.val && k.close > L.val && bull && k.close < L.poc) { if (push("va-reject", "long", k.low - 0.1 * a, L.poc, L.vah, "Probed below VAL and closed back inside. Targets POC then VAH.")) continue; }
    if (k.high > L.vah && k.close < L.vah && bear && k.close > L.poc) { if (push("va-reject", "short", k.high + 0.1 * a, L.poc, L.val, "Probed above VAH and closed back inside. Targets POC then VAL.")) continue; }
    // 2. breakout then retest of the edge that held
    if (brokeUp >= 0 && i - brokeUp >= 1 && i - brokeUp <= 12 && k.low <= L.vah + 0.15 * a && k.close > L.vah && bull) {
      const stop = Math.min(k.low, L.vah - 0.25 * a) - 0.1 * a, risk = k.close - stop, nx = above(k.close + risk).find((v) => v - k.close >= risk);
      if (push("va-retest", "long", stop, nx ?? k.close + 1.5 * risk, k.close + 3 * risk, "Closed above VAH, then retested it and held.")) { brokeUp = -1; continue; }
    }
    if (brokeDn >= 0 && i - brokeDn >= 1 && i - brokeDn <= 12 && k.high >= L.val - 0.15 * a && k.close < L.val && bear) {
      const stop = Math.max(k.high, L.val + 0.25 * a) + 0.1 * a, risk = stop - k.close, nx = below(k.close - risk).find((v) => k.close - v >= risk);
      if (push("va-retest", "short", stop, nx ?? k.close - 1.5 * risk, k.close - 3 * risk, "Closed below VAL, then retested it and failed.")) { brokeDn = -1; continue; }
    }
    // 3. LVN rejection: wick into a thin zone, close away from it
    let done = false;
    for (const z of L.lvn) {
      if (k.low <= z.hi && k.close > z.hi && bull && k.close - z.hi < 1.5 * a) {
        const stop = Math.min(k.low, z.lo) - 0.1 * a, risk = k.close - stop, ab = above(k.close), t1 = ab.find((v) => v - k.close >= risk) ?? k.close + 1.5 * risk;
        if (push("lvn-reject", "long", stop, t1, ab.find((v) => v > t1) ?? k.close + 3 * risk, "Wicked into a low volume zone and closed above it.")) { done = true; break; }
      } else if (k.high >= z.lo && k.close < z.lo && bear && z.lo - k.close < 1.5 * a) {
        const stop = Math.max(k.high, z.hi) + 0.1 * a, risk = stop - k.close, be = below(k.close), t1 = be.find((v) => k.close - v >= risk) ?? k.close - 1.5 * risk;
        if (push("lvn-reject", "short", stop, t1, be.find((v) => v < t1) ?? k.close - 3 * risk, "Wicked into a low volume zone and closed below it.")) { done = true; break; }
      }
    }
    if (done) continue;
  }
  return out;
}

/** Walk forward from the signal candle. Stop is checked before the target inside one candle (worst case). Exit at the first target. Costs are a round-trip fee in percent of entry, charged in R. */
export function simulate(c: Candle[], s: Setup, maxBars = 24, feePct = 0.1): Trade {
  const dir = s.side === "long" ? 1 : -1, risk = Math.abs(s.entry - s.stop), cost = (s.entry * feePct / 100) / risk;
  const fin = (exit: number, exitI: number, outcome: Trade["outcome"]): Trade => ({ ...s, exit, exitI, outcome, r: ((exit - s.entry) * dir) / risk - cost });
  const last = Math.min(c.length - 1, s.i + maxBars);
  for (let j = s.i + 1; j <= last; j++) {
    const k = c[j];
    if (dir === 1 ? k.low <= s.stop : k.high >= s.stop) return fin(s.stop, j, "stop");
    if (dir === 1 ? k.high >= s.t1 : k.low <= s.t1) return fin(s.t1, j, "t1");
  }
  if (s.i + maxBars > c.length - 1) return fin(c[c.length - 1].close, c.length - 1, "open");
  return fin(c[last].close, last, "time");
}

export type Stats = { n: number; wins: number; winRate: number; avgR: number; profitFactor: number; maxDD: number; totalR: number };
export function stats(trades: Trade[]): Stats {
  const t = trades.filter((x) => x.outcome !== "open"), n = t.length;
  if (!n) return { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 };
  let gp = 0, gl = 0, eq = 0, peak = 0, dd = 0, wins = 0;
  for (const x of t) { if (x.r > 0) { gp += x.r; wins++; } else gl += -x.r; eq += x.r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return { n, wins, winRate: wins / n, avgR: eq / n, profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : 0, maxDD: dd, totalR: eq };
}
export function backtest(c: Candle[], o: FindOpts & { maxBars?: number; feePct?: number } = {}): { trades: Trade[]; all: Stats; byKind: Record<SetupKind, Stats> } {
  const trades = findSetups(c, o).map((s) => simulate(c, s, o.maxBars ?? 24, o.feePct ?? 0.1));
  const byKind = {} as Record<SetupKind, Stats>;
  for (const k of Object.keys(KIND_LABEL) as SetupKind[]) byKind[k] = stats(trades.filter((t) => t.kind === k));
  return { trades, all: stats(trades), byKind };
}

export type Trigger = { kind: SetupKind; side: "long" | "short"; trigger: number; stop: number; t1: number; t2: number; rr1: number; rr2: number; distPct: number; note: string };

/** Where each rule WOULD fire from today's levels, using the current ATR for the stop buffer. Indicative prices for a plan, not signals: the rule still has to see a closed candle do it. */
export function pendingTriggers(L: VpLevels, lastClose: number, atr: number, maxDistPct = 3): Trigger[] {
  if (!(atr > 0) || !(lastClose > 0)) return [];
  const out: Trigger[] = [];
  const ab = [L.poc, L.vah, ...L.hvn].filter((v) => v > lastClose).sort((a, b) => a - b);
  const be = [L.poc, L.val, ...L.hvn].filter((v) => v < lastClose).sort((a, b) => b - a);
  const add = (kind: SetupKind, side: "long" | "short", trigger: number, stop: number, t1: number, t2: number, note: string) => {
    const dir = side === "long" ? 1 : -1, risk = Math.abs(trigger - stop);
    if (!(risk > 0)) return;
    const rr1 = ((t1 - trigger) * dir) / risk, rr2 = ((t2 - trigger) * dir) / risk;
    if (!(rr1 > 0) || !(rr2 > 0)) return;
    out.push({ kind, side, trigger, stop, t1, t2, rr1, rr2, distPct: ((trigger - lastClose) / lastClose) * 100 * dir, note });
  };
  // value area edges: a probe that closes back inside
  add("va-reject", "long", L.val, L.val - 0.6 * atr, L.poc, L.vah, "If price dips under VAL and closes back above it.");
  add("va-reject", "short", L.vah, L.vah + 0.6 * atr, L.poc, L.val, "If price pokes above VAH and closes back below it.");
  // breakout then retest
  { const risk = 0.4 * atr, t1 = ab.find((v) => v - L.vah >= risk) ?? L.vah + 1.5 * risk; add("va-retest", "long", L.vah, L.vah - risk, t1, L.vah + 3 * risk, "If price closes above VAH and holds the retest."); }
  { const risk = 0.4 * atr, t1 = be.find((v) => L.val - v >= risk) ?? L.val - 1.5 * risk; add("va-retest", "short", L.val, L.val + risk, t1, L.val - 3 * risk, "If price closes below VAL and fails the retest."); }
  // low volume nodes
  for (const z of L.lvn) {
    const risk = Math.max(0.3 * atr, (z.hi - z.lo) * 0.5);
    add("lvn-reject", "long", z.hi, z.lo - 0.1 * atr, ab.find((v) => v - z.hi >= risk) ?? z.hi + 1.5 * risk, z.hi + 3 * risk, "If a wick into this thin zone closes back above it.");
    add("lvn-reject", "short", z.lo, z.hi + 0.1 * atr, be.find((v) => z.lo - v >= risk) ?? z.lo - 1.5 * risk, z.lo - 3 * risk, "If a wick into this thin zone closes back below it.");
  }
  return out.filter((t) => Math.abs(t.distPct) <= maxDistPct).sort((a, b) => Math.abs(a.distPct) - Math.abs(b.distPct));
}
