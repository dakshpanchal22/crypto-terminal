// Order book history for the liquidity heatmap.
//
// There is no free source of past order book depth, so this is built only from
// what this browser has actually polled since the page opened. Nothing here is
// modelled, interpolated or backfilled: if a moment was not sampled, it is blank.

export interface BookSnap {
  t: number; // ms
  venue: string;
  bids: [number, number][]; // [price, size], best first
  asks: [number, number][];
}

export interface Heat {
  low: number;
  high: number;
  step: number;
  rows: { lo: number; hi: number }[]; // index 0 is the lowest price band
  cols: { t: number; bid: number[]; ask: number[] }[];
  max: number; // largest single band size seen, for the colour scale
}

/** Turn a run of snapshots into a price-band by time grid of resting size. */
export function buildHeat(snaps: BookSnap[], rows = 28): Heat | null {
  if (snaps.length === 0) return null;
  // The band range covers every level we hold, not just the touch, so the deeper
  // resting size that makes the picture useful is inside the grid.
  let low = Infinity;
  let high = -Infinity;
  for (const s of snaps) {
    for (const [p] of s.bids) if (Number.isFinite(p)) low = Math.min(low, p);
    for (const [p] of s.bids) if (Number.isFinite(p)) high = Math.max(high, p);
    for (const [p] of s.asks) if (Number.isFinite(p)) low = Math.min(low, p);
    for (const [p] of s.asks) if (Number.isFinite(p)) high = Math.max(high, p);
  }
  if (!Number.isFinite(low) || !Number.isFinite(high) || high <= low) return null;
  const step = (high - low) / rows;
  const rowOf = (p: number) => Math.min(rows - 1, Math.max(0, Math.floor((p - low) / step)));
  const cols = snaps.map((s) => {
    const bid = new Array(rows).fill(0) as number[];
    const ask = new Array(rows).fill(0) as number[];
    for (const [p, q] of s.bids) if (Number.isFinite(p) && Number.isFinite(q)) bid[rowOf(p)] += q;
    for (const [p, q] of s.asks) if (Number.isFinite(p) && Number.isFinite(q)) ask[rowOf(p)] += q;
    return { t: s.t, bid, ask };
  });
  let max = 0;
  for (const c of cols) for (const v of c.bid) max = Math.max(max, v);
  for (const c of cols) for (const v of c.ask) max = Math.max(max, v);
  return {
    low,
    high,
    step,
    rows: Array.from({ length: rows }, (_, i) => ({ lo: low + i * step, hi: low + (i + 1) * step })),
    cols,
    max: max || 1e-9,
  };
}

/** Bands that held the most size on average across the sampled window, biggest first. */
export function walls(heat: Heat, top = 3): { lo: number; hi: number; avg: number; side: "bid" | "ask" }[] {
  const n = heat.cols.length || 1;
  const out: { lo: number; hi: number; avg: number; side: "bid" | "ask" }[] = [];
  for (let r = 0; r < heat.rows.length; r++) {
    let b = 0;
    let a = 0;
    for (const c of heat.cols) {
      b += c.bid[r];
      a += c.ask[r];
    }
    if (b > 0 || a > 0) out.push({ ...heat.rows[r], avg: Math.max(b, a) / n, side: b >= a ? "bid" : "ask" });
  }
  return out.sort((x, y) => y.avg - x.avg).slice(0, top);
}

/** Share of the sampled columns in which this band held at least half its own peak size. */
export function persistence(heat: Heat, band: number): number {
  const n = heat.cols.length;
  if (!n) return 0;
  let peak = 0;
  for (const c of heat.cols) peak = Math.max(peak, c.bid[band], c.ask[band]);
  if (peak <= 0) return 0;
  let held = 0;
  for (const c of heat.cols) if (Math.max(c.bid[band], c.ask[band]) >= peak * 0.5) held++;
  return (held / n) * 100;
}
