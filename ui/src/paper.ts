// Paper trading: a FAKE-money portfolio. No orders ever leave this browser.
// Market orders fill at the given price, worse by slippage, minus a fee.
// Long and short positions per symbol, one position at a time per symbol.

export interface Position {
  symbol: string;
  qty: number; // positive = long, negative = short
  avgPrice: number;
}

export interface PaperAccount {
  cash: number; // fake USDT
  startCash: number;
  positions: Position[];
  realizedPnl: number;
  feesPaid: number;
  history: Fill[];
}

export interface Fill {
  time: number;
  symbol: string;
  side: "buy" | "sell";
  qty: number;
  price: number; // after slippage
  fee: number;
  realized: number;
}

/** A quote older than this is not a price a fill can be trusted to, so the panel refuses rather than filling stale. */
export const MAX_QUOTE_AGE_MS = 60_000;

/** Null when the quote is fresh enough to fill against, otherwise the sentence the panel shows instead of filling. */
export function staleQuoteError(quoteAgeMs: number | null): string | null {
  if (quoteAgeMs === null || !Number.isFinite(quoteAgeMs)) return null;
  if (quoteAgeMs <= MAX_QUOTE_AGE_MS) return null;
  return `The last print is ${Math.round(quoteAgeMs / 1000)}s old, so there is no fill at a stale quote. Wait for a fresh price.`;
}

export interface CostOptions {
  feeBps: number;
  slippageBps: number;
}

export function newAccount(startCash = 10000): PaperAccount {
  return { cash: startCash, startCash, positions: [], realizedPnl: 0, feesPaid: 0, history: [] };
}

/** Place a simulated market order. Returns the new account or an error message. */
export function placeOrder(
  acc: PaperAccount,
  symbol: string,
  side: "buy" | "sell",
  qty: number,
  marketPrice: number,
  opts: CostOptions,
  now: number,
): { account: PaperAccount } | { error: string } {
  if (!(qty > 0) || !Number.isFinite(qty)) return { error: "Quantity must be above 0." };
  if (!(marketPrice > 0)) return { error: "No price available yet." };
  const dir = side === "buy" ? 1 : -1;
  const price = marketPrice * (1 + dir * opts.slippageBps * 1e-4);
  const fee = qty * price * opts.feeBps * 1e-4;
  const signed = dir * qty;

  const pos = acc.positions.find((p) => p.symbol === symbol);
  const oldQty = pos?.qty ?? 0;
  const newQty = oldQty + signed;
  let realized = 0;
  let avg = pos?.avgPrice ?? 0;

  if (oldQty !== 0 && Math.sign(oldQty) !== dir) {
    const closing = Math.min(Math.abs(oldQty), qty);
    realized = closing * (price - avg) * Math.sign(oldQty);
  }
  if (oldQty === 0 || Math.sign(oldQty) === dir) {
    avg = (Math.abs(oldQty) * avg + qty * price) / (Math.abs(oldQty) + qty);
  } else if (Math.abs(newQty) > 1e-12 && Math.sign(newQty) === dir) {
    avg = price; // flipped through zero: the remainder opens at this price
  }

  const cash = acc.cash - dir * qty * price - fee;
  // Simple safety rule: no negative cash (no margin/leverage in this simulator).
  if (cash < 0) return { error: "Not enough fake cash for this order (no leverage in paper mode)." };

  const positions = acc.positions.filter((p) => p.symbol !== symbol);
  if (Math.abs(newQty) > 1e-12) positions.push({ symbol, qty: newQty, avgPrice: avg });

  const fill: Fill = { time: now, symbol, side, qty, price, fee, realized: realized - fee };
  return {
    account: {
      ...acc,
      cash,
      positions,
      realizedPnl: acc.realizedPnl + realized - fee,
      feesPaid: acc.feesPaid + fee,
      history: [fill, ...acc.history].slice(0, 200),
    },
  };
}

/** Equity = cash + market value of positions (shorts count as negative value). */
export function equity(acc: PaperAccount, prices: Record<string, number>): number {
  return acc.cash + acc.positions.reduce((s, p) => s + p.qty * (prices[p.symbol] ?? p.avgPrice), 0);
}

export function unrealizedPnl(p: Position, price: number): number {
  return p.qty * (price - p.avgPrice);
}

/** Price to value a position at: the live price when we have one, else the last candle close, else zero (caller decides). */
export function markPrice(prices: Record<string, number> | undefined, symbol: string, lastClose: number | null): number {
  const live = prices?.[symbol];
  if (typeof live === "number" && Number.isFinite(live) && live > 0) return live;
  if (typeof lastClose === "number" && Number.isFinite(lastClose) && lastClose > 0) return lastClose;
  return 0;
}
