// Exchange directory from CoinGecko's public /exchanges endpoint. Trust score and volume are CoinGecko's figures.
export type Exchange = { id: string; name: string; trust: number | null; rank: number | null; volume24hBtc: number | null; year: number | null; country: string; url: string };
export const exchangesUrl = "https://api.coingecko.com/api/v3/exchanges?per_page=30&page=1";
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export function parseExchanges(raw: unknown): Exchange[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((e) => (typeof e?.id === "string" && typeof e?.name === "string"
    ? [{ id: e.id, name: e.name, trust: n(e.trust_score), rank: n(e.trust_score_rank), volume24hBtc: n(e.trade_volume_24h_btc), year: n(e.year_established), country: typeof e.country === "string" ? e.country : "", url: typeof e.url === "string" && /^https?:\/\//i.test(e.url) ? e.url : "" }]
    : []));
}
