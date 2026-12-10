// Slippage for a named order size, by walking the book we actually hold.
//
// The spread model in costs.ts charges half the tightest live spread per execution. That describes the top of
// the book and nothing else: it is the right number for a small order and a flattering one for a large order.
// This walks the levels instead, takes the volume-weighted average fill against the mid, and returns what that
// size would have paid.
//
// The rule that matters most here: it refuses rather than extrapolates. If the size is bigger than the depth we
// hold, there is no honest number to print, so it says how much the book held and prints nothing else. A smooth
// figure invented past the last level is worse than a refusal, because it looks measured.
//
// Two limits it cannot remove, and the panel prints both:
//   - the depth held in the browser is today's, for the pair you are looking at, not the book during the test
//     window, so a historical backtest still cannot know what it would really have paid;
//   - the test still fills at the candle close, which is not an executable price.
import type { Depth } from "./types";
import { slippageFromSpread, type SpreadReading } from "./costs";

export type Side = "buy" | "sell";

export interface BookWalk {
  /** Basis points paid per execution, measured against the mid. Always >= 0. */
  bps: number;
  /** Volume-weighted average fill price for the size. */
  avgPrice: number;
  mid: number;
  /** The size that was walked, in base units. */
  size: number;
  /** Levels the walk consumed. */
  levels: number;
}

export type BookWalkResult =
  | { ok: true; walk: BookWalk }
  | { ok: false; reason: string };

const num = (s: string | number) => (typeof s === "number" ? s : Number(s));

/** Best bid, best ask and their mid, or null when either side is missing or nonsense. */
export function topOfBook(depth: Depth | null): { bid: number; ask: number; mid: number } | null {
  if (!depth || depth.bids.length === 0 || depth.asks.length === 0) return null;
  const bid = Math.max(...depth.bids.map((l) => num(l[0])).filter((p) => Number.isFinite(p) && p > 0));
  const ask = Math.min(...depth.asks.map((l) => num(l[0])).filter((p) => Number.isFinite(p) && p > 0));
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0 || ask < bid) return null;
  return { bid, ask, mid: (bid + ask) / 2 };
}

/** How much size the held book could fill on one side, in base units. */
export function depthFor(depth: Depth | null, side: Side): number {
  if (!depth) return 0;
  const levels = side === "buy" ? depth.asks : depth.bids;
  return levels.reduce((a, l) => {
    const q = num(l[1]);
    return a + (Number.isFinite(q) && q > 0 ? q : 0);
  }, 0);
}

/**
 * The size to offer when someone asks for the whole book: everything resting on one side, truncated rather than
 * rounded, so a size built from it can never come out larger than the book and trip the refusal by arithmetic.
 * Null when that side holds nothing usable.
 */
export function wholeBookSize(depth: Depth | null, side: Side): number | null {
  const total = depthFor(depth, side);
  if (!Number.isFinite(total) || total <= 0) return null;
  const cut = Math.floor(total * 1e4) / 1e4;
  return cut > 0 ? cut : null;
}

/**
 * Walk the book for `size` and return the cost of that fill against the mid, or a refusal that names what the
 * book actually held. Levels are taken in price order as the venue sent them; no interpolation, no curve.
 */
export function walkBook(depth: Depth | null, side: Side, size: number): BookWalkResult {
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, reason: "Enter an order size above zero to price the walk." };
  }
  const top = topOfBook(depth);
  if (!top) return { ok: false, reason: "No two-sided book is being held for this pair right now, so there is nothing to walk." };

  const levels = (side === "buy" ? depth!.asks : depth!.bids)
    .map((l) => ({ price: num(l[0]), qty: num(l[1]) }))
    .filter((l) => Number.isFinite(l.price) && l.price > 0 && Number.isFinite(l.qty) && l.qty > 0);
  // Buys climb the asks from the best price up; sells walk the bids down.
  levels.sort((a, b) => (side === "buy" ? a.price - b.price : b.price - a.price));
  if (levels.length === 0) return { ok: false, reason: "The held book has no usable levels on that side." };

  let left = size;
  let spent = 0;
  let filled = 0;
  let used = 0;
  for (const l of levels) {
    if (left <= 0) break;
    const take = Math.min(left, l.qty);
    spent += take * l.price;
    filled += take;
    left -= take;
    used++;
  }
  if (left > 1e-12) {
    // The whole book was not enough. Refuse: there is no number here, only a guess dressed as one.
    return {
      ok: false,
      reason: `The book you are reading holds ${trim(filled)} on that side and you asked for ${trim(size)}, so this size cannot be priced from the depth the browser has.`,
    };
  }

  const avgPrice = spent / filled;
  const bps = (Math.abs(avgPrice - top.mid) / top.mid) * 1e4;
  return { ok: true, walk: { bps, avgPrice, mid: top.mid, size, levels: used } };
}

