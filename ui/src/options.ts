// Options and futures-curve analytics from Deribit's public market data.
// Deribit only lists options for a few coins (BTC and ETH were available when this
// was built; SOL returned an empty list). Nothing here is trading or advice.

export type OptCcy = "BTC" | "ETH";
export const OPT_CCYS: OptCcy[] = ["BTC", "ETH"];

const BASE = "https://www.deribit.com/api/v2/public/";
export const optionsUrl = (c: OptCcy) => `${BASE}get_book_summary_by_currency?currency=${c}&kind=option`;
export const futuresUrl = (c: OptCcy) => `${BASE}get_book_summary_by_currency?currency=${c}&kind=future`;
export const dvolUrl = (c: OptCcy, now: number) => `${BASE}get_volatility_index_data?currency=${c}&resolution=3600&start_timestamp=${now - 7 * 86400000}&end_timestamp=${now}`;
/** A year of daily closes: about 15 KB, enough to say where today's volatility sits against the past year. */
export const dvolYearUrl = (c: OptCcy, now: number) => `${BASE}get_volatility_index_data?currency=${c}&resolution=1D&start_timestamp=${now - 370 * 86400000}&end_timestamp=${now}`;
export const fundingHistUrl = (c: OptCcy, now: number) => `${BASE}get_funding_rate_history?instrument_name=${c}-PERPETUAL&start_timestamp=${now - 7 * 86400000}&end_timestamp=${now}`;

const MONTHS: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Deribit expiries are 08:00 UTC on the named day. "9DEC26" -> ms. */
export function parseExpiry(tag: string): number | null {
  const m = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(tag);
  if (!m || !(m[2] in MONTHS)) return null;
  return Date.UTC(2000 + Number(m[3]), MONTHS[m[2]], Number(m[1]), 8, 0, 0);
}

export interface Opt { expiryTag: string; expiry: number; strike: number; type: "C" | "P"; markIv: number | null; bid: number | null; ask: number | null; markUsd: number | null; oi: number; volume: number; underlying: number | null }

export function parseOptions(j: any): Opt[] {
  const rows = Array.isArray(j?.result) ? j.result : [];
  const out: Opt[] = [];
  for (const r of rows) {
    const p = String(r?.instrument_name ?? "").split("-");
    if (p.length !== 4 || (p[3] !== "C" && p[3] !== "P")) continue;
    const expiry = parseExpiry(p[1]); const strike = Number(p[2]);
    if (expiry === null || !Number.isFinite(strike)) continue;
    const und = num(r.underlying_price);
    const usd = (x: number | null) => (x !== null && und !== null ? x * und : null);
    out.push({ expiryTag: p[1], expiry, strike, type: p[3], markIv: num(r.mark_iv), bid: usd(num(r.bid_price)), ask: usd(num(r.ask_price)), markUsd: usd(num(r.mark_price)), oi: num(r.open_interest) ?? 0, volume: num(r.volume) ?? 0, underlying: und });
  }
  return out;
}

export function expiries(o: Opt[]): { tag: string; ms: number }[] {
  const m = new Map<string, number>();
  for (const x of o) m.set(x.expiryTag, x.expiry);
  return [...m].map(([tag, ms]) => ({ tag, ms })).sort((a, b) => a.ms - b.ms);
}

export interface Strike { strike: number; call: Opt | null; put: Opt | null }
export function chainFor(o: Opt[], tag: string): Strike[] {
  const m = new Map<number, Strike>();
  for (const x of o) {
    if (x.expiryTag !== tag) continue;
    const s = m.get(x.strike) ?? { strike: x.strike, call: null, put: null };
    if (x.type === "C") s.call = x; else s.put = x;
    m.set(x.strike, s);
  }
  return [...m.values()].sort((a, b) => a.strike - b.strike);
}

/** Put OI divided by call OI. null when there is no call open interest. */
export function putCallRatio(o: Opt[]): number | null {
  let c = 0, p = 0;
  for (const x of o) { if (x.type === "C") c += x.oi; else p += x.oi; }
  return c > 0 ? p / c : null;
}

/** Strike where option holders would collectively collect the least at expiry, by open interest.
 *  A rough, commonly quoted heuristic. It assumes all open interest is held to expiry. */
export function maxPain(chain: Strike[]): number | null {
  if (chain.length === 0) return null;
  // With no open interest every strike costs the same zero, so the first one would win by accident.
  // An expiry nobody holds is not a max pain of the lowest strike: refuse it.
  const anyOi = chain.some((s) => (s.call?.oi ?? 0) > 0 || (s.put?.oi ?? 0) > 0);
  if (!anyOi) return null;
  let best: number | null = null, bestPay = Infinity;
  for (const k of chain) {
    let pay = 0;
    for (const s of chain) {
      pay += (s.call?.oi ?? 0) * Math.max(0, k.strike - s.strike);
      pay += (s.put?.oi ?? 0) * Math.max(0, s.strike - k.strike);
    }
    if (pay < bestPay) { bestPay = pay; best = k.strike; }
  }
  return best;
}

