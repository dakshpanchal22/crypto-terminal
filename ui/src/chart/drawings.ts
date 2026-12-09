// Drawing tools model. Anchors are (time, price), so drawings stay put when you change zoom or scroll back.
// Saved per symbol in this browser only (localStorage).

export type Pt = { t: number; p: number };
export type DrawKind = "trend" | "hline" | "fib" | "rect" | "ray" | "arrow" | "text" | "range" | "channel" | "pitchfork" | "fibext" | "avwap" | "alert" | "vline" | "ellipse" | "long" | "short" | "vpr";
export type Drawing = { id: string; kind: DrawKind; a: Pt; b: Pt; c?: Pt; text?: string; color: string; w?: number; dash?: boolean; al?: boolean };
/** Clicks needed to place each tool. */
export const POINTS: Record<DrawKind, number> = { trend: 2, hline: 1, fib: 2, rect: 2, ray: 2, arrow: 2, text: 1, range: 2, channel: 3, pitchfork: 3, fibext: 3, avwap: 1, alert: 1, vline: 1, ellipse: 2, long: 3, short: 3, vpr: 2 };
export const FIB_EXT_LEVELS = [0, 0.618, 1, 1.272, 1.618, 2.618];
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const DRAW_COLORS = ["#ffa21f", "#19e3c8", "#b46bff", "#e9e2d0"];
const KEY = "ks.draw.v1";
const KINDS = Object.keys(POINTS) as DrawKind[];

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
function pt(v: unknown): Pt | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const t = num(o.t), p = num(o.p);
  return t === null || p === null ? null : { t, p };
}
export function sanitizeDrawings(v: unknown): Drawing[] {
  if (!Array.isArray(v)) return [];
  const out: Drawing[] = [];
  for (const d of v.slice(0, 200)) {
    if (!d || typeof d !== "object") continue;
    const o = d as Record<string, unknown>;
    const a = pt(o.a), b = pt(o.b);
    if (!a || !b || !KINDS.includes(o.kind as DrawKind)) continue;
    const c = pt(o.c);
    out.push({ ...(c ? { c } : {}), ...(typeof o.text === "string" ? { text: o.text.slice(0, 80) } : {}), id: typeof o.id === "string" ? o.id.slice(0, 40) : String(out.length), kind: o.kind as DrawKind, a, b, ...(typeof o.w === "number" && o.w >= 1 && o.w <= 6 ? { w: o.w } : {}), ...(o.dash === true ? { dash: true } : {}), ...(o.al === true ? { al: true } : {}), color: typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : DRAW_COLORS[0] });
  }
  return out;
}
export function loadDrawings(symbol: string, store: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage): Drawing[] {
  try { const all = JSON.parse(store?.getItem(KEY) ?? "{}"); return sanitizeDrawings(all?.[symbol]); } catch { return []; }
}
export function saveDrawings(symbol: string, list: Drawing[], store: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage === "undefined" ? null : localStorage): void {
  try { const all = JSON.parse(store?.getItem(KEY) ?? "{}") ?? {}; all[symbol] = list; store?.setItem(KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ }
}

/** Distance in pixels from point to a segment. */
export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Price at each Fibonacci level, measured from a (0) to b (1). */
export function fibPrices(a: number, b: number): { level: number; price: number }[] {
  return FIB_LEVELS.map((level) => ({ level, price: a + (b - a) * level }));
}

export function measure(a: Pt, b: Pt, step: number) {
  const dp = b.p - a.p;
  return { dp, pct: a.p !== 0 ? (dp / a.p) * 100 : NaN, bars: Math.round((b.t - a.t) / step), seconds: b.t - a.t };
}

/** Fibonacci extension prices: the a-to-b move projected from point c. */
export function fibExtPrices(a: number, b: number, c: number): { level: number; price: number }[] {
  return FIB_EXT_LEVELS.map((level) => ({ level, price: c + (b - a) * level }));
}
/** Extend the line a-b to x = toX. Returns null for a vertical line. */
export function extendTo(ax: number, ay: number, bx: number, by: number, toX: number): [number, number] | null {
  if (bx === ax) return null;
  return [toX, ay + ((toX - ax) / (bx - ax)) * (by - ay)];
}

/** Risk/reward for a position drawing. `entry`, `target` and `stop` are prices. Returns null when the levels are on the wrong side. */
export function positionStats(side: "long" | "short", entry: number, target: number, stop: number) {
  const reward = side === "long" ? target - entry : entry - target, risk = side === "long" ? entry - stop : stop - entry;
  if (!(reward > 0) || !(risk > 0) || entry === 0) return null;
  return { reward, risk, rr: reward / risk, rewardPct: (reward / entry) * 100, riskPct: (risk / entry) * 100 };
}

/** Price a line drawing has at time t. Horizontal and alert lines are flat, a ray runs on past its second point, a trend line only exists between its two points. Other kinds have no single price line. */
export function levelAt(d: Drawing, t: number): number | null {
  if (d.kind === "hline" || d.kind === "alert") return d.a.p;
  if (d.kind !== "trend" && d.kind !== "ray") return null;
  const dt = d.b.t - d.a.t; if (dt === 0) return null;
  const lo = Math.min(d.a.t, d.b.t), hi = Math.max(d.a.t, d.b.t);
  if (d.kind === "trend" && (t < lo || t > hi)) return null;
  if (d.kind === "ray" && (dt > 0 ? t < d.a.t : t > d.a.t)) return null;
  return d.a.p + ((t - d.a.t) / dt) * (d.b.p - d.a.p);
}
/** True when the price moved across the drawing between two samples. Both samples must see the line. */
export function crossedLine(d: Drawing, prev: Pt, cur: Pt): boolean {
  const l0 = levelAt(d, prev.t), l1 = levelAt(d, cur.t);
  if (l0 === null || l1 === null) return false;
  const s0 = prev.p - l0, s1 = cur.p - l1;
  return s0 !== s1 && ((s0 < 0 && s1 >= 0) || (s0 > 0 && s1 <= 0));
}
