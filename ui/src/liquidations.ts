// Liquidations: forced closes of leveraged positions, from OKX and Gate.io
// (public data, no keys). When a long is liquidated the exchange SELLS it,
// so heavy long liquidations mean a flush down; heavy short liquidations
// mean a squeeze up. They show where leverage got hurt.
//
// Binance and Bybit block many regions and are not used here.
// Sizes come in contracts, so we multiply by each contract's coin size to get USD.

export interface Liq {
  venue: "OKX" | "Gate";
  /** The pair this event belongs to, set when several pairs are fetched at once. */
  symbol?: string;
  time: number; // ms
  price: number;
  usd: number; // notional value
  side: "long" | "short"; // which positions were liquidated
}

export interface LiqSummary {
  longUsd: number;
  shortUsd: number;
  count: number;
  biggest: Liq | null;
}

/** What one venue's answer can honestly support, beyond the fills themselves. */
export type VenueSample = {
  venue: "OKX" | "Gate";
  fills: Liq[];
  /** The record limit the request asked for. */
  limit: number;
  /** True when the venue returned as many rows as we asked for: the window was cut by the cap, not quiet. */
  capped: boolean;
  /** Rows where the filled size was smaller than the order: one order can arrive as more than one row. */
  partials: number;
  /** Rows the venue returned that could not be valued (no contract size for that instrument). */
  unvalued: number;
  error?: string;
};

/** One venue's rows, plus the two facts about them a reader needs: how many were partial fills, and how many could
 *  not be priced. A row is a fill, not an order, and an order filled in pieces arrives as several rows. */
export type ParsedVenue = { fills: Liq[]; partials: number; unvalued: number };

export function parseOkxDetail(j: any, ctVal: number, instId?: string): ParsedVenue {
  const out: Liq[] = [];
  let unvalued = 0;
  for (const group of j?.data ?? []) {
    // The contract value belongs to one instrument. A group for a different instrument (a dated future, say) has a
    // different size unit, so its rows are counted as unvalued rather than multiplied by the wrong number.
    const ok = !instId || !group?.instId || group.instId === instId;
    for (const d of group.details ?? []) {
      const price = Number(d.bkPx);
      const sz = Number(d.sz);
      if (!(price > 0) || !(sz > 0)) continue;
      if (!ok || !(ctVal > 0)) { unvalued++; continue; }
      out.push({ venue: "OKX", time: Number(d.ts ?? d.time), price, usd: sz * ctVal * price, side: d.posSide === "short" ? "short" : "long" });
    }
  }
  return { fills: out, partials: 0, unvalued };
}

export function parseGateDetail(j: any, multiplier: number): ParsedVenue {
  if (!Array.isArray(j)) return { fills: [], partials: 0, unvalued: 0 };
  const out: Liq[] = [];
  let partials = 0;
  let unvalued = 0;
  for (const d of j) {
    const size = Number(d.size);
    const price = Number(d.fill_price);
    if (!size || !(price > 0)) continue;
    const orderSize = Number(d.order_size);
    // Gate reports the filled size and the order size separately, so a partly filled order is visible as one: the
    // same order can arrive as several rows, which is the thing a reader would otherwise read as several liquidations.
    if (Number.isFinite(orderSize) && orderSize !== 0 && Math.abs(size) !== Math.abs(orderSize)) partials++;
    if (!(multiplier > 0)) { unvalued++; continue; }
    out.push({ venue: "Gate", time: Number(d.time) * 1000, price, usd: Math.abs(size) * multiplier * price, side: size > 0 ? "long" : "short" });
  }
  return { fills: out, partials, unvalued };
}

export function parseOkx(j: any, ctVal: number): Liq[] {
  return parseOkxDetail(j, ctVal).fills;
}

/** Gate: size > 0 means a long position was liquidated, size < 0 a short. */
export function parseGate(j: any, multiplier: number): Liq[] {
  return parseGateDetail(j, multiplier).fills;
}

