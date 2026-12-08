// Options and futures-curve analytics from Deribit's public market data.
// Deribit only lists options for a few coins (BTC and ETH were available when this
// was built; SOL returned an empty list). Nothing here is trading or advice.

export type OptCcy = "BTC" | "ETH";
export const OPT_CCYS: OptCcy[] = ["BTC", "ETH"];

const BASE = "https://www.deribit.com/api/v2/public/";
export const optionsUrl = (c: OptCcy) => `${BASE}get_book_summary_by_currency?currency=${c}&kind=option`;
export const futuresUrl = (c: OptCcy) => `${BASE}get_book_summary_by_currency?currency=${c}&kind=future`;
export const dvolUrl = (c: OptCcy, now: number) => `${BASE}get_volatility_index_data?currency=${c}&resolution=3600&start_timestamp=${now - 7 * 86400000}&end_timestamp=${now}`;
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
