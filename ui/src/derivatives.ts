// Derivatives data: funding rates and open interest from several exchanges.
//
// Why several venues? Two reasons:
//   1. Funding and open interest differ across exchanges, and the spread
//      between them is itself useful information.
//   2. Some exchanges block some countries. If one venue does not answer,
//      its row says "unavailable" and the rest still work.
//
// Everything here is public market data. No keys, no trading.

export interface VenueRow {
  venue: string; // "Binance", "OKX", "Bitget", "Bybit"
  fundingRate: number | null; // per funding interval, as a fraction (0.0001 = 0.01%)
  intervalHours: number; // hours between funding payments (usually 8)
  nextFundingTime: number | null; // ms since 1970
  openInterestBase: number | null; // contracts measured in the coin (e.g. BTC)
  openInterestUsd: number | null; // when the venue reports it
  markPrice: number | null;
  error: string | null; // why this venue's row is empty
}

export const VENUES = ["Binance", "OKX", "Bitget", "Bybit"];

const TIMEOUT_MS = 8000;

async function getJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    // Binance returns {"code":0,"msg":...} when geo-blocked, with HTTP 451 or 200
    if (j && typeof j === "object" && "msg" in j && !("data" in j) && ("code" in j)) {
      throw new Error(String(j.msg).slice(0, 60));
    }
    return j;
  } finally {
    clearTimeout(t);
  }
}

function emptyRow(venue: string): VenueRow {
  return { venue, fundingRate: null, intervalHours: 8, nextFundingTime: null, openInterestBase: null, openInterestUsd: null, markPrice: null, error: null };
}

// ---- Parsers (pure functions, one per venue, unit-tested with real payloads) ----

export function parseBinance(j: any, row: VenueRow): VenueRow {
  // /fapi/v1/premiumIndex: lastFundingRate, markPrice, nextFundingTime
  if (j && j.lastFundingRate !== undefined) {
    row.fundingRate = Number(j.lastFundingRate);
    row.markPrice = Number(j.markPrice);
    row.nextFundingTime = Number(j.nextFundingTime);
  }
  return row;
}

export function parseBinanceOi(j: any, row: VenueRow): VenueRow {
  // /fapi/v1/openInterest: openInterest in the base coin
  if (j && j.openInterest !== undefined) row.openInterestBase = Number(j.openInterest);
  return row;
}

export function parseOkxFunding(j: any, row: VenueRow): VenueRow {
  // /api/v5/public/funding-rate: data[0].fundingRate, fundingTime
  const d = j?.data?.[0];
  if (d) {
    row.fundingRate = Number(d.fundingRate);
    row.nextFundingTime = Number(d.fundingTime);
  }
  return row;
}

export function parseOkxOi(j: any, row: VenueRow): VenueRow {
  // /api/v5/public/open-interest: data[0].oiCcy (coin), oiUsd
  const d = j?.data?.[0];
  if (d) {
    row.openInterestBase = Number(d.oiCcy);
    row.openInterestUsd = Number(d.oiUsd);
  }
  return row;
}

export function parseBitgetFunding(j: any, row: VenueRow): VenueRow {
  // /api/v2/mix/market/current-fund-rate: data[0].fundingRate, fundingRateInterval, nextUpdate
  const d = j?.data?.[0];
  if (d) {
    row.fundingRate = Number(d.fundingRate);
    row.intervalHours = Number(d.fundingRateInterval) || 8;
    row.nextFundingTime = Number(d.nextUpdate);
  }
  return row;
}

export function parseBitgetOi(j: any, row: VenueRow): VenueRow {
  // /api/v2/mix/market/open-interest: data.openInterestList[0].size (coin)
  const d = j?.data?.openInterestList?.[0];
  if (d) row.openInterestBase = Number(d.size);
  return row;
}

export function parseOkxMark(j: any, row: VenueRow): VenueRow {
  // /api/v5/public/mark-price: data[0].markPx. Separate call: the funding-rate
  // endpoint carries the rate but no price.
  const d = j?.data?.[0];
  if (d && d.markPx !== undefined) row.markPrice = Number(d.markPx);
  return row;
}

export function parseBitgetMark(j: any, row: VenueRow): VenueRow {
  // /api/v2/mix/market/ticker: data.markPrice, alongside lastPr and indexPrice.
  const d = j?.data?.[0] ?? j?.data;
  if (d && d.markPrice !== undefined) row.markPrice = Number(d.markPrice);
  return row;
}

