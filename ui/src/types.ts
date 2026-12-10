// Shared data shapes. They match what the Rust engine sends.

export interface Candle {
  time: number; // seconds since 1970
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Binance 24h mini ticker (numbers arrive as strings). */
export interface Ticker {
  s: string; // symbol
  c: string; // last price
  o: string; // price 24h ago
  h: string;
  l: string;
  q: string; // 24h volume in USDT
}

export interface Trade {
  id: number;
  price: number;
  qty: number;
  time: number; // ms
  isSell: boolean; // true when the aggressor was a seller
  /** Which venue printed it. Undefined on older single-venue data, which is all OKX. */
  venue?: string;
}

export interface Depth {
  bids: [string, string][]; // [price, quantity]
  asks: [string, string][];
}

export const ENGINE_HTTP = import.meta.env.VITE_ENGINE_HTTP ?? "http://127.0.0.1:8787";
export const ENGINE_WS = import.meta.env.VITE_ENGINE_WS ?? "ws://127.0.0.1:8787/ws";
