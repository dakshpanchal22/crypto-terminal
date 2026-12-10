// Futures section: funding, annualised funding, next settlement, open interest and basis, for the majors.
//
// Everything here is measured from a public venue endpoint and carries its source. The browser cannot reach
// Binance futures (451 restricted location), Bybit (403 country block) or OKX's statistics endpoints (origin
// not allowed), so a venue that does not answer is reported as unavailable with its reason, never estimated.
// OKX public funding/ticker/open-interest and Bitget public funding/open-interest/ticker do answer from here.

import type { Liq } from "./liquidations";
import { HISTORY_API } from "./hosted";
import { VENUES as SPOT_VENUES, parseBitgetSpot, parseOkxSpot } from "./spotVenues";

export interface FutVenue {
  venue: string;
  funding: number | null; // fraction per funding interval (0.0001 = 0.01%)
  intervalHours: number;
  nextFunding: number | null; // ms
  oi: number | null; // open interest as the venue reports it
  oiUnit: "coin" | "USD" | null;
  mark: number | null;
  /** When this venue's mark was read, ms. The basis is only printed when it matches the spot's read time. */
  markAt?: number | null;
  /** Basis for this venue, computed from a mark and a spot read in the same call. Null when that could not be done. */
  basisPct?: number | null;
  error: string | null;
  /** Open interest now against a few hours ago, when the venue publishes a free series for it. */
  oiShiftPct?: number | null;
  oiShiftHours?: number;
  /** Share of accounts long, where the venue publishes the split. */
  longShort?: number | null;
}

export interface FutRow { coin: string; venues: FutVenue[]; spot: number | null; spotSource: string | null; spotAt?: number | null }

export const FUT_MAJORS = ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE"];

/** Funding as a percentage per interval, and the same rate carried to a year. */
export function annualise(rate: number | null, intervalHours: number): { perIntervalPct: number | null; perYearPct: number | null } {
  if (rate === null || !Number.isFinite(rate) || !(intervalHours > 0)) return { perIntervalPct: null, perYearPct: null };
  const per = rate * 100;
  return { perIntervalPct: per, perYearPct: per * (24 / intervalHours) * 365 };
}

/** Perpetual mark against spot, in percent. Positive means the perp trades above spot. */
export function basis(mark: number | null, spot: number | null): number | null {
  if (mark === null || spot === null || !(spot > 0) || !Number.isFinite(mark) || !Number.isFinite(spot)) return null;
  return ((mark - spot) / spot) * 100;
}

/**
 * Basis, but only when both legs were read at the same moment.
 *
 * The two legs come from different calls: the spot from an OKX ticker (or the Worker's cached index price) and the
 * mark from the venue. During a fast move a spot that is minutes old against a fresh mark prints a basis several
 * times its real size, which is what the Futures table did. Rather than clamp the figure, the pair is refused when
 * the legs are further apart than `maxGapMs`, and the gap is returned so the cell can say why it is empty.
 */
export function basisPinned(
  mark: number | null,
  markAt: number | null | undefined,
  spot: number | null,
  spotAt: number | null | undefined,
  maxGapMs = 20_000,
): { pct: number | null; gapMs: number | null } {
  const b = basis(mark, spot);
  if (b === null) return { pct: null, gapMs: null };
  if (markAt == null || spotAt == null) return { pct: null, gapMs: null };
  const gap = Math.abs(markAt - spotAt);
  if (!Number.isFinite(gap) || gap > maxGapMs) return { pct: null, gapMs: gap };
  return { pct: b, gapMs: gap };
}