export function parseBybit(j: any, row: VenueRow): VenueRow {
  // /v5/market/tickers?category=linear: result.list[0].fundingRate, nextFundingTime, openInterest, markPrice
  const d = j?.result?.list?.[0];
  if (d) {
    row.fundingRate = Number(d.fundingRate);
    row.nextFundingTime = Number(d.nextFundingTime);
    row.openInterestBase = Number(d.openInterest);
    row.markPrice = Number(d.markPrice);
  }
  return row;
}

// ---- Fetchers ----

async function fillVenue(venue: string, symbol: string): Promise<VenueRow> {
  const row = emptyRow(venue);
  const base = symbol.replace("USDT", "");
  try {
    if (venue === "Binance") {
      const [prem, oi] = await Promise.allSettled([
        getJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol}`),
        getJson(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${symbol}`),
      ]);
      if (prem.status === "fulfilled") parseBinance(prem.value, row);
      if (oi.status === "fulfilled") parseBinanceOi(oi.value, row);
      if (prem.status === "rejected" && oi.status === "rejected") throw prem.reason;
    } else if (venue === "OKX") {
      const inst = `${base}-USDT-SWAP`;
      const [fund, oi, mark] = await Promise.allSettled([
        getJson(`https://www.okx.com/api/v5/public/funding-rate?instId=${inst}`),
        getJson(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&uly=${base}-USDT`),
        getJson(`https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=${inst}`),
      ]);
      if (fund.status === "fulfilled") parseOkxFunding(fund.value, row);
      if (oi.status === "fulfilled") parseOkxOi(oi.value, row);
      if (mark.status === "fulfilled") parseOkxMark(mark.value, row);
      if (fund.status === "rejected" && oi.status === "rejected" && mark.status === "rejected") throw fund.reason;
    } else if (venue === "Bitget") {
      const [fund, oi, tick] = await Promise.allSettled([
        getJson(`https://api.bitget.com/api/v2/mix/market/current-fund-rate?symbol=${symbol}&productType=USDT-FUTURES`),
        getJson(`https://api.bitget.com/api/v2/mix/market/open-interest?symbol=${symbol}&productType=USDT-FUTURES`),
        getJson(`https://api.bitget.com/api/v2/mix/market/ticker?symbol=${symbol}&productType=USDT-FUTURES`),
      ]);
      if (fund.status === "fulfilled") parseBitgetFunding(fund.value, row);
      if (oi.status === "fulfilled") parseBitgetOi(oi.value, row);
      if (tick.status === "fulfilled") parseBitgetMark(tick.value, row);
      if (fund.status === "rejected" && oi.status === "rejected" && tick.status === "rejected") throw fund.reason;
    } else if (venue === "Bybit") {
      const j = await getJson(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${symbol}`);
      parseBybit(j, row);
    }
    if (row.fundingRate === null && row.openInterestBase === null && row.markPrice === null) row.error = "no data returned";
  } catch (e: any) {
    row.error = String(e?.message ?? e).slice(0, 60);
  }
  return row;
}

/** Fetch every venue in parallel. Rows come back in VENUES order. */
export async function fetchDerivatives(symbol: string): Promise<VenueRow[]> {
  return Promise.all(VENUES.map((v) => fillVenue(v, symbol)));
}

// ---- Helpers (pure, unit-tested) ----

/** Annualize a per-interval funding rate: rate * intervals per day * 365. */
export function annualizeFunding(rate: number, intervalHours = 8): number {
  return rate * (24 / intervalHours) * 365;
}

/** Plain-English meaning of a funding rate. */
export function fundingTone(rate: number): string {
  if (rate > 0.0005) return "strongly positive: longs pay shorts a lot, the market is crowded long";
  if (rate > 0.00005) return "positive: longs pay shorts, more traders are long";
  if (rate < -0.0005) return "strongly negative: shorts pay longs a lot, the market is crowded short";
  if (rate < -0.00005) return "negative: shorts pay longs, more traders are short";
  return "near zero: longs and shorts are balanced";
}

/** Highest minus lowest funding across venues that answered (null if <2 did). */
export function fundingSpread(rows: VenueRow[]): number | null {
  const rates = rows.filter((r) => r.fundingRate !== null).map((r) => r.fundingRate as number);
  if (rates.length < 2) return null;
  return Math.max(...rates) - Math.min(...rates);
}

/** Format open interest in coins with K/M/B suffixes. */
export function formatOi(base: number | null): string {
  if (base === null || Number.isNaN(base)) return "-";
  const abs = Math.abs(base);
  if (abs >= 1e9) return (base / 1e9).toFixed(2) + "B";
  if (abs >= 1e6) return (base / 1e6).toFixed(2) + "M";
  if (abs >= 1e3) return (base / 1e3).toFixed(1) + "K";
  return base.toFixed(2);
}