export function summarize(liqs: Liq[], sinceMs: number): LiqSummary {
  const recent = liqs.filter((l) => l.time >= sinceMs);
  let longUsd = 0;
  let shortUsd = 0;
  let biggest: Liq | null = null;
  for (const l of recent) {
    if (l.side === "long") longUsd += l.usd;
    else shortUsd += l.usd;
    if (!biggest || l.usd > biggest.usd) biggest = l;
  }
  return { longUsd, shortUsd, count: recent.length, biggest };
}

export function tone(s: LiqSummary): string {
  if (s.count === 0) return "No liquidations in this window.";
  const total = s.longUsd + s.shortUsd;
  const longShare = s.longUsd / total;
  if (longShare > 0.65) return "Mostly longs were wiped out: a flush down.";
  if (longShare < 0.35) return "Mostly shorts were wiped out: a squeeze up.";
  return "Longs and shorts were hit about equally.";
}

/** Which line the venue table earns, as a pure decision so it can be tested without a browser:
 *  - "all-failed": every venue on screen errored, so nothing here is current;
 *  - "empty": the venues answered and there were no fills to report, which is not a failure;
 *  - null: at least one venue answered with data, so the table speaks for itself.
 *  A rejected read is neither: the caller passes failAt and renders the failure line instead. */
export function liqVerdict(samples: { error?: string }[]): "all-failed" | "empty" | null {
  if (samples.length === 0) return "empty";
  return samples.every((s) => s.error) ? "all-failed" : null;
}

export function formatUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(0);
}

import { failureText } from "./format";

async function getJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/** The record limit asked of both venues. What it means differs by venue: on OKX 100 records covers about two and a
 *  half minutes of BTC, on Gate 100 records covers about an hour, and Gate often has fewer than 100 to give. That is
 *  why a count is never compared across venues without the span it covers and the rate it implies. */
export const LIQ_LIMIT = 100;