/** How far away the next settlement is, in plain words. */
export function untilFunding(next: number | null, now = Date.now()): string {
  if (next === null || !Number.isFinite(next)) return "not published";
  const mins = Math.round((next - now) / 60000);
  if (mins <= 0) return "due now";
  if (mins < 60) return `in ${mins}m`;
  return `in ${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export interface LadderBucket { price: number; usd: number; longUsd: number; shortUsd: number; count: number }

/** Liquidation notional bucketed by price, for a ladder under the current price. Measured events only.
 *  Venues do not publish the leverage behind a liquidation, so this is a price ladder, not a leverage map. */
export function ladder(liqs: Liq[], spot: number | null, buckets = 14, windowPct = 6): LadderBucket[] {
  if (!(spot && spot > 0)) return [];
  const lo = spot * (1 - windowPct / 100), hi = spot * (1 + windowPct / 100);
  const step = (hi - lo) / buckets;
  const out: LadderBucket[] = Array.from({ length: buckets }, (_, i) => ({ price: lo + step * (i + 0.5), usd: 0, longUsd: 0, shortUsd: 0, count: 0 }));
  for (const l of liqs) {
    if (!(l.price >= lo && l.price < hi) || !(l.usd > 0)) continue;
    const i = Math.min(buckets - 1, Math.max(0, Math.floor((l.price - lo) / step)));
    const b = out[i];
    b.usd += l.usd;
    b.count += 1;
    if (l.side === "long") b.longUsd += l.usd; else b.shortUsd += l.usd;
  }
  return out;
}

const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === "") return null;
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
};

async function getJson(url: string, ms = 8000): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function okx(coin: string): Promise<FutVenue> {
  const inst = `${coin}-USDT-SWAP`;
  const v: FutVenue = { venue: "OKX", funding: null, intervalHours: 8, nextFunding: null, oi: null, oiUnit: null, mark: null, error: null };
  const [f, oi, mk] = await Promise.allSettled([
    getJson(`https://www.okx.com/api/v5/public/funding-rate?instId=${inst}`),
    getJson(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${inst}`),
    getJson(`https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=${inst}`),
  ]);
  if (f.status === "fulfilled") {
    const d = f.value?.data?.[0];
    if (d) { v.funding = num(d.fundingRate); v.nextFunding = num(d.fundingTime); }
  }
  // The funding response carries no mark price, so the mark comes from the mark-price endpoint.
  if (mk.status === "fulfilled") v.mark = num(mk.value?.data?.[0]?.markPx);
  if (oi.status === "fulfilled") {
    const d = oi.value?.data?.[0];
    if (d) { v.oi = num(d.oiUsd) ?? num(d.oiCcy); v.oiUnit = num(d.oiUsd) ? "USD" : "coin"; }
  }
  if (v.funding === null && v.oi === null) v.error = f.status === "rejected" ? String(f.reason).slice(0, 50) : "no data";
  return v;
}

async function bitget(coin: string): Promise<FutVenue> {
  const sym = `${coin}USDT`;
  const v: FutVenue = { venue: "Bitget", funding: null, intervalHours: 8, nextFunding: null, oi: null, oiUnit: null, mark: null, error: null };
  const [f, oi, tk] = await Promise.allSettled([
    getJson(`https://api.bitget.com/api/v2/mix/market/current-fund-rate?symbol=${sym}&productType=usdt-futures`),
    getJson(`https://api.bitget.com/api/v2/mix/market/open-interest?symbol=${sym}&productType=usdt-futures`),
    getJson(`https://api.bitget.com/api/v2/mix/market/ticker?symbol=${sym}&productType=usdt-futures`),
  ]);
  if (f.status === "fulfilled") {
    const d = f.value?.data?.[0];
    // Bitget names the next settlement "nextUpdate"; the funding endpoint publishes no mark price.
    if (d) { v.funding = num(d.fundingRate); v.nextFunding = num(d.nextUpdate); v.intervalHours = Number(d.fundingRateInterval) || 8; }
  }
  if (tk.status === "fulfilled") v.mark = num(tk.value?.data?.[0]?.markPrice);
  if (oi.status === "fulfilled") {
    const d = oi.value?.data?.openInterestList?.[0];
    if (d) { v.oi = num(d.size); v.oiUnit = "coin"; }
  }
  if (v.funding === null && v.oi === null) v.error = f.status === "rejected" ? String(f.reason).slice(0, 50) : "no data";
  return v;
}

