// Funding rate and open interest: real exchange data where the browser can reach it.
//
// Two kinds of row, always labelled in the panel:
//   direct    - fetched straight from the exchange in the user's browser (OKX, Bitget). Live.
//   aggregate - from CoinGecko's public derivatives list, which republishes several venues
//               (Binance, Bybit, MEXC, Gate and others). Cached upstream, so it can lag a few minutes.
// Nothing here is modelled or estimated: a number that is not reported is null, never filled in.
// Open interest history is not offered by these free feeds, so only the current snapshot is shown.

export type Source = "direct" | "aggregate";

export interface FundingVenue {
  venue: string;
  source: Source;
  funding: number | null; // fraction per funding interval (0.0001 = 0.01%)
  intervalHours: number;
  nextFunding: number | null; // ms since epoch
  oiCcy: number | null;
  oiUsd: number | null;
  mark: number | null;
  history: number[]; // recent funding readings, oldest first, as fractions
  error: string | null;
}

const TIMEOUT_MS = 9000;

async function getJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const row = (venue: string, source: Source): FundingVenue => ({ venue, source, funding: null, intervalHours: 8, nextFunding: null, oiCcy: null, oiUsd: null, mark: null, history: [], error: null });

/** Annualised funding: the rate repeated every interval for a year. Assumes the interval and rate hold. */
export function annualizeFunding(funding: number, intervalHours = 8): number {
  if (!(intervalHours > 0)) return 0;
  return funding * (24 / intervalHours) * 365;
}

