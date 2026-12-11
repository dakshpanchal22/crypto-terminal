// Spot price comparison across exchanges (public data, no keys).
// Venues: OKX, Gate, Bitget, Kraken (all USDT pairs) and Coinbase (USD pair).
// USD and USDT can differ by a few basis points, so a "gap" is a hint, not a trade.
// Binance and Bybit block many regions and are not used.

export interface Quote {
  venue: string;
  quote: "USDT" | "USD";
  bid: number;
  ask: number;
  last: number;
}

export interface Comparison {
  quotes: Quote[];
  median: number;
  bestBid: Quote | null; // highest bid: best place to sell
  bestAsk: Quote | null; // lowest ask: best place to buy
  spreadPct: number; // (high last - low last) / median, in percent
  crossPct: number; // (best bid - best ask) / best ask, percent. Positive = crossed book.
}

const num = (x: any) => Number(x);
const ok = (...n: number[]) => n.every((v) => Number.isFinite(v) && v > 0);

export function baseOf(symbol: string): string {
  return symbol.toUpperCase().replace(/USDT$|USD$/, "");
}

export function parseOkx(j: any): Quote | null {
  const d = j?.data?.[0];
  if (!d) return null;
  const q = { venue: "OKX", quote: "USDT" as const, bid: num(d.bidPx), ask: num(d.askPx), last: num(d.last) };
  return ok(q.bid, q.ask, q.last) ? q : null;
}

export function parseGate(j: any): Quote | null {
  const d = Array.isArray(j) ? j[0] : null;
  if (!d) return null;
  const q = { venue: "Gate", quote: "USDT" as const, bid: num(d.highest_bid), ask: num(d.lowest_ask), last: num(d.last) };
  return ok(q.bid, q.ask, q.last) ? q : null;
}

export function parseBitget(j: any): Quote | null {
  const d = j?.data?.[0];
  if (!d) return null;
  const q = { venue: "Bitget", quote: "USDT" as const, bid: num(d.bidPr), ask: num(d.askPr), last: num(d.lastPr) };
  return ok(q.bid, q.ask, q.last) ? q : null;
}

export function parseKraken(j: any): Quote | null {
  const r = j?.result ? Object.values(j.result)[0] : null;
  const d: any = r;
  if (!d) return null;
  const q = { venue: "Kraken", quote: "USDT" as const, bid: num(d.b?.[0]), ask: num(d.a?.[0]), last: num(d.c?.[0]) };
  return ok(q.bid, q.ask, q.last) ? q : null;
}

export function parseCoinbase(j: any): Quote | null {
  if (!j) return null;
  const q = { venue: "Coinbase", quote: "USD" as const, bid: num(j.bid), ask: num(j.ask), last: num(j.price) };
  return ok(q.bid, q.ask, q.last) ? q : null;
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function compare(quotes: Quote[]): Comparison {
  if (quotes.length === 0) return { quotes, median: 0, bestBid: null, bestAsk: null, spreadPct: 0, crossPct: 0 };
  const med = median(quotes.map((q) => q.last));
  const bestBid = quotes.reduce((a, b) => (b.bid > a.bid ? b : a));
  const bestAsk = quotes.reduce((a, b) => (b.ask < a.ask ? b : a));
  const lasts = quotes.map((q) => q.last);
  const spreadPct = ((Math.max(...lasts) - Math.min(...lasts)) / med) * 100;
  const crossPct = ((bestBid.bid - bestAsk.ask) / bestAsk.ask) * 100;
  return { quotes, median: med, bestBid, bestAsk, spreadPct, crossPct };
}

/** Plain-English read. Fees and transfer time are not included, so say so. */
export function verdict(c: Comparison): string {
  if (c.quotes.length < 2) return "Need at least two venues to compare.";
  if (c.crossPct > 0 && c.bestBid!.venue !== c.bestAsk!.venue) {
    // A bid in USD against an ask in USDT is a peg question, not a price difference. Say which currencies were compared.
    const mixed = c.bestBid!.quote !== c.bestAsk!.quote;
    return `Books are crossed by ${c.crossPct.toFixed(3)}% (bid on ${c.bestBid!.venue} above ask on ${c.bestAsk!.venue})${mixed ? `, but that bid is in ${c.bestBid!.quote} and the ask is in ${c.bestAsk!.quote}, so part of the gap is the peg, not a price difference` : ""}. Fees and transfer time usually eat this.`;
  }
  if (c.spreadPct < 0.05) return "Venues agree closely. No meaningful gap.";
  return `Last prices differ by ${c.spreadPct.toFixed(3)}% across venues. Check the USD vs USDT quote before reading it as a gap.`;
}

/** Each venue's last price vs the median, in percent. */
export function deviations(c: Comparison): { venue: string; pct: number }[] {
  return c.quotes.map((q) => ({ venue: q.venue, pct: c.median ? ((q.last - c.median) / c.median) * 100 : 0 }));
}

async function getJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

export async function fetchSpot(symbol: string): Promise<{ quotes: Quote[]; errors: string[]; silent: string[] }> {
  const b = baseOf(symbol);
  const jobs: [string, string, (j: any) => Quote | null][] = [
    ["OKX", `https://www.okx.com/api/v5/market/ticker?instId=${b}-USDT`, parseOkx],
    ["Gate", `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${b}_USDT`, parseGate],
    ["Bitget", `https://api.bitget.com/api/v2/spot/market/tickers?symbol=${b}USDT`, parseBitget],
    ["Kraken", `https://api.kraken.com/0/public/Ticker?pair=${b === "BTC" ? "XBT" : b}USDT`, parseKraken],
    ["Coinbase", `https://api.exchange.coinbase.com/products/${b}-USD/ticker`, parseCoinbase],
  ];
  const res = await Promise.allSettled(jobs.map(([, u, p]) => getJson(u).then(p)));
  const quotes: Quote[] = [];
  const errors: string[] = [];
  // "Answered with nothing usable" is not the same as "did not answer": a venue that replies with an empty or
  // unparseable payload is an empty result, and a panel that calls it a failure sends the visitor looking for a
  // network problem that is not there.
  const silent: string[] = [];
  res.forEach((r, i) => {
    if (r.status !== "fulfilled") { errors.push(jobs[i][0]); return; }
    if (r.value) quotes.push(r.value);
    else silent.push(jobs[i][0]);
  });
  return { quotes, errors, silent };
}