/** Binance and Bybit are attempted too: if a future network change lets them through, the row fills itself. */
async function binance(coin: string): Promise<FutVenue> {
  const v: FutVenue = { venue: "Binance", funding: null, intervalHours: 8, nextFunding: null, oi: null, oiUnit: null, mark: null, error: null };
  try {
    const j = await getJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${coin}USDT`);
    v.funding = num(j.lastFundingRate); v.nextFunding = num(j.nextFundingTime); v.mark = num(j.markPrice);
  } catch (e) { v.error = String((e as Error).message || e).slice(0, 50); }
  return v;
}

async function bybit(coin: string): Promise<FutVenue> {
  const v: FutVenue = { venue: "Bybit", funding: null, intervalHours: 8, nextFunding: null, oi: null, oiUnit: null, mark: null, error: null };
  try {
    const j = await getJson(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${coin}USDT`);
    const d = j?.result?.list?.[0];
    if (!d) throw new Error("no ticker");
    v.funding = num(d.fundingRate); v.nextFunding = num(d.nextFundingTime); v.mark = num(d.markPrice);
    v.oi = num(d.openInterestValue) ?? num(d.openInterest); v.oiUnit = num(d.openInterestValue) ? "USD" : "coin";
  } catch (e) { v.error = String((e as Error).message || e).slice(0, 50); }
  return v;
}

/**
 * The spot leg for one coin, per venue, all read in one call: a venue's own spot where this browser can reach it
 * (OKX and Bitget), and OKX's otherwise. This is the same rule the Basis page uses and prints per row, so the two
 * panels are quoting one definition rather than two.
 */
export async function fetchSpotLegs(coins: string[]): Promise<{ at: number; byCoin: Record<string, { own: Record<string, number | null>; okx: number | null }> }> {
  const byCoin: Record<string, { own: Record<string, number | null>; okx: number | null }> = {};
  await Promise.all(coins.map(async (c) => {
    const okxDef = SPOT_VENUES.find((v) => v.id === "okx")!;
    const bgDef = SPOT_VENUES.find((v) => v.id === "bitget")!;
    const at = Date.now();
    const [o, b] = await Promise.allSettled([getJson(okxDef.url(c)), getJson(bgDef.url(c))]);
    const okx = o.status === "fulfilled" ? parseOkxSpot(o.value, `${c}USDT`, at).last : null;
    const bg = b.status === "fulfilled" ? parseBitgetSpot(b.value, `${c}USDT`, at).last : null;
    byCoin[c] = { own: { OKX: okx, Bitget: bg }, okx };
  }));
  return { at: Date.now(), byCoin };
}

/** Spot prices for the basis, from OKX spot (public, reachable from the browser). */
export async function fetchSpot(coins: string[]): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  await Promise.all(coins.map(async (c) => {
    try { const j = await getJson(`https://www.okx.com/api/v5/market/ticker?instId=${c}-USDT`); out[c] = num(j?.data?.[0]?.last); }
    catch { out[c] = null; }
  }));
  return out;
}

/** The Worker's proxy, which can reach the statistics endpoints the browser is not allowed to call.
 *  Returns null when the route is not live, so the panel falls back to the direct venue calls. */
async function viaWorker(coins: string[]): Promise<FutRow[] | null> {
  try {
    const js = await Promise.all(coins.map((c) => getJson(`${HISTORY_API}/api/futures?coin=${c}`, 9000)));
    const rows: FutRow[] = [];
    for (let i = 0; i < coins.length; i++) {
      const j = js[i];
      if (!j || !j.venues) return null;
      const venues: FutVenue[] = Object.keys(j.venues).map((name) => {
        const v = j.venues[name] || {};
        return {
          venue: name,
          funding: v.funding ? num(v.funding.rate) : null,
          intervalHours: Number(v.funding?.intervalHours) || 8,
          nextFunding: v.funding ? num(v.funding.next) : null,
          oi: v.oi ? num(v.oi.now) : null,
          oiUnit: v.oi ? (v.oi.unit === "coin" ? "coin" : "USD") : null,
          mark: num(v.mark),
          basisPct: num(v.basisPct),
          error: v.error ? String(v.error).slice(0, 50) : null,
          oiShiftPct: v.oi ? num(v.oi.shiftPct) : null,
          oiShiftHours: v.oi ? Number(v.oi.hours) || 0 : 0,
          longShort: v.longShort ? num(v.longShort.ratio) : null,
        };
      });
      const fetchedAt = num(j.fetched);
      for (const v of venues) v.markAt = fetchedAt;
      rows.push({ coin: coins[i], spot: num(j.spot), spotSource: j.spotSource || null, spotAt: fetchedAt, venues });
    }
    return rows.some((r) => r.venues.some((v) => v.funding !== null || v.oi !== null)) ? rows : null;
  } catch { return null; }
}