/** "3h 12m" until the next funding payment, or an em dash when the venue did not say. */
export function countdown(next: number | null, now = Date.now()): string {
  if (next === null || !Number.isFinite(next)) return "-";
  const ms = next - now;
  if (ms <= 0) return "now";
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// ---- OKX (direct) ----
export function parseOkxFunding(j: any, r: FundingVenue): FundingVenue {
  const d = j?.data?.[0];
  if (d) {
    // OKX publishes fundingTime (the next settlement) and nextFundingTime (the one after it). Counting to
    // nextFundingTime puts the clock eight hours late, which is what the F1 table used to do.
    const next = Number(d.fundingTime);
    const after = Number(d.nextFundingTime);
    r.funding = Number(d.fundingRate);
    r.nextFunding = Number.isFinite(next) && next > 0 ? next : (Number.isFinite(after) && after > 0 ? after : null);
    const gap = (after - next) / 3600000;
    r.intervalHours = Number.isFinite(gap) && gap > 0 && gap <= 24 ? gap : 8;
  }
  return r;
}
export function parseOkxHistory(j: any): number[] {
  const d = j?.data;
  if (!Array.isArray(d)) return [];
  return d.map((x: any) => Number(x.fundingRate)).filter((x: number) => Number.isFinite(x)).reverse();
}
export function parseOkxOi(j: any, r: FundingVenue): FundingVenue {
  const d = j?.data?.[0];
  if (d) { r.oiCcy = Number(d.oiCcy); r.oiUsd = Number(d.oiUsd); }
  return r;
}
export function parseOkxMark(j: any, r: FundingVenue): FundingVenue {
  const d = j?.data?.[0];
  if (d) r.mark = Number(d.markPx);
  return r;
}

// ---- Bitget (direct) ----
export function parseBitgetTicker(j: any, r: FundingVenue): FundingVenue {
  const d = j?.data?.[0];
  if (d) { r.mark = Number(d.lastPr); r.funding = Number(d.fundingRate); r.nextFunding = Number(d.nextFundingTime) || null; }
  return r;
}
export function parseBitgetOi(j: any, r: FundingVenue): FundingVenue {
  const d = j?.data?.openInterestList?.[0];
  if (d) r.oiCcy = Number(d.size);
  return r;
}
export function parseBitgetHistory(j: any): number[] {
  const d = j?.data;
  if (!Array.isArray(d)) return [];
  return d.map((x: any) => Number(x.fundingRate)).filter((x: number) => Number.isFinite(x)).reverse();
}

// ---- CoinGecko aggregate ----
/** CoinGecko reports funding as a percent per interval, so divide by 100 to get the fraction used everywhere here. */
export function parseGeckoRows(j: any, base: string): FundingVenue[] {
  if (!Array.isArray(j)) return [];
  const want = new Set([`${base}USDT`, `${base}USDC`]);
  const byMarket = new Map<string, any>();
  for (const x of j) {
    if (!x || typeof x.symbol !== "string" || !want.has(x.symbol)) continue;
    if (x.contract_type && x.contract_type !== "perpetual") continue;
    const key = String(x.market || "");
    const prev = byMarket.get(key);
    // keep the USDT perpetual when a venue lists several contracts for the same coin
    if (!prev || (x.symbol.endsWith("USDT") && !String(prev.symbol).endsWith("USDT"))) byMarket.set(key, x);
  }
  const out: FundingVenue[] = [];
  for (const [market, x] of byMarket) {
    const r = row(market.replace(/\s*\((Futures|Derivatives)\)/i, ""), "aggregate");
    const f = Number(x.funding_rate), oi = Number(x.open_interest), px = Number(x.price);
    r.funding = Number.isFinite(f) ? f / 100 : null;
    r.oiUsd = Number.isFinite(oi) ? oi : null;
    r.mark = Number.isFinite(px) ? px : null;
    out.push(r);
  }
  return out.sort((a, b) => (b.oiUsd ?? 0) - (a.oiUsd ?? 0));
}

const okxInst = (base: string) => `${base}-USDT-SWAP`;
const bitgetSym = (base: string) => `${base}USDT`;

/** Everything the browser can reach for one coin: OKX and Bitget direct, plus CoinGecko's aggregate list. */
/** Rows that reported something, plus the venues that were asked directly and errored. A panel needs both to tell
 *  "the venues answered with nothing" apart from "no venue answered", which are different facts. */
export interface FundingReport { rows: FundingVenue[]; failures: string[] }

export async function fetchFundingOi(base: string): Promise<FundingReport> {
  const okx = row("OKX", "direct"), bit = row("Bitget", "direct");
  const tasks: Promise<unknown>[] = [
    getJson(`https://www.okx.com/api/v5/public/funding-rate?instId=${okxInst(base)}`).then((j) => parseOkxFunding(j, okx)).catch((e) => { okx.error = short(e); }),
    getJson(`https://www.okx.com/api/v5/public/funding-rate-history?instId=${okxInst(base)}&limit=24`).then((j) => { okx.history = parseOkxHistory(j); }).catch(() => {}),
    getJson(`https://www.okx.com/api/v5/public/open-interest?instId=${okxInst(base)}`).then((j) => parseOkxOi(j, okx)).catch((e) => { okx.error = okx.error ?? short(e); }),
    getJson(`https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=${okxInst(base)}`).then((j) => parseOkxMark(j, okx)).catch(() => {}),
    getJson(`https://api.bitget.com/api/v2/mix/market/ticker?symbol=${bitgetSym(base)}&productType=usdt-futures`).then((j) => parseBitgetTicker(j, bit)).catch((e) => { bit.error = short(e); }),
    getJson(`https://api.bitget.com/api/v2/mix/market/open-interest?symbol=${bitgetSym(base)}&productType=usdt-futures`).then((j) => parseBitgetOi(j, bit)).catch((e) => { bit.error = bit.error ?? short(e); }),
    getJson(`https://api.bitget.com/api/v2/mix/market/history-fund-rate?symbol=${bitgetSym(base)}&productType=usdt-futures&pageSize=24`).then((j) => { bit.history = parseBitgetHistory(j); }).catch(() => {}),
  ];
  let agg: FundingVenue[] = [];
  const gecko = getJson("https://api.coingecko.com/api/v3/derivatives?include_tickers=unexpired").then((j) => { agg = parseGeckoRows(j, base); }).catch(() => {});
  await Promise.all([...tasks, gecko]);
  // direct rows win over the aggregate copy of the same venue
  const direct = [okx, bit].filter((r) => r.funding !== null || r.oiUsd !== null || r.oiCcy !== null);
  const names = new Set(direct.map((r) => r.venue.toLowerCase()));
  const failures = [okx, bit].filter((r) => !!r.error && !direct.includes(r)).map((r) => r.venue);
  return { rows: [...direct, ...agg.filter((r) => !names.has(r.venue.toLowerCase()))], failures };
}

function short(e: unknown): string {
  const s = String((e as Error)?.message ?? e);
  return s.length > 60 ? s.slice(0, 60) : s;
}

/** Highest and lowest funding across the rows that reported one, as a spread in fractions. */
export function fundingSpread(rows: FundingVenue[]): { high: FundingVenue; low: FundingVenue; spread: number } | null {
  const withF = rows.filter((r) => r.funding !== null);
  if (withF.length < 2) return null;
  const sorted = [...withF].sort((a, b) => (b.funding as number) - (a.funding as number));
  const high = sorted[0], low = sorted[sorted.length - 1];
  return { high, low, spread: (high.funding as number) - (low.funding as number) };
}

/** Open interest in USD for one coin, from the venue that reports it directly. Null when nobody answers. */
export async function fetchOiUsd(base: string): Promise<{ venue: string; usd: number } | null> {
  try {
    const j = await getJson(`https://www.okx.com/api/v5/public/open-interest?instId=${okxInst(base)}`);
    const usd = Number(j?.data?.[0]?.oiUsd);
    if (Number.isFinite(usd) && usd > 0) return { venue: "OKX", usd };
  } catch { /* nothing to fall back to */ }
  return null;
}

// ---- Stored history from the Krypto Shesha collector (Cloudflare Worker + D1) ----
// The collector samples funding and open interest every 5 minutes and stores them.
// These rows are what it stored, so unlike the live table they can show change over time.
// A window with too little stored history reports null and the panel prints "-": nothing is filled in.

export interface Change { from: number; to: number; pct: number; at: number }
export interface ChangeWindow { h1: Change | null; h4: Change | null; h24: Change | null }
export interface StoredVenue {
  venue: string;
  src: string;
  samples: number;
  ts: number;
  funding: number | null;
  oiUsd: number | null;
  oiCcy: number | null;
  mark: number | null;
  oiUsdChange: ChangeWindow;
  fundingChange: ChangeWindow;
}
export interface StoredDeriv { coin: string; venues: StoredVenue[]; error: string | null }

function numOrNull(x: unknown): number | null {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (typeof x === "string" && x.trim() !== "") { const n = Number(x); return Number.isFinite(n) ? n : null; }
  return null;
}

function asChange(x: any): Change | null {
  if (!x || typeof x !== "object") return null;
  const from = numOrNull(x.from), to = numOrNull(x.to), pct = numOrNull(x.pct);
  if (from === null || to === null || pct === null) return null;
  return { from, to, pct, at: numOrNull(x.at) ?? 0 };
}

function asWindow(x: any): ChangeWindow {
  return { h1: asChange(x?.h1), h4: asChange(x?.h4), h24: asChange(x?.h24) };
}

/** Reads the collector's /api/deriv answer. Missing or malformed pieces become null, never a guessed number. */
export function parseStoredDeriv(j: any): StoredDeriv {
  const coin = typeof j?.coin === "string" ? j.coin : "";
  const error = typeof j?.error === "string" ? j.error : null;
  const raw = Array.isArray(j?.venues) ? j.venues : [];
  const venues: StoredVenue[] = raw
    .filter((v: any) => v && typeof v.venue === "string")
    .map((v: any): StoredVenue => ({
      venue: v.venue,
      src: typeof v.src === "string" ? v.src : "",
      samples: numOrNull(v.samples) ?? 0,
      ts: numOrNull(v.last?.ts) ?? 0,
      funding: numOrNull(v.last?.funding),
      oiUsd: numOrNull(v.last?.oi_usd),
      oiCcy: numOrNull(v.last?.oi_ccy),
      mark: numOrNull(v.last?.mark),
      oiUsdChange: asWindow(v.oi_usd_change),
      fundingChange: asWindow(v.funding_change),
    }))
    .sort((a: StoredVenue, b: StoredVenue) => (b.oiUsd ?? 0) - (a.oiUsd ?? 0));
  return { coin, venues, error };
}

/** One coin's stored funding and open interest series from the collector. */
export async function fetchStoredDeriv(apiBase: string, base: string, hours = 24): Promise<StoredDeriv> {
  const j = await getJson(`${apiBase}/api/deriv?coin=${encodeURIComponent(base)}&hours=${hours}`);
  return parseStoredDeriv(j);
}

/** What a visitor should read when the stored-history read fails. The server's own message is not fit to print:
 *  "deriv table not created yet" is an internal table name, and a stranger reading it learns nothing they can use.
 *  Known causes get a sentence; anything else says the read failed without quoting it. The raw error stays in the
 *  network log where it belongs. */
// The one sentence a visitor gets when the stored series is not there yet. The panel uses it both when the collector
// answered with an error and when it answered with nothing at all, so the same news is never printed twice.
export const STORED_UNAVAILABLE = "Stored history is not available yet: the collector has not started saving this series. The live table above is unaffected.";

export function storedHistoryNote(err: string): string {
  const e = String(err ?? "");
  if (/not created|no such table|does not exist|missing/i.test(e)) return STORED_UNAVAILABLE;
  if (/timeout|abort|no answer/i.test(e)) return "Stored history did not answer in time. The live table above is unaffected.";
  return "Stored history could not be read just now. The live table above is unaffected.";
}