/** Implied vol of the strike nearest the spot price, averaging call and put when both exist. */
export function atmIv(chain: Strike[], spot: number | null): number | null {
  if (spot === null || chain.length === 0) return null;
  const k = chain.reduce((a, b) => (Math.abs(b.strike - spot) < Math.abs(a.strike - spot) ? b : a));
  const v = [k.call?.markIv, k.put?.markIv].filter((x): x is number => typeof x === "number" && x > 0);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export interface TermPoint { tag: string; days: number; atmIv: number | null; putCall: number | null; maxPain: number | null; oi: number }
export function termStructure(o: Opt[], now: number): TermPoint[] {
  const spot = o.find((x) => x.underlying !== null)?.underlying ?? null;
  return expiries(o).filter((e) => e.ms > now).map((e) => {
    const ch = chainFor(o, e.tag);
    const mine = o.filter((x) => x.expiryTag === e.tag);
    const und = mine.find((x) => x.underlying !== null)?.underlying ?? spot;
    return { tag: e.tag, days: (e.ms - now) / 86400000, atmIv: atmIv(ch, und), putCall: putCallRatio(mine), maxPain: maxPain(ch), oi: mine.reduce((a, b) => a + b.oi, 0) };
  });
}

/** Skew: put IV minus call IV at points 10% below and above spot. Positive means puts are pricier. */
export function skew10(chain: Strike[], spot: number | null): number | null {
  if (spot === null) return null;
  const near = (target: number, side: "call" | "put") => {
    const c = chain.filter((s) => s[side] && (s[side] as Opt).markIv);
    if (!c.length) return null;
    const k = c.reduce((a, b) => (Math.abs(b.strike - target) < Math.abs(a.strike - target) ? b : a));
    return Math.abs(k.strike - target) / target < 0.05 ? (k[side] as Opt).markIv : null;
  };
  const p = near(spot * 0.9, "put"), c = near(spot * 1.1, "call");
  return p !== null && c !== null ? p - c : null;
}

export interface Fut { name: string; expiry: number | null; mark: number; index: number; oiUsd: number; volUsd: number; days: number | null; basisPct: number | null; basisApr: number | null }
export function parseFutures(j: any, now: number): Fut[] {
  const rows = Array.isArray(j?.result) ? j.result : [];
  const out: Fut[] = [];
  for (const r of rows) {
    const name = String(r?.instrument_name ?? "");
    const mark = num(r.mark_price), index = num(r.estimated_delivery_price);
    if (!name || mark === null || index === null || index <= 0) continue;
    const perp = name.endsWith("PERPETUAL");
    const expiry = perp ? null : parseExpiry(name.split("-")[1] ?? "");
    if (!perp && expiry === null) continue;
    const days = expiry === null ? null : (expiry - now) / 86400000;
    const basisPct = (mark / index - 1) * 100;
    out.push({ name, expiry, mark, index, oiUsd: num(r.open_interest) ?? 0, volUsd: num(r.volume_usd) ?? 0, days, basisPct, basisApr: days !== null && days > 0.5 ? basisPct * (365 / days) : null });
  }
  return out.sort((a, b) => (a.expiry ?? 0) - (b.expiry ?? 0));
}

/** Deribit returns rows of [ts, open, high, low, close]. */
export function parseDvol(j: any): { t: number; v: number }[] {
  const d = j?.result?.data;
  return Array.isArray(d) ? d.filter((r: any) => Array.isArray(r) && num(r[0]) !== null && num(r[4]) !== null).map((r: any) => ({ t: r[0], v: r[4] })) : [];
}

export function parseFundingHist(j: any): { t: number; rate8h: number }[] {
  const d = j?.result;
  return Array.isArray(d) ? d.filter((r: any) => num(r?.timestamp) !== null && num(r?.interest_8h) !== null).map((r: any) => ({ t: r.timestamp, rate8h: r.interest_8h })) : [];
}

export const spotOf = (o: Opt[]): number | null => o.find((x) => x.underlying !== null)?.underlying ?? null;

// ---- Greeks and smile ----
const SQRT2PI = Math.sqrt(2 * Math.PI);
const pdf = (x: number) => Math.exp(-0.5 * x * x) / SQRT2PI;
/** Standard normal CDF, Abramowitz and Stegun 7.1.26 (error under 1.5e-7). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = pdf(x);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

export interface Greeks { delta: number; gamma: number; vegaPer1: number; thetaPerDay: number }
/** Black-Scholes greeks with zero interest rate, computed here from Deribit's mark IV (not Deribit's own greeks).
 *  vega is per 1 vol point, theta per calendar day. Returns null for inputs that make the model meaningless. */
export function bsGreeks(spot: number, strike: number, days: number, ivPct: number, type: "C" | "P"): Greeks | null {
  if (!(spot > 0) || !(strike > 0) || !(ivPct > 0) || !(days >= 0.25)) return null;
  const T = days / 365, s = ivPct / 100, sq = Math.sqrt(T);
  const d1 = (Math.log(spot / strike) + 0.5 * s * s * T) / (s * sq);
  return { delta: type === "C" ? normCdf(d1) : normCdf(d1) - 1, gamma: pdf(d1) / (spot * s * sq), vegaPer1: (spot * pdf(d1) * sq) / 100, thetaPerDay: (-spot * pdf(d1) * s) / (2 * sq) / 365 };
}

/** Out-of-the-money IV by strike (puts below spot, calls at or above), the usual way to draw a smile.
 *  Only strikes whose OTM leg has a two-sided quote are kept: an IV backed by an ask and no bid is a model
 *  output rather than a market price, and one such point is enough to flatten the whole chart. */
export function smilePoints(chain: Strike[], spot: number | null, bandPct = 25): { strike: number; iv: number }[] {
  if (spot === null) return [];
  const out: { strike: number; iv: number }[] = [];
  for (const s of chain) {
    if (Math.abs(s.strike / spot - 1) * 100 > bandPct) continue;
    const o = s.strike < spot ? s.put : s.call;
    if (!o || !o.markIv || o.markIv <= 0) continue;
    if (!(o.bid !== null && o.bid > 0) || !(o.ask !== null && o.ask > 0)) continue;
    out.push({ strike: s.strike, iv: o.markIv });
  }
  return out;
}

export interface Skew25 { putIv: number | null; callIv: number | null; putStrike: number | null; callStrike: number | null; rr: number | null; butterfly: number | null }
/** The 25-delta risk reversal, the standard skew number: 25-delta call IV minus 25-delta put IV, in vol points.
 *  Negative means downside puts are bid. Deltas are Black-Scholes at zero rate from Deribit's mark IV, so the
 *  strikes picked are our approximation of 25 delta, not Deribit's own greeks. */
export function skew25(chain: Strike[], spot: number | null, days: number): Skew25 {
  const empty: Skew25 = { putIv: null, callIv: null, putStrike: null, callStrike: null, rr: null, butterfly: null };
  if (spot === null || !(days > 0)) return empty;
  const near = (side: "call" | "put", target: number) => {
    let best: { gap: number; iv: number; strike: number } | null = null;
    for (const s of chain) {
      const o = side === "call" ? s.call : s.put;
      if (!o || !o.markIv) continue;
      const g = bsGreeks(spot, s.strike, days, o.markIv, side === "call" ? "C" : "P");
      if (!g) continue;
      const gap = Math.abs(Math.abs(g.delta) - target);
      if (!best || gap < best.gap) best = { gap, iv: o.markIv, strike: s.strike };
    }
    return best;
  };
  const p = near("put", 0.25), c = near("call", 0.25);
  const atm = atmIv(chain, spot);
  const wing = p && c ? (p.iv + c.iv) / 2 : null;
  return {
    putIv: p ? p.iv : null, callIv: c ? c.iv : null,
    putStrike: p ? p.strike : null, callStrike: c ? c.strike : null,
    rr: p && c ? c.iv - p.iv : null,
    butterfly: wing !== null && atm !== null ? wing - atm : null,
  };
}

export interface DvolStats { last: number | null; percentile: number | null; low: number | null; high: number | null; points: number }
/** Where the latest daily close sits in the past year of closes. Percentile stays null until there are
 *  enough points to mean anything, rather than being quoted off a handful of days. */
export function dvolStats(series: { t: number; v: number }[]): DvolStats {
  const vs = series.map((p) => p.v).filter((v) => Number.isFinite(v) && v > 0);
  const last = vs.length ? vs[vs.length - 1] : null;
  if (vs.length < 30 || last === null) return { last, percentile: null, low: null, high: null, points: vs.length };
  const below = vs.filter((v) => v < last).length;
  return { last, percentile: Math.round((below / vs.length) * 100), low: Math.min(...vs), high: Math.max(...vs), points: vs.length };
}

/** Which side of the chain is in the money at this strike. Deribit reports a mark IV for both sides, but an
 *  in-the-money option's IV is a model output rather than a market quote, so panels dim it instead of showing
 *  it as a peer of the out-of-the-money smile. */
export function itmSide(strike: number, spot: number | null): "call" | "put" | null {
  if (spot === null || !(strike > 0) || !(spot > 0) || strike === spot) return null;
  return strike < spot ? "call" : "put";
}
