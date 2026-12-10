// Spot venues side by side: the same coin quoted by several exchanges at once, read from each venue's own public
// ticker endpoint by this browser. Every venue in VENUES is probed on every refresh, and the panel derives its
// answering and non-answering lists from those same calls, so its sentence cannot drift away from its table.
//
// Reachability belongs to an endpoint, not to an exchange, so nothing here is written down as a venue being refused.
// Measured from this browser on 2026-12-10: Binance spot answers through data-api.binance.vision, its public data
// mirror; Binance futures (fapi.binance.com) does not answer from here; Bybit and MEXC did not answer either. Any of
// those can change, which is why the page reads the answer instead of remembering it.
//
// Quotes are never mixed across quote currencies: USDT and USD are different assets, so the cross-venue gap is
// computed only between venues quoting the same currency, and the panel says which venues it left out and why.

export type QuoteCcy = "USDT" | "USD";

/** How far from the median mid a venue may sit and still count towards the cross-venue gap. */
export const OFF_MARKET_BPS = 50;

export interface SpotQuote {
  venue: string;
  symbol: string;
  quoteCcy: QuoteCcy;
  bid: number | null;
  ask: number | null;
  last: number | null;
  volumeUsd: number | null;
  at: number;
  error: string | null;
}

export interface VenueDef { id: string; name: string; quoteCcy: QuoteCcy; url: (base: string) => string }

const n = (v: unknown): number | null => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? x : null;
};

/** Kraken spells bitcoin XBT, every other venue on this list uses BTC. */
const krakenBase = (b: string) => (b === "BTC" ? "XBT" : b);

export const VENUES: VenueDef[] = [
  { id: "binance", name: "Binance", quoteCcy: "USDT", url: (b) => `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${b}USDT` },
  { id: "okx", name: "OKX", quoteCcy: "USDT", url: (b) => `https://www.okx.com/api/v5/market/ticker?instId=${b}-USDT` },
  { id: "bitget", name: "Bitget", quoteCcy: "USDT", url: (b) => `https://api.bitget.com/api/v2/spot/market/tickers?symbol=${b}USDT` },
  { id: "gate", name: "Gate", quoteCcy: "USDT", url: (b) => `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${b}_USDT` },
  { id: "kraken", name: "Kraken", quoteCcy: "USDT", url: (b) => `https://api.kraken.com/0/public/Ticker?pair=${krakenBase(b)}USDT` },
  { id: "coinbase", name: "Coinbase", quoteCcy: "USD", url: (b) => `https://api.exchange.coinbase.com/products/${b}-USD/ticker` },
  { id: "bybit", name: "Bybit", quoteCcy: "USDT", url: (b) => `https://api.bybit.com/v5/market/tickers?category=spot&symbol=${b}USDT` },
  { id: "mexc", name: "MEXC", quoteCcy: "USDT", url: (b) => `https://api.mexc.com/api/v3/ticker/24hr?symbol=${b}USDT` },
];

const empty = (venue: string, symbol: string, quoteCcy: QuoteCcy, error: string): SpotQuote =>
  ({ venue, symbol, quoteCcy, bid: null, ask: null, last: null, volumeUsd: null, at: Date.now(), error });

/** Binance spot ticker through data-api.binance.vision: bidPrice, askPrice, lastPrice, quoteVolume in USDT. */
export function parseBinanceSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const last = n(j?.lastPrice);
  if (last === null && n(j?.bidPrice) === null) {
    return empty("Binance", symbol, "USDT", Array.isArray(j?.error) || j?.msg ? `venue said: ${String(j.msg ?? j.code)}` : "no row in the Binance answer");
  }
  return { venue: "Binance", symbol, quoteCcy: "USDT", bid: n(j?.bidPrice), ask: n(j?.askPrice), last, volumeUsd: n(j?.quoteVolume), at, error: null };
}

/** OKX spot ticker: bidPx, askPx, last, volCcy24h is the quote-currency volume. */
export function parseOkxSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const d = Array.isArray(j?.data) ? j.data[0] : null;
  if (!d) return empty("OKX", symbol, "USDT", "no row in the OKX answer");
  return { venue: "OKX", symbol, quoteCcy: "USDT", bid: n(d.bidPx), ask: n(d.askPx), last: n(d.last), volumeUsd: n(d.volCcy24h), at, error: null };
}

/** Bitget spot tickers: lastPr, bidPr, askPr, quoteVolume in USDT. */
export function parseBitgetSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const d = Array.isArray(j?.data) ? j.data[0] : null;
  if (!d) return empty("Bitget", symbol, "USDT", "no row in the Bitget answer");
  return { venue: "Bitget", symbol, quoteCcy: "USDT", bid: n(d.bidPr), ask: n(d.askPr), last: n(d.lastPr), volumeUsd: n(d.quoteVolume), at, error: null };
}

