// Liquidations: forced closes of leveraged positions, from OKX and Gate.io
// (public data, no keys). When a long is liquidated the exchange SELLS it,
// so heavy long liquidations mean a flush down; heavy short liquidations
// mean a squeeze up. They show where leverage got hurt.
//
// Binance and Bybit block many regions and are not used here.
// Sizes come in contracts, so we multiply by each contract's coin size to get USD.

export interface Liq {
  venue: "OKX" | "Gate";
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
