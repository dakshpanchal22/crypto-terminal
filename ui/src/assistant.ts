// Builds the only context the AI assistant sees: plain numbers computed from the data already on screen.
import type { Candle } from "./types";
import type { SignalResult } from "./signals";
import { ema, rsi } from "./indicators";

export const fmtN = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(2) : Math.abs(n) >= 1 ? n.toFixed(4) : n.toPrecision(4));

export function buildContext(o: { symbol: string; interval: string; candles: Candle[]; signal: SignalResult | null; lastPrice: number | null; stored?: string | null }): string {
  const c = o.candles, L: string[] = [];
  L.push(`Pair: ${o.symbol} (Binance spot public data). Chart timeframe: ${o.interval}. Candles loaded: ${c.length}.`);
  if (o.lastPrice !== null) L.push(`Live last price: ${fmtN(o.lastPrice)}.`);
  if (c.length > 0) {
    const closes = c.map((k) => k.close), last = c[c.length - 1], win = c.slice(-100);
    L.push(`Last candle (${new Date(last.time * 1000).toISOString()}): open ${fmtN(last.open)}, high ${fmtN(last.high)}, low ${fmtN(last.low)}, close ${fmtN(last.close)}, volume ${fmtN(last.volume)}.`);
    L.push(`High of last ${win.length} candles: ${fmtN(Math.max(...win.map((k) => k.high)))}. Low: ${fmtN(Math.min(...win.map((k) => k.low)))}.`);
    const first = c[0];
    L.push(`Oldest loaded candle: ${new Date(first.time * 1000).toISOString()} close ${fmtN(first.close)}. Change from oldest loaded close to last close: ${(((last.close / first.close) - 1) * 100).toFixed(2)}%.`);
    if (c.length >= 50) { const e20 = ema(closes, 20), e50 = ema(closes, 50); L.push(`EMA20: ${fmtN(e20[e20.length - 1])}. EMA50: ${fmtN(e50[e50.length - 1])}.`); }
    if (c.length >= 15) { const r = rsi(closes, 14); const v = r[r.length - 1]; if (Number.isFinite(v)) L.push(`RSI(14): ${v.toFixed(1)}.`); }
  } else L.push("No candles are loaded.");
  if (o.signal) L.push(`Rule-based signal (not advice): ${o.signal.verdict}, score ${o.signal.score}. Rules: ${o.signal.rules.map((r) => `${r.name} ${r.vote} (${r.reason})`).join("; ")}.`);
  if (o.stored) L.push(o.stored);
  return L.join("\n");
}