/** Gate spot tickers: highest_bid, lowest_ask, last, quote_volume. */
export function parseGateSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const d = Array.isArray(j) ? j[0] : null;
  if (!d) return empty("Gate", symbol, "USDT", "no row in the Gate answer");
  return { venue: "Gate", symbol, quoteCcy: "USDT", bid: n(d.highest_bid), ask: n(d.lowest_ask), last: n(d.last), volumeUsd: n(d.quote_volume), at, error: null };
}

/** Kraken ticker: a = [ask, ...], b = [bid, ...], c = [last, ...], v = [vol today, vol 24h] in base coin. */
export function parseKrakenSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const result = j?.result && typeof j.result === "object" ? Object.values(j.result)[0] as any : null;
  if (!result) return empty("Kraken", symbol, "USDT", Array.isArray(j?.error) && j.error.length ? String(j.error[0]) : "no row in the Kraken answer");
  const last = n(Array.isArray(result.c) ? result.c[0] : null);
  const volBase = n(Array.isArray(result.v) ? result.v[1] : null);
  return {
    venue: "Kraken", symbol, quoteCcy: "USDT",
    bid: n(Array.isArray(result.b) ? result.b[0] : null),
    ask: n(Array.isArray(result.a) ? result.a[0] : null),
    last,
    volumeUsd: volBase !== null && last !== null ? volBase * last : null,
    at, error: null,
  };
}

/** Coinbase ticker: bid, ask, price, volume in base coin. This venue quotes USD, not USDT. */
export function parseCoinbaseSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const last = n(j?.price);
  const volBase = n(j?.volume);
  if (last === null && n(j?.bid) === null) return empty("Coinbase", symbol, "USD", "no row in the Coinbase answer");
  return {
    venue: "Coinbase", symbol, quoteCcy: "USD",
    bid: n(j?.bid), ask: n(j?.ask), last,
    volumeUsd: volBase !== null && last !== null ? volBase * last : null,
    at, error: null,
  };
}

/** Bybit v5 spot tickers: result.list[0] carries bid1Price, ask1Price, lastPrice, turnover24h. */
export function parseBybitSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const d = Array.isArray(j?.result?.list) ? j.result.list[0] : null;
  if (!d) return empty("Bybit", symbol, "USDT", Array.isArray(j?.result?.list) ? "no row in the Bybit answer" : `venue said: ${String(j?.retMsg ?? j?.retCode ?? "no list")}`);
  return { venue: "Bybit", symbol, quoteCcy: "USDT", bid: n(d.bid1Price), ask: n(d.ask1Price), last: n(d.lastPrice), volumeUsd: n(d.turnover24h), at, error: null };
}

/** MEXC ticker 24hr: bidPrice, askPrice, lastPrice, quoteVolume. */
export function parseMexcSpot(j: any, symbol: string, at = Date.now()): SpotQuote {
  const last = n(j?.lastPrice);
  if (last === null && n(j?.bidPrice) === null) return empty("MEXC", symbol, "USDT", j?.msg ? `venue said: ${String(j.msg)}` : "no row in the MEXC answer");
  return { venue: "MEXC", symbol, quoteCcy: "USDT", bid: n(j?.bidPrice), ask: n(j?.askPrice), last, volumeUsd: n(j?.quoteVolume), at, error: null };
}

export interface VenueRow {
  venue: string;
  /** Percent from the median mid of the venues quoting the comparison currency. Null when there is no mid. */
  devBps: number | null;
  quoteCcy: QuoteCcy;
  bid: number | null;
  ask: number | null;
  last: number | null;
  mid: number | null;
  spreadBps: number | null;
  volumeUsd: number | null;
  ageMs: number;
  error: string | null;
}

export interface VenueComparison {
  rows: VenueRow[];
  /** Best bid and best ask among venues quoting the same currency as `ccy`. */
  ccy: QuoteCcy;
  bestBid: { venue: string; price: number } | null;
  bestAsk: { venue: string; price: number } | null;
  /** Positive when the best bid is above the best ask across venues: a buy-then-sell gap before fees. */
  gapBps: number | null;
  /** Spread of the single tightest venue, which is what a plain taker pays. */
  tightestBps: number | null;
  /** Median mid across the venues in the comparison currency. */
  median: number | null;
  /** Venues left out of the gap because they quote a different currency. */
  excluded: string[];
  /** Derived from this refresh, never written down: who answered and what the rest said instead. */
  answered: string[];
  refused: { venue: string; reason: string }[];
  notes: string[];
}

