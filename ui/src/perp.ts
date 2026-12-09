// Perpetual market data for the F9 Futures section, on the same public free endpoints the rest of the
// terminal uses. Measured only: every function returns what the venue said, and a venue that refuses this
// network is reported with its reason instead of being filled in with an estimate.
//
// Reachability measured from the live site on 2026-12-09: OKX swap candles, order book and trade tape answer
// 200, and so do Bitget candles, merged depth and fills. Binance futures (451) and Bybit (403) do not, so they
// are not offered here.

import type { Candle, Depth, Trade } from "./types";

export const PERP_COINS = ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE"];

/** Timeframes the perp chart offers, named the way the rest of the terminal names them. */
export const PERP_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"];

const OKX_BAR: Record<string, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1H", "4h": "4H", "1d": "1D" };
const BITGET_GRAN: Record<string, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1H", "4h": "4H", "1d": "1D" };

const inst = (coin: string) => `${coin}-USDT-SWAP`;
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === "") return null;
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
};

async function getJson(url: string, ms = 9000): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

/** OKX candles arrive newest first as [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]. */
export function parseOkxCandles(j: any): Candle[] {
  const rows = Array.isArray(j?.data) ? j.data : [];
  const out: Candle[] = [];
  for (const r of rows) {
    const time = Math.floor(Number(r[0]) / 1000);
    const o = num(r[1]), h = num(r[2]), l = num(r[3]), c = num(r[4]);
    if (!Number.isFinite(time) || o === null || h === null || l === null || c === null) continue;
    out.push({ time, open: o, high: h, low: l, close: c, volume: num(r[5]) ?? 0 });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Bitget candles are [ts, o, h, l, c, baseVol, quoteVol] newest first. */
export function parseBitgetCandles(j: any): Candle[] {
  const rows = Array.isArray(j?.data) ? j.data : [];
  const out: Candle[] = [];
  for (const r of rows) {
    const time = Math.floor(Number(r[0]) / 1000);
    const o = num(r[1]), h = num(r[2]), l = num(r[3]), c = num(r[4]);
    if (!Number.isFinite(time) || o === null || h === null || l === null || c === null) continue;
    out.push({ time, open: o, high: h, low: l, close: c, volume: num(r[5]) ?? 0 });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Candles for a perpetual, newest page first, OKX preferred and Bitget as the fallback venue. */
export async function fetchPerpCandles(coin: string, interval: string, limit = 300): Promise<{ candles: Candle[]; venue: string; errors: string[] }> {
  const errors: string[] = [];
  const bar = OKX_BAR[interval];
  if (bar) {
    try {
      const j = await getJson(`https://www.okx.com/api/v5/market/candles?instId=${inst(coin)}&bar=${bar}&limit=${Math.min(300, Math.max(1, limit))}`);
      const c = parseOkxCandles(j);
      if (c.length) return { candles: c, venue: "OKX", errors };
    } catch (e) { errors.push(`OKX ${String((e as Error).message || e).slice(0, 40)}`); }
  }
  const gran = BITGET_GRAN[interval];
  if (gran) {
    try {
      const j = await getJson(`https://api.bitget.com/api/v2/mix/market/candles?symbol=${coin}USDT&productType=usdt-futures&granularity=${gran}&limit=${Math.min(1000, Math.max(1, limit))}`);
      const c = parseBitgetCandles(j);
      if (c.length) return { candles: c, venue: "Bitget", errors };
    } catch (e) { errors.push(`Bitget ${String((e as Error).message || e).slice(0, 40)}`); }
  }
  return { candles: [], venue: "", errors: errors.length ? errors : ["no venue answered"] };
}

/** One older page of perp candles ending before `beforeSec`, so scrolling back keeps working on perps. */
export async function fetchOlderPerpCandles(coin: string, interval: string, beforeSec: number, limit = 200): Promise<Candle[]> {
  const bar = OKX_BAR[interval];
  if (!bar) return [];
  // OKX `after` returns records older than the given candle open time in ms.
  const j = await getJson(`https://www.okx.com/api/v5/market/history-candles?instId=${inst(coin)}&bar=${bar}&after=${Math.floor(beforeSec * 1000)}&limit=${Math.min(100, Math.max(1, limit))}`);
  return parseOkxCandles(j).filter((c) => c.time < beforeSec);
}

/** OKX's recent-print tape. Measured 2026-12-09: the endpoint returns the newest 500 prints and ignores the
 *  before/after pagination parameters, and history-trades gives only 100 prints per call at roughly 1-3 seconds
 *  of BTC tape each, so a useful multi-hour window would take thousands of calls. This therefore returns the
 *  newest prints and says how much time they cover, rather than implying a deeper window than exists. */
export async function fetchPerpTrades(coin: string): Promise<{ trades: Trade[]; windowMs: number; errors: string[] }> {
  const errors: string[] = [];
  const seen = new Set<number>();
  const out: Trade[] = [];
  try {
    const j = await getJson(`https://www.okx.com/api/v5/market/trades?instId=${inst(coin)}&limit=500`);
    const rows = Array.isArray(j?.data) ? j.data : [];
    for (const r of rows) {
      const price = num(r.px), qty = num(r.sz), time = Number(r.ts);
      if (price === null || qty === null || !Number.isFinite(time)) continue;
      const id = Number(r.tradeId ?? time);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, price, qty, time, isSell: r.side === "sell" });
    }
  } catch (e) { errors.push(String((e as Error).message || e).slice(0, 40)); }
  out.sort((a, b) => a.time - b.time);
  return { trades: out, windowMs: timeSpanMs(out), errors };
}

function timeSpanMs(trades: Trade[]): number {
  if (trades.length < 2) return 0;
  let lo = Infinity, hi = -Infinity;
  for (const t of trades) { if (t.time < lo) lo = t.time; if (t.time > hi) hi = t.time; }
  return hi - lo;
}

/** Perp order book, OKX first and Bitget merged depth as the fallback. */
export async function fetchPerpDepth(coin: string, levels = 400): Promise<{ depth: Depth | null; venue: string; errors: string[] }> {
  const errors: string[] = [];
  try {
    const j = await getJson(`https://www.okx.com/api/v5/market/books?instId=${inst(coin)}&sz=${Math.min(400, Math.max(1, levels))}`);
    const d = j?.data?.[0];
    if (d && Array.isArray(d.bids) && Array.isArray(d.asks)) {
      return { depth: { bids: d.bids.map((r: string[]) => [r[0], r[1]]), asks: d.asks.map((r: string[]) => [r[0], r[1]]) }, venue: "OKX", errors };
    }
    errors.push("OKX book empty");
  } catch (e) { errors.push(`OKX ${String((e as Error).message || e).slice(0, 40)}`); }
  try {
    const j = await getJson(`https://api.bitget.com/api/v2/mix/market/merge-depth?symbol=${coin}USDT&productType=usdt-futures&limit=${Math.min(150, levels)}`);
    const d = j?.data;
    if (d && Array.isArray(d.bids) && Array.isArray(d.asks)) {
      return { depth: { bids: d.bids.map((r: string[]) => [r[0], r[1]]), asks: d.asks.map((r: string[]) => [r[0], r[1]]) }, venue: "Bitget", errors };
    }
    errors.push("Bitget book empty");
  } catch (e) { errors.push(`Bitget ${String((e as Error).message || e).slice(0, 40)}`); }
  return { depth: null, venue: "", errors };
}

export interface PerpTicker {
  coin: string; last: number | null; changePct: number | null;
  /** Turnover in USD, and the unit the venue itself reported, so the label can never imply the wrong thing. */
  volumeUsd: number | null; volumeCoin: number | null; venue: string;
}

/** Last price, 24h change and 24h turnover for the futures watchlist. */
export async function fetchPerpTickers(coins: string[] = PERP_COINS): Promise<PerpTicker[]> {
  return Promise.all(coins.map(async (coin) => {
    try {
      const j = await getJson(`https://www.okx.com/api/v5/market/ticker?instId=${inst(coin)}`, 7000);
      const d = j?.data?.[0];
      if (d) {
        const last = num(d.last), open = num(d.open24h);
        // OKX reports SWAP turnover as a quantity of the base coin (volCcy24h), not dollars.
        const coinVol = num(d.volCcy24h);
        return {
          coin, venue: "OKX", last,
          changePct: last !== null && open ? ((last - open) / open) * 100 : null,
          volumeCoin: coinVol,
          volumeUsd: coinVol !== null && last !== null ? coinVol * last : null,
        };
      }
    } catch { /* falls through to Bitget */ }
    try {
      const j = await getJson(`https://api.bitget.com/api/v2/mix/market/ticker?symbol=${coin}USDT&productType=usdt-futures`, 7000);
      const d = j?.data?.[0];
      const last = num(d?.lastPr), change = num(d?.change24h);
      return { coin, venue: "Bitget", last, changePct: change === null ? null : change * 100, volumeUsd: num(d?.usdtVolume), volumeCoin: null };
    } catch {
      return { coin, venue: "", last: null, changePct: null, volumeUsd: null, volumeCoin: null };
    }
  }));
}
