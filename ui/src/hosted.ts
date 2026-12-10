// Hosted mode: when the site is deployed (VITE_HOSTED=1) there is no local Rust engine,
// so the browser talks to Binance's public market-data endpoints directly:
//   candles: https://data-api.binance.vision (REST, CORS open)
//   live:    wss://data-stream.binance.vision (same message shape the engine forwards)
// Public data only, no keys, no orders. Locally, the UI still uses the engine.

import { Candle, ENGINE_HTTP } from "./types";

export const HOSTED = import.meta.env.VITE_HOSTED === "1";
export const HOSTED_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"];
const REST = "https://data-api.binance.vision";
const STREAM = "wss://data-stream.binance.vision";
export const INTERVAL_OK = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "3d", "1w", "1M"]);
const ENGINE_INTERVALS = new Set(["1m", "5m", "15m", "1h", "4h", "1d"]);

/** Recent public trade prints for one pair, oldest first. Used to seed the chart footprint tape on load so
 *  the bars already on screen have real prints instead of waiting for the page to watch the stream.
 *  Public data only: no keys, no orders.
 *
 *  Binance serves at most 1000 prints per call, so a 15-minute window is paged backwards with endTime.
 *  Measured on 2026-12-09: 38 calls for BTCUSDT and 37 for ETHUSDT covered 15 minutes. The call budget
 *  caps the work; when it runs out the chart shows the older bars as the model and says so. An error at
 *  any point returns what was collected so far, and nothing at all means the chart stays a model. */
export async function recentPrints(
  symbol: string,
  windowMs = 15 * 60_000,
  maxCalls = 40,
): Promise<{ id: number; price: number; qty: number; time: number; isSell: boolean }[]> {
  type Row = { a: number; p: string; q: string; T: number; m: boolean };
  const target = Date.now() - windowMs;
  let end: number | null = null;
  let out: Row[] = [];
  for (let i = 0; i < maxCalls; i++) {
    try {
      const url = `${REST}/api/v3/aggTrades?symbol=${symbol}&limit=1000` + (end === null ? "" : `&endTime=${end}`);
      const r = await fetch(url);
      if (!r.ok) break;
      const rows = (await r.json()) as Row[];
      if (!Array.isArray(rows) || rows.length === 0) break;
      out = rows.concat(out);
      const oldest = rows[0].T;
      if (oldest <= target) break;
      end = oldest - 1;
    } catch {
      break;
    }
  }
  return out.map((x) => ({ id: x.a, price: Number(x.p), qty: Number(x.q), time: x.T, isSell: x.m }));
}

/** Same streams the engine subscribes to: miniTicker + trade + top-20 book per symbol. */
export function streamUrl(symbols: string[] = HOSTED_SYMBOLS, extra: string | null = null): string {
  const parts: string[] = [];
  const all = extra && /^[A-Z0-9]{5,20}$/.test(extra) && !symbols.includes(extra) ? [...symbols, extra] : symbols;
  for (const s of all) {
    const l = s.toLowerCase();
    parts.push(`${l}@miniTicker`, `${l}@trade`, `${l}@depth20@1000ms`);
  }
  return `${STREAM}/stream?streams=${parts.join("/")}`;
}

/** Binance kline rows: [openTime ms, open, high, low, close, volume, ...]. Broken rows are skipped. */
export function parseKlines(rows: unknown): Candle[] {
  if (!Array.isArray(rows)) return [];
  const out: Candle[] = [];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 6) continue;
    const [t, o, h, l, c, v] = [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[5])];
    if (![t, o, h, l, c, v].every(Number.isFinite)) continue;
    out.push({ time: Math.floor(t / 1000), open: o, high: h, low: l, close: c, volume: v });
  }
  return out;
}

export function candlesUrl(symbol: string, interval: string, limit: number): string {
  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error("bad symbol");
  if (!INTERVAL_OK.has(interval)) throw new Error("bad interval");
  const lim = Math.min(1000, Math.max(1, Math.floor(limit)));
  return HOSTED || !ENGINE_INTERVALS.has(interval)
    ? `${REST}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${lim}`
    : `${ENGINE_HTTP}/api/candles?symbol=${symbol}&interval=${interval}&limit=${lim}`;
}

/** How long a candle request may take before it is failed instead of left hanging. A request that never settles
 *  used to leave a caller waiting for ever with its button already back to its idle label, which is the worst
 *  combination: it looks like the press was ignored. Fifteen seconds is generous for one REST page. */
export const CANDLES_TIMEOUT_MS = 15_000;

export async function fetchCandles(symbol: string, interval: string, limit: number, timeoutMs = CANDLES_TIMEOUT_MS): Promise<Candle[]> {
  const url = candlesUrl(symbol, interval, limit);
  const ctrl = new AbortController();
  let timedOut = false;
  const started = Date.now();
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  // Kept on console.debug so a normal visit stays quiet, and so the next time a press does nothing there is a
  // record of whether the request started, how long it took, and whether it timed out.
  console.debug(`[candles] start ${symbol} ${interval}`);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`${HOSTED || !ENGINE_INTERVALS.has(interval) ? "Binance" : "engine"} answered ${r.status}`);
    const j = await r.json();
    const out = HOSTED || !ENGINE_INTERVALS.has(interval) ? parseKlines(j) : (j as Candle[]);
    console.debug(`[candles] ok ${symbol} ${interval} in ${Date.now() - started}ms, ${out.length} rows`);
    return out;
  } catch (e) {
    const ms = Date.now() - started;
    if (timedOut) {
      console.debug(`[candles] TIMEOUT ${symbol} ${interval} after ${ms}ms`);
      throw new Error(`no candles came back within ${Math.round(timeoutMs / 1000)}s`);
    }
    console.debug(`[candles] failed ${symbol} ${interval} after ${ms}ms: ${(e as Error)?.message ?? e}`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** One older page of candles ending just before `beforeSec` (seconds). Always Binance public klines. */
export async function fetchOlderCandles(symbol: string, interval: string, beforeSec: number, limit = 1000): Promise<Candle[]> {
  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error("bad symbol");
  if (!INTERVAL_OK.has(interval)) throw new Error("bad interval");
  const lim = Math.min(1000, Math.max(1, Math.floor(limit)));
  const r = await fetch(`${REST}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${lim}&endTime=${Math.floor(beforeSec * 1000) - 1}`);
  if (!r.ok) throw new Error(`Binance answered ${r.status}`);
  return parseKlines(await r.json());
}

/** Free Cloudflare Worker that stores 5-minute history. Public, no secrets. */
export const HISTORY_API = "https://krypto-shesha-api.dakshp5455.workers.dev";
