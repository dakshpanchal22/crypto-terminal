// Data-quality table: where each screen gets its data, how fresh it is, and what it cannot do.
// Static on purpose. Live health is measured separately in Provider health.

export type SourceRow = { screen: string; key: string; source: string; mode: "live" | "polled" | "snapshot" | "on demand"; fresh: string; limits: string };

export const SOURCES: SourceRow[] = [
  { screen: "Terminal", key: "F1", source: "Binance spot stream via the local engine, or Binance public data hosted", mode: "live", fresh: "seconds", limits: "Binance spot symbols only. Futures data is not used here." },
  { screen: "Terminal: Derivatives, Liquidations, Screener, Spot", key: "F1", source: "OKX, Bitget, Gate, Coinbase, Kraken, Binance and Bybit public REST (per panel)", mode: "polled", fresh: "10 s to 1 min", limits: "Binance futures and Bybit are blocked in some regions. Kraken has no browser access. Blocked venues show a row saying so." },
  { screen: "Assets and asset profiles", key: "F2", source: "Registry snapshot from CoinGecko and CoinPaprika, plus CoinGecko and GeckoTerminal on demand", mode: "snapshot", fresh: "registry rebuilt at each deploy", limits: "Not every asset. Second-source links are exact name and ticker matches, unverified. CoinGecko keyless tier rate limits." },
  { screen: "Asset news", key: "F2", source: "CoinDesk, Cointelegraph, Decrypt, The Block, Bitcoin Magazine, News.Bitcoin.com and CryptoSlate RSS, read server-side by the Worker", mode: "on demand", fresh: "minutes", limits: "Headline match by name or capitalised ticker, so some stories are missed. No sentiment." },
  { screen: "Exchanges", key: "F3", source: "OKX, Gate, Bitget, Kraken, Coinbase tickers; CoinGecko exchange directory", mode: "polled", fresh: "10 s prices, directory cached", limits: "Directory volume and trust score are CoinGecko's figures. Prices ignore fees and transfer time." },
  { screen: "DEX", key: "F4", source: "GeckoTerminal public API", mode: "polled", fresh: "1 min cache", limits: "Risk flags are rules of thumb, not a safety check." },
  { screen: "DeFi", key: "F5", source: "DefiLlama, fetched at deploy", mode: "snapshot", fresh: "daily, not live", limits: "Top 250 protocols, 60 chains, 40 stablecoins only." },
  { screen: "Options", key: "F6", source: "Deribit public API", mode: "polled", fresh: "1 min cache, 5 min for charts", limits: "One venue. BTC and ETH only. Max pain and skew are heuristics. Greeks computed here (Black-Scholes, zero rate) from Deribit's mark IV." },
  { screen: "Wallet", key: "F7", source: "Blockscout (Ethereum mainnet) and mempool.space (Bitcoin) public APIs", mode: "on demand", fresh: "live per search", limits: "Ethereum mainnet and Bitcoin only. No labels or risk scores. Token lists include unpriced spam tokens, only priced ERC-20s are shown. Searches are sent to those explorers." },
  { screen: "Coverage", key: "F8", source: "Pings from this browser", mode: "on demand", fresh: "when opened or re-checked", limits: "Health is measured from this browser only." },
];
export const MODE_LABEL: Record<SourceRow["mode"], string> = { live: "live stream", polled: "polled", snapshot: "snapshot", "on demand": "on demand" };
