// Drawing tools model. Anchors are (time, price), so drawings stay put when you change zoom or scroll back.
// Saved per symbol in this browser only (localStorage).

export type Pt = { t: number; p: number };
export type DrawKind = "trend" | "hline" | "fib" | "rect";
export type Drawing = { id: string; kind: DrawKind; a: Pt; b: Pt; color: string };
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const DRAW_COLORS = ["#ffa21f", "#19e3c8", "#b46bff", "#e9e2d0"];
const KEY = "ks.draw.v1";
const KINDS: DrawKind[] = ["trend", "hline", "fib", "rect"];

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
    out.push({ id: typeof o.id === "string" ? o.id.slice(0, 40) : String(out.length), kind: o.kind as DrawKind, a, b, color: typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : DRAW_COLORS[0] });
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
