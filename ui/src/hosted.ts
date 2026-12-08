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
export const INTERVAL_OK = new Set(["1m", "5m", "15m", "1h", "4h", "1d"]);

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
  return HOSTED
    ? `${REST}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${lim}`
    : `${ENGINE_HTTP}/api/candles?symbol=${symbol}&interval=${interval}&limit=${lim}`;
}

export async function fetchCandles(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  const r = await fetch(candlesUrl(symbol, interval, limit));
  if (!r.ok) throw new Error(`${HOSTED ? "Binance" : "engine"} answered ${r.status}`);
  const j = await r.json();
  return HOSTED ? parseKlines(j) : (j as Candle[]);
}