/** Compare quotes. The gap uses one quote currency only; anything else is listed but excluded, with a note. */
export function compareQuotes(quotes: SpotQuote[], now = Date.now(), ccy: QuoteCcy = "USDT"): VenueComparison {
  const rows: VenueRow[] = quotes.map((q) => {
    const mid = q.bid !== null && q.ask !== null ? (q.bid + q.ask) / 2 : q.last;
    const spreadBps = q.bid !== null && q.ask !== null && mid ? ((q.ask - q.bid) / mid) * 10_000 : null;
    return { venue: q.venue, quoteCcy: q.quoteCcy, devBps: null, bid: q.bid, ask: q.ask, last: q.last, mid, spreadBps, volumeUsd: q.volumeUsd, ageMs: Math.max(0, now - q.at), error: q.error };
  }).sort((a, b) => (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1));

  const inCcy = rows.filter((r) => r.quoteCcy === ccy && !r.error);
  const excluded = rows.filter((r) => r.quoteCcy !== ccy).map((r) => `${r.venue} (quotes ${r.quoteCcy})`);

  // The gap is computed from venues that agree with the median. Letting a venue quoting something else set the
  // best bid turns a bad feed into a headline "gap" that reads like an opportunity.
  // Median mid, and how far each venue sits from it. This is what makes a venue quoting off-market visible as a
  // number instead of a plausible-looking row: a real dislocation and a bad feed look alike, so it is named as a
  // check, not as an opportunity.
  const mids = inCcy.map((r) => r.mid).filter((x): x is number => x !== null && x > 0).sort((a, b) => a - b);
  const median = mids.length ? (mids.length % 2 ? mids[(mids.length - 1) / 2] : (mids[mids.length / 2 - 1] + mids[mids.length / 2]) / 2) : null;
  for (const r of rows) {
    r.devBps = median !== null && r.mid !== null && r.quoteCcy === ccy && !r.error ? ((r.mid - median) / median) * 10_000 : null;
  }
  const gapVenues = inCcy.filter((r) => r.devBps === null || Math.abs(r.devBps) <= OFF_MARKET_BPS);
  const gapExcluded = inCcy.filter((r) => r.devBps !== null && Math.abs(r.devBps) > OFF_MARKET_BPS);
  let bestBid: { venue: string; price: number } | null = null;
  let bestAsk: { venue: string; price: number } | null = null;
  for (const r of gapVenues) {
    if (r.bid !== null && (!bestBid || r.bid > bestBid.price)) bestBid = { venue: r.venue, price: r.bid };
    if (r.ask !== null && (!bestAsk || r.ask < bestAsk.price)) bestAsk = { venue: r.venue, price: r.ask };
  }
  const gapBps = bestBid && bestAsk && bestAsk.price > 0 ? ((bestBid.price - bestAsk.price) / bestAsk.price) * 10_000 : null;
  const spreads = inCcy.map((r) => r.spreadBps).filter((x): x is number => x !== null);
  const tightestBps = spreads.length ? Math.min(...spreads) : null;

  const notes: string[] = [];
  if (gapBps !== null && gapBps <= 0) notes.push("No cross-venue gap: every venue's best ask is at or above the best bid elsewhere, so the books overlap.");
  if (excluded.length) notes.push(`Left out of the gap because they quote another currency: ${excluded.join(", ")}.`);
  const stale = rows.filter((r) => !r.error && r.ageMs > 60_000);
  if (stale.length) notes.push(`Not refreshed in the last minute: ${stale.map((r) => r.venue).join(", ")}.`);
  if (gapExcluded.length) {
    notes.push(
      `Left out of the gap for sitting far from the median: ${gapExcluded.map((r) => `${r.venue} (${r.devBps! > 0 ? "+" : ""}${r.devBps!.toFixed(0)} bps)`).join(", ")}. The gap is only meaningful between venues that agree on the price.`,
    );
  }
  const offMarket = rows.filter((r) => r.devBps !== null && Math.abs(r.devBps) > OFF_MARKET_BPS);
  if (offMarket.length) {
    notes.push(
      `Far from the median mid: ${offMarket.map((r) => `${r.venue} (${r.devBps! > 0 ? "+" : ""}${r.devBps!.toFixed(0)} bps)`).join(", ")}. That is either a real dislocation or a venue quoting something other than this pair; the panel cannot tell which, so treat it as a check, not a trade.`,
    );
  }
  notes.push("Gap and spreads are quoted before trading fees, withdrawal fees and transfer time. A positive gap is not free money.");

  // Who answered and who did not is returned as data, not as a note: the panel prints it once, above the table, from
  // this same array. It used to be a note as well, so the page said it twice.
  const answered = rows.filter((r) => !r.error).map((r) => r.venue);
  const refused = rows.filter((r) => r.error).map((r) => ({ venue: r.venue, reason: r.error! }));
  return { rows, ccy, bestBid, bestAsk, gapBps, tightestBps, median, excluded, answered, refused, notes };
}