/** The browser-only path: every venue read directly. It answers in a few hundred milliseconds because the exchange
 *  APIs are fast from here, but it has no open-interest history and no long/short account split, which the worker
 *  proxy supplies. The Futures view paints this first so the table is never blank while the proxy thinks. */
export async function fetchFuturesDirect(coins: string[] = FUT_MAJORS): Promise<{ rows: FutRow[]; spotSource: string | null }> {
  const legs = await fetchSpotLegs(coins);
  const rows = await Promise.all(coins.map(async (coin) => {
    const venues = await Promise.all([okx(coin), bitget(coin), binance(coin), bybit(coin)]);
    const markAt = Date.now();
    const leg = legs.byCoin[coin];
    for (const v of venues) {
      v.markAt = markAt;
      const own = leg?.own[v.venue] ?? null;
      const spot = own ?? leg?.okx ?? null;
      v.basisPct = basis(v.mark, spot);
    }
    return { coin, spot: leg?.okx ?? null, spotSource: leg?.okx ? "OKX spot" : null, spotAt: markAt, venues };
  }));
  return { rows, spotSource: rows.some((r) => r.spot !== null) ? "OKX spot" : null };
}

export async function fetchFutures(coins: string[] = FUT_MAJORS): Promise<{ rows: FutRow[]; spotSource: string | null; proxied: boolean }> {
  // The proxy and the spot prices are independent, so they are fetched together rather than one after the other.
  const [proxied, spots] = await Promise.all([viaWorker(coins), fetchSpot(coins)]);
  if (proxied) {
    // The proxy can miss a venue, or a field inside one (no mark price, no spot). Fill each gap from the
    // browser, which can reach OKX and Bitget directly, and only report unavailable if both routes fail.
    const direct: Record<string, (c: string) => Promise<FutVenue>> = { OKX: okx, Bitget: bitget };
    await Promise.all(proxied.map(async (row) => {
      if (row.spot === null && spots[row.coin]) { row.spot = spots[row.coin]; row.spotSource = "OKX spot"; }
      await Promise.all(row.venues.map(async (v, i) => {
        const missingMark = v.mark === null && (v.funding !== null || v.oi !== null);
        const missingAll = v.funding === null && v.oi === null;
        if (!missingMark && !missingAll) return;
        const fn = direct[v.venue];
        if (!fn) return;
        try {
          // Both legs or neither: a mark refreshed from the browser against the Worker's older spot is exactly the
          // mixed pair that printed a basis ten times too large.
          const [fresh, freshSpot] = await Promise.all([fn(row.coin), missingMark || missingAll ? fetchSpot([row.coin]) : Promise.resolve({} as Record<string, number | null>)]);
          if (freshSpot[row.coin]) { row.spot = freshSpot[row.coin]; row.spotAt = Date.now(); row.spotSource = "OKX spot"; }
          fresh.markAt = Date.now();
          // The refreshed mark gets a basis from the spot fetched beside it, never from the Worker's older one.
          fresh.basisPct = basis(fresh.mark, freshSpot[row.coin] ?? row.spot);
          if (missingAll && (fresh.funding !== null || fresh.oi !== null)) {
            row.venues[i] = { ...fresh, oiShiftPct: v.oiShiftPct ?? null, longShort: v.longShort ?? null };
          } else if (fresh.mark !== null) {
            row.venues[i] = { ...v, mark: fresh.mark, basisPct: fresh.basisPct, markAt: fresh.markAt, error: null };
          }
        } catch { /* stays as the proxy reported it */ }
      }));
    }));
    return { rows: proxied, spotSource: "OKX spot", proxied: true };
  }
  const d = await fetchFuturesDirect(coins);
  return { rows: d.rows, spotSource: d.spotSource, proxied: false };
}