/** Each venue's answer with its own count, span and cap, so nothing is summed across two different windows. */
export async function fetchLiquidationSamples(symbol: string): Promise<VenueSample[]> {
  const base = symbol.replace("USDT", "");
  const [okx, gate] = await Promise.allSettled([
    (async (): Promise<VenueSample> => {
      const [liq, inst] = await Promise.all([
        getJson(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=${base}-USDT&state=filled&limit=${LIQ_LIMIT}`),
        getJson(`https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${base}-USDT-SWAP`),
      ]);
      const instId = `${base}-USDT-SWAP`;
      const p = parseOkxDetail(liq, Number(inst?.data?.[0]?.ctVal ?? 0), instId);
      const raw = (liq?.data ?? []).reduce((n: number, grp: any) => n + (grp.details?.length ?? 0), 0);
      return { venue: "OKX", fills: p.fills, limit: LIQ_LIMIT, capped: raw >= LIQ_LIMIT, partials: p.partials, unvalued: p.unvalued };
    })(),
    (async (): Promise<VenueSample> => {
      const [liq, c] = await Promise.all([
        getJson(`https://api.gateio.ws/api/v4/futures/usdt/liq_orders?contract=${base}_USDT&limit=${LIQ_LIMIT}`),
        getJson(`https://api.gateio.ws/api/v4/futures/usdt/contracts/${base}_USDT`),
      ]);
      const p = parseGateDetail(liq, Number(c?.quanto_multiplier ?? 0));
      const raw = Array.isArray(liq) ? liq.length : 0;
      return { venue: "Gate", fills: p.fills, limit: LIQ_LIMIT, capped: raw >= LIQ_LIMIT, partials: p.partials, unvalued: p.unvalued };
    })(),
  ]);
  const out: VenueSample[] = [];
  if (okx.status === "fulfilled") out.push(okx.value);
  else out.push({ venue: "OKX", fills: [], limit: LIQ_LIMIT, capped: false, partials: 0, unvalued: 0, error: okx.reason ? failureText(okx.reason) : "no answer" });
  if (gate.status === "fulfilled") out.push(gate.value);
  else out.push({ venue: "Gate", fills: [], limit: LIQ_LIMIT, capped: false, partials: 0, unvalued: 0, error: gate.reason ? failureText(gate.reason) : "no answer" });
  return out;
}

/** Fetch recent liquidations from both venues. A venue that fails is skipped and named in `errors`. */
export async function fetchLiquidations(symbol: string): Promise<{ liqs: Liq[]; errors: string[] }> {
  const samples = await fetchLiquidationSamples(symbol);
  const liqs: Liq[] = [];
  const errors: string[] = [];
  for (const s of samples) {
    if (s.error) errors.push(s.venue);
    liqs.push(...s.fills);
  }
  liqs.sort((a, b) => b.time - a.time);
  return { liqs, errors };
}

/** The window a set of records actually covers, which is the only thing that makes two venues' counts comparable. */
export function sampleSpan(fills: Liq[]): { ms: number; oldest: number | null; newest: number | null } {
  if (!fills.length) return { ms: 0, oldest: null, newest: null };
  let oldest = Infinity, newest = -Infinity;
  for (const f of fills) { if (f.time < oldest) oldest = f.time; if (f.time > newest) newest = f.time; }
  return { ms: newest - oldest, oldest, newest };
}

/** Fills per minute over the span the records cover. Null when the span is too short to divide by: a hundred records
 *  inside two seconds is a rate nobody should print as a market pace. */
export function fillsPerMinute(count: number, spanMs: number): number | null {
  if (!(spanMs >= 5000) || count <= 0) return null;
  return (count / spanMs) * 60000;
}

/** A span in words: "9s", "2m 31s", "56m", "1h 4m". */
export function spanText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r ? `${m}m ${r}s` : `${m}m`;
  const h = Math.floor(m / 60), rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
}

/** What this tab has seen since it opened. The feeds give no totals, so the only longer window that can be built is
 *  the one made by polling, and it is labelled as exactly that rather than passed off as a market window. */
export type VenueBuffer = {
  venue: string;
  fills: Liq[];
  openedAt: number;
  lastPollAt: number;
  /** Polls that did not happen on schedule. The gap is stated, never quietly counted as a quiet market. */
  gaps: number;
  newest: number;
  /** Fills the first poll brought, which are the venue's own capped window and not something this tab watched. */
  seeded: number;
  /** Fills this tab actually saw arrive after that first poll. Kept apart so it can never share a denominator with
   *  the seed: the seed has the venue's window behind it, the added fills have this tab's elapsed time. */
  added: number;
};

const MAX_BUFFERED = 20000;

export function absorb(buf: VenueBuffer | undefined, venue: string, fills: Liq[], nowMs: number, pollMs = 60000): VenueBuffer {
  if (!buf) {
    const newest = fills.length ? Math.max(...fills.map((f) => f.time)) : 0;
    return { venue, fills: fills.slice(0, MAX_BUFFERED), openedAt: nowMs, lastPollAt: nowMs, gaps: 0, newest, seeded: fills.length, added: 0 };
  }
  // Only rows newer than the newest already held are added: each poll repeats the venue's recent window, and adding
  // it whole would count the same fill again every minute. Rows that share a timestamp are kept as separate fills,
  // because the venues do report several fills at the same instant.
  const fresh = fills.filter((f) => f.time > buf.newest);
  const merged = fresh.length ? [...buf.fills, ...fresh] : buf.fills;
  const missed = nowMs - buf.lastPollAt > pollMs * 1.5 ? 1 : 0;
  return {
    venue,
    fills: merged.slice(-MAX_BUFFERED),
    openedAt: buf.openedAt,
    lastPollAt: nowMs,
    gaps: buf.gaps + missed,
    newest: Math.max(buf.newest, ...fresh.map((f) => f.time), 0),
    seeded: buf.seeded,
    added: buf.added + fresh.length,
  };
}

