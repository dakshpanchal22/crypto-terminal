// Provider catalogue and health tracking. Only providers that answered a browser request with
// CORS headers when tested are pinged live; the rest are listed with the reason they are not.
// Health is measured by this browser, now. It says nothing about the provider's global status.

export type Provider = { id: string; name: string; category: "aggregator" | "dex" | "defi" | "exchange"; pingUrl: string | null; note: string };

export const PROVIDERS: Provider[] = [
  { id: "coingecko", name: "CoinGecko", category: "aggregator", pingUrl: "https://api.coingecko.com/api/v3/ping", note: "Public API, keyless tier is rate limited. Asset list, profiles, price history." },
  { id: "coinpaprika", name: "CoinPaprika", category: "aggregator", pingUrl: "https://api.coinpaprika.com/v1/global", note: "Public API. Used as a second source for asset type and activity." },
  { id: "geckoterminal", name: "GeckoTerminal", category: "dex", pingUrl: "https://api.geckoterminal.com/api/v2/networks", note: "DEX pools and tokens: asset profiles and the DEX tab." },
  { id: "dexscreener", name: "DexScreener", category: "dex", pingUrl: "https://api.dexscreener.com/token-boosts/latest/v1", note: "DEX pairs. Listed for health only; not used yet." },
  { id: "defillama", name: "DefiLlama", category: "defi", pingUrl: "https://api.llama.fi/tvl/ethereum", note: "TVL, protocols, chains. Feeds the DeFi tab (snapshot taken at deploy)." },
  { id: "deribit", name: "Deribit", category: "exchange", pingUrl: "https://www.deribit.com/api/v2/public/get_time", note: "Options chain, futures curve, volatility index, funding history. Feeds the Options tab (BTC and ETH only).", },
  { id: "blockscout", name: "Blockscout (Ethereum)", category: "exchange", pingUrl: "https://eth.blockscout.com/api/v2/stats", note: "Address and transaction lookup on Ethereum mainnet. Feeds the Wallet tab." },
  { id: "mempool", name: "mempool.space", category: "exchange", pingUrl: "https://mempool.space/api/blocks/tip/height", note: "Bitcoin address and transaction lookup. Feeds the Wallet tab." },
  { id: "okx", name: "OKX", category: "exchange", pingUrl: "https://www.okx.com/api/v5/public/time", note: "Spot and derivatives public data (used by Screener, Spot, Derivatives)." },
  { id: "coinbase", name: "Coinbase Exchange", category: "exchange", pingUrl: "https://api.exchange.coinbase.com/time", note: "Public market data." },
  { id: "binance-spot", name: "Binance spot (data-api.binance.vision)", category: "exchange", pingUrl: "https://data-api.binance.vision/api/v3/ping", note: "Used by the chart, watchlist, order book and trades." },
  { id: "bitget", name: "Bitget", category: "exchange", pingUrl: "https://api.bitget.com/api/v2/public/time", note: "Public market data." },
  { id: "gate", name: "Gate.io", category: "exchange", pingUrl: "https://api.gateio.ws/api/v4/spot/time", note: "Public market data." },
  { id: "kraken", name: "Kraken", category: "exchange", pingUrl: "https://api.kraken.com/0/public/Ticker?pair=XBTUSDT", note: "Spot tickers read directly in this browser: the Spot venues page and the Basis page both use them. Health is checked on the same endpoint those pages call." },
  { id: "kucoin", name: "KuCoin", category: "exchange", pingUrl: "https://api.kucoin.com/api/v1/prices", note: "Not used by any page: probed here so the gap is measured rather than remembered. When it has not answered, the health column below is this browser's result, which cannot distinguish a region block from a cross-origin refusal." },
  { id: "bybit", name: "Bybit", category: "exchange", pingUrl: "https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT", note: "Probed on the same endpoint the Spot venues page calls. It has not answered from this browser, so its health below is the measurement rather than a claim about the venue." },
  { id: "mexc", name: "MEXC", category: "exchange", pingUrl: "https://api.mexc.com/api/v3/ticker/24hr?symbol=BTCUSDT", note: "Probed on the same endpoint the Spot venues page calls. It has not answered from this browser, so its health below is the measurement rather than a claim about the venue." },
];

export type PingResult = { id: string; at: number; ok: boolean; status: number | null; ms: number | null; error?: string };
export type Health = "healthy" | "slow" | "rate-limited" | "down" | "not checked";

export function classifyHealth(last: PingResult | undefined): Health {
  if (!last) return "not checked";
  if (last.status === 429) return "rate-limited";
  if (!last.ok) return "down";
  return (last.ms ?? 0) > 2500 ? "slow" : "healthy";
}

export function appendPing(history: PingResult[], p: PingResult, max = 30): PingResult[] {
  return [...history, p].slice(-max);
}

export type HealthSummary = { checks: number; errors: number; errorRate: number | null; medianMs: number | null; lastOkAt: number | null; lastAt: number | null };
export function summarize(history: PingResult[]): HealthSummary {
  const oks = history.filter((h) => h.ok && h.ms !== null);
  const ms = oks.map((h) => h.ms as number).sort((a, b) => a - b);
  const lastOk = [...history].reverse().find((h) => h.ok);
  return {
    checks: history.length,
    errors: history.filter((h) => !h.ok).length,
    errorRate: history.length ? history.filter((h) => !h.ok).length / history.length : null,
    medianMs: ms.length ? ms[Math.floor((ms.length - 1) / 2)] : null,
    lastOkAt: lastOk ? lastOk.at : null,
    lastAt: history.length ? history[history.length - 1].at : null,
  };
}

/** Age of a timestamp in plain words, so stale data is never shown as live. */
export function ageLabel(thenMs: number | null, nowMs: number): string {
  if (thenMs === null) return "never";
  const s = Math.max(0, Math.round((nowMs - thenMs) / 1000));
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export async function ping(p: Provider, timeoutMs = 8000): Promise<PingResult> {
  const at = Date.now();
  if (!p.pingUrl) return { id: p.id, at, ok: false, status: null, ms: null, error: "not callable from a browser" };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const t0 = performance.now();
    const r = await fetch(p.pingUrl, { signal: ctl.signal, cache: "no-store" });
    const ms = Math.round(performance.now() - t0);
    return { id: p.id, at, ok: r.ok, status: r.status, ms, error: r.ok ? undefined : `HTTP ${r.status}` };
  } catch (e) {
    return { id: p.id, at, ok: false, status: null, ms: null, error: ctl.signal.aborted ? "timeout" : "network or CORS error" };
  } finally {
    clearTimeout(timer);
  }
}

const KEY = "ks.providerHealth.v1";
export function loadHistory(): Record<string, PingResult[]> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, PingResult[]>; } catch { return {}; }
}
export function saveHistory(h: Record<string, PingResult[]>) {
  try { localStorage.setItem(KEY, JSON.stringify(h)); } catch { /* storage full or blocked: health is just not remembered */ }
}