const trim = (n: number) => (n >= 1000 ? n.toFixed(0) : n >= 1 ? n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "") : n.toPrecision(3));

/** One sentence naming where the number came from, for the panel to print under the field. */
export function walkProvenance(walk: BookWalk, venue: string, readAt: number | null): string {
  const when = readAt ? new Date(readAt).toLocaleTimeString() : "an unknown time";
  return `Slippage walked ${trim(walk.size)} through ${walk.levels} ${walk.levels === 1 ? "level" : "levels"} of ${venue}'s book as this browser held it at ${when}: average fill ${walk.avgPrice.toFixed(2)} against a mid of ${walk.mid.toFixed(2)}.`;
}

export type AutoSlippage =
  | { kind: "walk"; bps: number; walk: BookWalk }
  | { kind: "spread"; bps: number; why: "no-size" | "no-book" }
  | { kind: "refused"; reason: string };

/**
 * The one decision the panel makes about slippage, in one place so it can be tested without the panel.
 * No size, or no book held for this pair: the spread model, unchanged, which is what the panel printed before
 * the size field existed. A size and a book: the walk, or a refusal when the book cannot fill it.
 */
export function autoSlippage(o: {
  readings: SpreadReading[];
  failed: string[];
  depth: Depth | null;
  size: number;
  side?: Side;
}): AutoSlippage {
  const spread = slippageFromSpread(o.readings, 5, o.failed);
  if (!Number.isFinite(o.size) || o.size <= 0) return { kind: "spread", bps: spread.bps, why: "no-size" };
  if (!o.depth) return { kind: "spread", bps: spread.bps, why: "no-book" };
  const w = walkBook(o.depth, o.side ?? "buy", o.size);
  if (!w.ok) return { kind: "refused", reason: w.reason };
  return { kind: "walk", bps: w.walk.bps, walk: w.walk };
}

/**
 * What the order-size field must show. Once a run has happened the field holds the size that run used, until the
 * visitor edits it or presses again: a result and a field that disagree about the size is the one thing this
 * panel must never show. `tracking` is the live whole-book size while that mode is on.
 */
export function sizeFieldText(frozen: number | null, tracking: number | null, manual: string): string {
  if (frozen !== null && Number.isFinite(frozen)) return String(frozen);
  if (tracking !== null && Number.isFinite(tracking)) return String(tracking);
  return manual;
}

/**
 * The explanation printed under the controls, for the model the run actually used. A walk and the spread model
 * are different stories, and printing both leaves one of them false: when the walk ran, the spread sentence is
 * not shown at all.
 */
export function runModelNote(o: {
  walkLine: string | null;
  spreadBasis: string | null;
  size: number | null;
  noBook: boolean;
  /** True when the half-spread model was selected, so the missing size is the panel's choice, not the visitor's. */
  spreadChosen?: boolean;
}): string {
  if (o.walkLine) return o.walkLine;
  const parts: string[] = [];
  if (o.spreadBasis) parts.push(o.spreadBasis);
  // Only say the size is missing when the visitor could have entered one. In half-spread mode the panel turned the
  // field off, and telling them they left it empty would blame them for the panel's own choice.
  if (o.size === null && !o.spreadChosen) {
    parts.push("No order size entered, so this uses half the tightest live spread: the same figure this panel printed before the size field existed.");
  }
  if (o.noBook) parts.push("The browser is not holding a book for this pair, so this run used the spread model instead of a walk.");
  return parts.join(" ");
}