export type BufferRead = {
  minutes: number; fills: number; seeded: number; added: number;
  longUsd: number; shortUsd: number;
  /** Fills per minute this tab actually watched arrive. Never the seed over the tab's age: that would turn the
   *  venue's capped window into a rate for a period it does not cover. */
  perMin: number | null;
  gaps: number;
};

export function readBuffer(buf: VenueBuffer, nowMs: number): BufferRead {
  let longUsd = 0, shortUsd = 0;
  for (const f of buf.fills) { if (f.side === "long") longUsd += f.usd; else shortUsd += f.usd; }
  const minutes = Math.max(0, (nowMs - buf.openedAt) / 60000);
  return {
    minutes, fills: buf.fills.length, seeded: buf.seeded, added: buf.added,
    longUsd, shortUsd, perMin: minutes >= 1 && buf.added > 0 ? buf.added / minutes : null, gaps: buf.gaps,
  };
}

export interface Cascade {
  /** Notional liquidated in the last minute, and the long/short split of it. */
  lastMinUsd: number; longUsd: number; shortUsd: number; count: number;
  /** Pace of the trailing hour, excluding the last minute, per minute. */
  baselinePerMin: number;
  /** Last minute against that pace. Null when there is not enough history to say. */
  ratio: number | null;
  side: "long" | "short" | "even" | null;
  verdict: "forced" | "elevated" | "quiet" | "unknown";
  /** Minutes of data behind the baseline, so a thin sample cannot pass for a quiet market. */
  minutes: number;
  /** Every record the read was built from, across all the pairs it asked for. */
  records: number;
  /** How old the freshest record is. Null when there are none at all. */
  newestAgeMs: number | null;
  /** Whether the freshest record is inside the last minute. When it is not, the last minute has no coverage and a
   *  zero inside it is an absence of data, not a quiet market. Every sentence built from this must check it. */
  windowCovered: boolean;
}

/** Is this move being forced rather than chosen? Compares the last minute of liquidations with the
 *  trailing hour's own pace. Measured from the events the venues returned; it never extrapolates. */
export function cascade(liqs: Liq[], nowMs: number): Cascade {
  const min = 60_000;
  const inLast = liqs.filter((l) => l.time > nowMs - min && l.time <= nowMs);
  const base = liqs.filter((l) => l.time > nowMs - 60 * min && l.time <= nowMs - min);
  const sum = (xs: Liq[]) => xs.reduce((a, l) => a + l.usd, 0);
  const lastMinUsd = sum(inLast);
  const longUsd = sum(inLast.filter((l) => l.side === "long"));
  const shortUsd = lastMinUsd - longUsd;
  const newest = liqs.length ? Math.max(...liqs.map((l) => l.time)) : null;
  const newestAgeMs = newest === null ? null : Math.max(0, nowMs - newest);
  const windowCovered = newestAgeMs !== null && newestAgeMs <= min;
  const oldest = liqs.length ? Math.min(...liqs.map((l) => l.time)) : nowMs;
  const minutes = Math.max(0, Math.min(60, (nowMs - oldest) / min));
  const baselinePerMin = minutes > 0 ? sum(base) / Math.min(59, minutes) : 0;
  const ratio = minutes >= 5 && baselinePerMin > 0 ? lastMinUsd / baselinePerMin : null;
  const total = longUsd + shortUsd;
  const side = total <= 0 ? null : longUsd / total >= 0.6 ? "long" : longUsd / total <= 0.4 ? "short" : "even";
  let verdict: Cascade["verdict"] = "unknown";
  if (ratio !== null) {
    if (ratio >= 4 && lastMinUsd >= 150_000) verdict = "forced";
    else if (ratio >= 2 && lastMinUsd >= 50_000) verdict = "elevated";
    else verdict = "quiet";
  }
  return { lastMinUsd, longUsd, shortUsd, count: inLast.length, baselinePerMin, ratio, side, verdict, minutes, records: liqs.length, newestAgeMs, windowCovered };
}

