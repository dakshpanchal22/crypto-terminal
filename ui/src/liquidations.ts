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

export function parseOkx(j: any, ctVal: number): Liq[] {
  const out: Liq[] = [];
  for (const group of j?.data ?? []) {
    for (const d of group.details ?? []) {
      const price = Number(d.bkPx);
      const sz = Number(d.sz);
      if (!(price > 0) || !(sz > 0)) continue;
      out.push({ venue: "OKX", time: Number(d.ts ?? d.time), price, usd: sz * ctVal * price, side: d.posSide === "short" ? "short" : "long" });
    }
  }
  return out;
}

/** Gate: size > 0 means a long position was liquidated, size < 0 a short. */
export function parseGate(j: any, multiplier: number): Liq[] {
  if (!Array.isArray(j)) return [];
  const out: Liq[] = [];
  for (const d of j) {
    const size = Number(d.size);
    const price = Number(d.fill_price);
    if (!size || !(price > 0)) continue;
    out.push({ venue: "Gate", time: Number(d.time) * 1000, price, usd: Math.abs(size) * multiplier * price, side: size > 0 ? "long" : "short" });
  }
  return out;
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

export function formatUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(0);
}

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

/** Fetch recent liquidations from both venues. A venue that fails is skipped and named in `errors`. */
export async function fetchLiquidations(symbol: string): Promise<{ liqs: Liq[]; errors: string[] }> {
  const base = symbol.replace("USDT", "");
  const errors: string[] = [];
  const liqs: Liq[] = [];
  const [okx, gate] = await Promise.allSettled([
    (async () => {
      const [liq, inst] = await Promise.all([
        getJson(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=${base}-USDT&state=filled&limit=100`),
        getJson(`https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${base}-USDT-SWAP`),
      ]);
      return parseOkx(liq, Number(inst?.data?.[0]?.ctVal ?? 0));
    })(),
    (async () => {
      const [liq, c] = await Promise.all([
        getJson(`https://api.gateio.ws/api/v4/futures/usdt/liq_orders?contract=${base}_USDT&limit=100`),
        getJson(`https://api.gateio.ws/api/v4/futures/usdt/contracts/${base}_USDT`),
      ]);
      return parseGate(liq, Number(c?.quanto_multiplier ?? 0));
    })(),
  ]);
  if (okx.status === "fulfilled") liqs.push(...okx.value);
  else errors.push("OKX");
  if (gate.status === "fulfilled") liqs.push(...gate.value);
  else errors.push("Gate");
  liqs.sort((a, b) => b.time - a.time);
  return { liqs, errors };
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
  return { lastMinUsd, longUsd, shortUsd, count: inLast.length, baselinePerMin, ratio, side, verdict, minutes };
}

/** The cascade read in one plain sentence, with the number behind it. */
export function cascadeTone(c: Cascade, opts: { unavailable?: string[] } = {}): string {
  // A venue that did not answer is a missing market, not a quiet one: a zero here
  // would read as "nothing was forced" when nothing was heard.
  if (opts.unavailable && opts.unavailable.length > 0) {
    return `Cannot read the cascade: ${opts.unavailable.join(", ")} did not answer, so a zero here means no data, not a quiet market.`;
  }
  if (c.verdict === "unknown") return "Not enough liquidation history from the venues yet to judge whether a move is being forced.";
  if (c.verdict === "quiet") return `Nothing forced: ${formatUsd(c.lastMinUsd)} in the last minute, about the usual pace.`;
  const who = c.side === "long" ? "longs" : c.side === "short" ? "shorts" : "both sides";
  const dir = c.side === "long" ? "a flush down" : c.side === "short" ? "a squeeze up" : "a two-way purge";
  const pace = c.ratio === null ? "" : `, ${c.ratio.toFixed(1)}x the trailing hour's pace`;
  return `${c.verdict === "forced" ? "Forced" : "Heating up"}: ${formatUsd(c.lastMinUsd)} of ${who} liquidated in the last minute${pace}, ${dir}.`;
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
