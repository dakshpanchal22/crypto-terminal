// Risk tools: position-size calculator and portfolio exposure. Pure math, no network.
// Research aid only. It never places orders.

export interface SizeInput {
  equity: number; // account size, USDT
  riskPct: number; // percent of equity you accept to lose if the stop hits
  entry: number;
  stop: number;
  feeBps?: number; // per side, default 10
  targetR?: number; // reward-to-risk for the target, default 2
}

export interface SizeResult {
  side: "long" | "short";
  riskUsd: number; // loss if stopped, fees included
  qty: number;
  notional: number;
  leverageNeeded: number; // notional / equity
  stopDistancePct: number;
  target: number; // price at targetR
  feesRoundTrip: number;
}

/** Size so that a stop-out loses riskPct of equity INCLUDING round-trip fees. */
export function positionSize(i: SizeInput): SizeResult | { error: string } {
  const { equity, riskPct, entry, stop } = i;
  const feeBps = i.feeBps ?? 10;
  const targetR = i.targetR ?? 2;
  if (![equity, riskPct, entry, stop].every((n) => Number.isFinite(n) && n > 0)) return { error: "Equity, risk %, entry and stop must be numbers above 0." };
  if (riskPct > 100) return { error: "Risk % cannot be above 100." };
  if (entry === stop) return { error: "Stop must differ from entry." };
  const side = stop < entry ? "long" : "short";
  const dist = Math.abs(entry - stop);
  const riskUsd = (equity * riskPct) / 100;
  // loss per unit = dist + fee on entry + fee on stop exit
  const feePerUnit = ((entry + stop) * feeBps) / 1e4;
  const qty = riskUsd / (dist + feePerUnit);
  const notional = qty * entry;
  const target = side === "long" ? entry + dist * targetR : entry - dist * targetR;
  return {
    side,
    riskUsd,
    qty,
    notional,
    leverageNeeded: notional / equity,
    stopDistancePct: (dist / entry) * 100,
    target: target > 0 ? target : 0,
    feesRoundTrip: qty * feePerUnit,
  };
}

export interface Pos {
  symbol: string;
  qty: number; // negative = short
  avgPrice: number;
}

export interface ExposureRow {
  symbol: string;
  side: "long" | "short";
  notional: number;
  pctOfEquity: number;
  pnl: number;
}

export interface Exposure {
  rows: ExposureRow[];
  longUsd: number;
  shortUsd: number;
  grossPct: number; // (long + short) / equity
  netPct: number; // (long - short) / equity
  biggest: ExposureRow | null;
  warnings: string[];
}

export function exposure(positions: Pos[], prices: Record<string, number>, equity: number): Exposure {
  const rows: ExposureRow[] = [];
  const warnings: string[] = [];
  for (const p of positions) {
    if (!p.qty) continue;
    const px = prices[p.symbol];
    if (!(px > 0)) {
      warnings.push(`No live price for ${p.symbol}; using entry price.`);
    }
    const mark = px > 0 ? px : p.avgPrice;
    const notional = Math.abs(p.qty) * mark;
    rows.push({
      symbol: p.symbol,
      side: p.qty > 0 ? "long" : "short",
      notional,
      pctOfEquity: equity > 0 ? (notional / equity) * 100 : 0,
      pnl: p.qty * (mark - p.avgPrice),
    });
  }
  rows.sort((a, b) => b.notional - a.notional);
  const longUsd = rows.filter((r) => r.side === "long").reduce((s, r) => s + r.notional, 0);
  const shortUsd = rows.filter((r) => r.side === "short").reduce((s, r) => s + r.notional, 0);
  const grossPct = equity > 0 ? ((longUsd + shortUsd) / equity) * 100 : 0;
  const netPct = equity > 0 ? ((longUsd - shortUsd) / equity) * 100 : 0;
  const biggest = rows[0] ?? null;
  if (grossPct > 100) warnings.push(`Gross exposure is ${grossPct.toFixed(0)}% of equity: you are using leverage.`);
  if (biggest && rows.length > 1 && biggest.pctOfEquity > 50) warnings.push(`${biggest.symbol} is ${biggest.pctOfEquity.toFixed(0)}% of equity: concentrated.`);
  return { rows, longUsd, shortUsd, grossPct, netPct, biggest, warnings };
}