/** The cascade read in one plain sentence, with the number behind it.
 *
 *  The rule this function exists to keep: when the freshest record is older than the window being described, the
 *  window is EMPTY and the sentence must say so. A zero inside a window the feed does not cover is not a quiet
 *  market, it is the absence of data wearing the costume of one, and "Nothing forced" reads to a stranger as "nothing
 *  is happening right now". A comparison ("about the usual pace") is only ever printed with both of its halves: the
 *  last minute's rate and the trailing hour's rate, from the same records. */
export function cascadeTone(c: Cascade, opts: { unavailable?: string[]; pairs?: string } = {}): string {
  // A venue that did not answer is a missing market, not a quiet one: a zero here
  // would read as "nothing was forced" when nothing was heard.
  if (opts.unavailable && opts.unavailable.length > 0) {
    return `Cannot read the cascade: ${opts.unavailable.join(", ")} did not answer, so a zero here means no data, not a quiet market.`;
  }
  const pairs = opts.pairs ? opts.pairs : "the pairs read";
  if (c.records === 0) return `The venues returned no records at all across ${pairs}, so there is nothing to read.`;
  if (!c.windowCovered) {
    const age = c.newestAgeMs === null ? 0 : c.newestAgeMs;
    const ageText = age >= 60000 ? `${(age / 60000).toFixed(1)} minutes` : `${Math.round(age / 1000)} seconds`;
    return `No records inside the last minute across ${pairs}. The newest of the ${c.records} records is ${ageText} old, so this cannot say whether anything is being forced right now.`;
  }
  const pace = c.ratio === null ? "" : ` against ${formatUsd(c.baselinePerMin)}/min over the trailing ${Math.round(c.minutes)} min`;
  if (c.verdict === "unknown") {
    return `${formatUsd(c.lastMinUsd)} in the last minute across ${pairs}, but not enough history behind it to call it a pace.`;
  }
  if (c.verdict === "quiet") {
    return c.count === 0
      ? `No fills in the last minute across ${pairs}${pace ? pace.replace(" against", ", against") : ""}.`
      : `Nothing forced across ${pairs}: ${formatUsd(c.lastMinUsd)} in the last minute${pace}.`;
  }
  const who = c.side === "long" ? "longs" : c.side === "short" ? "shorts" : "both sides";
  const dir = c.side === "long" ? "a flush down" : c.side === "short" ? "a squeeze up" : "a two-way purge";
  return `${c.verdict === "forced" ? "Forced" : "Heating up"} across ${pairs}: ${formatUsd(c.lastMinUsd)} of ${who} liquidated in the last minute${pace}, ${dir}.`;
}

/** Liquidations for several pairs at once, each event tagged with its pair. A failing venue is named once. */
export async function fetchLiquidationsMany(symbols: string[]): Promise<{ liqs: Liq[]; errors: string[]; perSymbol: Record<string, number> }> {
  const results = await Promise.allSettled(symbols.map((s) => fetchLiquidations(s)));
  const liqs: Liq[] = [];
  const errors = new Set<string>();
  const perSymbol: Record<string, number> = {};
  results.forEach((r, i) => {
    const sym = symbols[i];
    if (r.status === "rejected") { errors.add(sym); perSymbol[sym] = 0; return; }
    r.value.errors.forEach((e) => errors.add(e));
    perSymbol[sym] = r.value.liqs.length;
    for (const l of r.value.liqs) liqs.push({ ...l, symbol: sym });
  });
  liqs.sort((a, b) => b.time - a.time);
  return { liqs, errors: [...errors], perSymbol };
}
