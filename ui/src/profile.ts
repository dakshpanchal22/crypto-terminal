// Asset profile data: live public API calls with a short cache, normalised into a view model.
// Every section the spec lists is reported as available, partial or unavailable, with its source.

import { HttpError } from "./http";

export type Supply = { circulating: number | null; total: number | null; max: number | null };
export type ProfileView = {
  id: string; name: string; symbol: string; rank: number | null;
  priceUsd: number | null; change24hPct: number | null; marketCapUsd: number | null; fdvUsd: number | null; volume24hUsd: number | null;
  athUsd: number | null; atlUsd: number | null; supply: Supply;
  categories: string[]; genesisDate: string | null; description: string;
  homepage: string | null; explorers: string[]; repos: string[];
  platforms: { network: string; address: string }[];
  lastUpdated: string | null;
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const usd = (o: unknown): number | null => (o && typeof o === "object" ? num((o as Record<string, unknown>).usd) : null);
const strList = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, max) : []);

/** Strip HTML tags from provider text so it can be shown as plain text. */
export function plainText(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
}

export function toProfileView(raw: unknown): ProfileView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, any>; // provider JSON, validated field by field below
  if (typeof r.id !== "string") return null;
  const m = (r.market_data ?? {}) as Record<string, any>;
  const links = (r.links ?? {}) as Record<string, any>;
  const platforms: { network: string; address: string }[] = [];
  if (r.platforms && typeof r.platforms === "object") {
    for (const [network, address] of Object.entries(r.platforms as Record<string, unknown>)) {
      if (network && typeof address === "string" && address) platforms.push({ network, address });
    }
  }
  const home = strList(links.homepage, 3)[0] ?? null;
  return {
    id: r.id, name: String(r.name ?? r.id), symbol: String(r.symbol ?? "").toUpperCase(), rank: num(r.market_cap_rank),
    priceUsd: usd(m.current_price), change24hPct: num(m.price_change_percentage_24h), marketCapUsd: usd(m.market_cap), fdvUsd: usd(m.fully_diluted_valuation),
    volume24hUsd: usd(m.total_volume), athUsd: usd(m.ath), atlUsd: usd(m.atl),
    supply: { circulating: num(m.circulating_supply), total: num(m.total_supply), max: num(m.max_supply) },
    categories: strList(r.categories, 12), genesisDate: typeof r.genesis_date === "string" ? r.genesis_date : null,
    description: plainText(String(r.description?.en ?? "")).slice(0, 1200),
    homepage: home, explorers: strList(links.blockchain_site, 5), repos: strList(links.repos_url?.github, 3),
    platforms, lastUpdated: typeof r.last_updated === "string" ? r.last_updated : null,
  };
}

export type SectionStatus = "available" | "partial" | "unavailable";
export type Section = { n: number; title: string; status: SectionStatus; source: string; note: string };
export type SectionCtx = { profile: ProfileView | null; priceHistoryPoints: number; poolCount: number | null; poolsTried: boolean; newsCount?: number | null; venues?: Venue[] | null; venuesTried?: boolean; venuesErr?: boolean; protocol?: Protocol | null; protocolTried?: boolean; holders?: Holders | null; holdersTried?: boolean };

/** Headlines that mention the asset by full name (whole word) or by an upper-case ticker of 3+ letters. Short or common tickers are not matched alone. */
export function headlinesFor<T extends { title: string }>(items: T[], name: string, symbol: string): T[] {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const nameRe = name.length >= 3 ? new RegExp(`(^|[^A-Za-z0-9])${esc(name)}([^A-Za-z0-9]|$)`, "i") : null;
  const sym = symbol.toUpperCase();
  const symRe = sym.length >= 3 ? new RegExp(`(^|[^A-Za-z0-9])${esc(sym)}([^A-Za-z0-9]|$)`) : null;
  return items.filter((h) => (nameRe && nameRe.test(h.title)) || (symRe && symRe.test(h.title)));
}

/** The 16 sections the spec asks for, each with an honest status. Pure, so it is tested. */
export function profileSections(c: SectionCtx): Section[] {
  const p = c.profile;
  const have = (b: boolean, partial = false): SectionStatus => (b ? "available" : partial ? "partial" : "unavailable");
  const hasMarket = !!p && (p.priceUsd !== null || p.marketCapUsd !== null);
  const S = (n: number, title: string, status: SectionStatus, source: string, note = ""): Section => ({ n, title, status, source: status === "unavailable" ? "none" : source, note });
  return [
    S(1, "Overview", have(!!p), "CoinGecko", p ? "" : "Profile could not be loaded."),
    S(2, "Market data", have(hasMarket), "CoinGecko", hasMarket ? "Aggregated by the provider, not independently verified." : "No market data returned."),
    S(3, "Price history", have(c.priceHistoryPoints > 1), "CoinGecko", c.priceHistoryPoints > 1 ? `${c.priceHistoryPoints} daily points, provider-aggregated.` : "No price history returned."),
    S(4, "Chart", have(c.priceHistoryPoints > 1, false), "CoinGecko", "Line chart of provider price history. Not exchange candles."),
    S(5, "Exchanges", have((c.venues?.length ?? 0) > 0, !!c.venuesTried && !c.venuesErr), "CoinGecko tickers",
      (c.venues?.length ?? 0) > 0
        ? `${c.venues!.length} venues listed, ranked by the volume each venue reports.`
        : c.venuesErr ? "The ticker read did not land on this visit, so this says nothing about whether the asset is listed."
        : c.venuesTried ? "CoinGecko lists no venues for this asset." : "The venue list has not been read yet."),
    S(6, "DEX pools", c.poolCount === null ? "unavailable" : c.poolCount > 0 ? "available" : "partial", "GeckoTerminal", c.poolCount === null ? (c.poolsTried ? "Pool lookup failed or the network is not covered." : "Needs a contract address on a supported network.") : c.poolCount > 0 ? `${c.poolCount} pools found.` : "No pools found for this contract."),
    S(7, "Supply information", have(!!p && (p.supply.circulating !== null || p.supply.total !== null), false), "CoinGecko", ""),
    S(8, "Holder distribution", have(!!c.holders && c.holders.count !== null, !!c.holdersTried), "Blockscout",
      c.holders && c.holders.count !== null
        ? `${c.holders.count.toLocaleString("en-US")} holders on ${c.holders.chain}${c.holders.top10Pct === null ? "" : `, and the ten largest addresses hold ${c.holders.top10Pct.toFixed(1)}% of supply`}. One chain only, from a public explorer with no key.`
        : c.holdersTried ? "No public explorer answer for this contract, so holder distribution is not shown. A keyed explorer would be needed." : "The holder read has not run yet."),
    S(9, "On-chain activity", have(!!c.protocol && c.protocol.tvlUsd !== null, !!c.protocolTried), "DeFiLlama",
      c.protocol && c.protocol.tvlUsd !== null
        ? `${c.protocol.name} total value locked ${shortUsd(c.protocol.tvlUsd)}${c.protocol.tvl7dPct === null ? "" : `, ${c.protocol.tvl7dPct >= 0 ? "+" : ""}${c.protocol.tvl7dPct.toFixed(1)}% over 7 days`}. Protocol-level, not per-chain adapters.`
        : c.protocolTried ? "No DeFiLlama protocol matches this asset, so there is no TVL to show. Per-chain activity would need chain adapters, which are not built." : "The DeFiLlama read has not run yet."),
    S(10, "Token contract", have(!!p && p.platforms.length > 0), "CoinGecko", p && p.platforms.length ? "Addresses only. Permissions, proxy and mint checks are not built." : "No contract address (native coin or unknown)."),
    S(11, "Network information", have(!!p && p.platforms.length > 0, false), "CoinGecko", "Network ids only."),
    S(12, "Historical events", "unavailable", "none", "No free structured feed of listing dates, upgrades and incidents exists that this terminal can trust, so it shows the genesis date and the news desk instead."),
    S(13, "News", c.newsCount == null ? "unavailable" : c.newsCount > 0 ? "available" : "partial", "seven public RSS desks, read by the Krypto Shesha Worker", c.newsCount == null ? "Feeds could not be loaded." : c.newsCount > 0 ? `${c.newsCount} recent headlines mention this asset by name or ticker. Headlines only, no sentiment.` : "No recent headlines mention this asset."),
    S(14, "Protocol relationships", have(!!c.protocol && c.protocol.chains.length > 0, !!c.protocolTried), "DeFiLlama",
      c.protocol && c.protocol.chains.length ? `Chains this protocol is deployed on: ${c.protocol.chains.slice(0, 6).join(", ")}${c.protocol.chains.length > 6 ? ` and ${c.protocol.chains.length - 6} more` : ""}. Parent and sibling protocols are not mapped.` : c.protocolTried ? "No protocol record to read relationships from." : "The DeFiLlama read has not run yet."),
    S(15, "Data quality", "partial", "Krypto Shesha", "Shows fetch time and source. No cross-source reconciliation yet."),
    S(16, "Source attribution", "available", "Krypto Shesha", "Listed below."),
  ];
}

// ---- network access (browser) ----

const TTL = 5 * 60 * 1000;
export async function cachedJson<T>(url: string, ttlMs = TTL): Promise<{ data: T; fetchedAt: number; cached: boolean }> {
  const k = "ks.cache.v1:" + url;
  try {
    const hit = sessionStorage.getItem(k);
    if (hit) {
      const o = JSON.parse(hit) as { t: number; d: T };
      if (Date.now() - o.t < ttlMs) return { data: o.d, fetchedAt: o.t, cached: true };
    }
  } catch { /* ignore cache errors */ }
  const r = await fetch(url);
  if (!r.ok) throw new HttpError(r.status, url);
  const data = (await r.json()) as T;
  const t = Date.now();
  try { sessionStorage.setItem(k, JSON.stringify({ t, d: data })); } catch { /* too big or blocked: skip caching */ }
  return { data, fetchedAt: t, cached: false };
}

export const cgCoinUrl = (id: string) => `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}?localization=false&tickers=false&community_data=false&developer_data=false&sparkline=false`;
export const cgHistoryUrl = (id: string, days = 365) => `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}&interval=daily`;
/** CoinGecko's ticker list for one asset: which venues it trades on, with the price and volume each reports. */
export const cgTickersUrl = (id: string) => `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/tickers?page=1&order=volume_desc&depth=false`;

export type Venue = { market: string; pair: string; priceUsd: number | null; volumeUsd: number | null; trust: string | null };

/** Ranked by the 24h volume each venue reports, biggest first. A venue that reports no volume is kept but sorts last,
 *  because a venue with no volume figure is still a venue the asset is listed on. */
export function parseTickers(raw: unknown, max = 12): Venue[] {
  const list = raw && typeof raw === "object" ? (raw as { tickers?: unknown }).tickers : null;
  if (!Array.isArray(list)) return [];
  const out: Venue[] = [];
  const seen = new Set<string>();
  for (const t of list) {
    const row = (t ?? {}) as Record<string, any>;
    const market = typeof row.market?.name === "string" ? row.market.name : "";
    const base = typeof row.base === "string" ? row.base : "";
    const target = typeof row.target === "string" ? row.target : "";
    if (!market || !base || !target) continue;
    const key = `${market}|${base}|${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      market,
      pair: `${base}/${target}`,
      priceUsd: num(row.converted_last?.usd) ?? num(row.last),
      volumeUsd: num(row.converted_volume?.usd),
      trust: typeof row.trust_score === "string" ? row.trust_score : null,
    });
  }
  return out.sort((a, b) => (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1)).slice(0, max);
}

/** DeFiLlama keys protocols by its own slug, so a slug that happens to equal the CoinGecko id can still be a
 *  different asset: the row is used only when the protocol's own symbol or name matches the asset. */
export const llamaProtocolUrl = (slug: string) => `https://api.llama.fi/protocol/${encodeURIComponent(slug)}`;

export type Protocol = { name: string; symbol: string; tvlUsd: number | null; tvl7dPct: number | null; chains: string[]; mcapUsd: number | null };

export function parseProtocol(raw: unknown, symbol: string, name: string): Protocol | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, any>;
  const pName = typeof r.name === "string" ? r.name : "";
  const pSym = typeof r.symbol === "string" ? r.symbol.toUpperCase() : "";
  const want = symbol.toUpperCase();
  const matches = (pSym !== "" && pSym === want) || (pName !== "" && pName.toLowerCase() === name.toLowerCase());
  if (!matches) return null;
  const tvl = Array.isArray(r.tvl) ? r.tvl : [];
  const last = tvl.length ? num(tvl[tvl.length - 1]?.totalLiquidityUSD) : null;
  const weekAgo = tvl.length > 7 ? num(tvl[tvl.length - 8]?.totalLiquidityUSD) : null;
  // currentChainTvls mixes real chains with per-chain breakdowns ("Ethereum-staking") and bare categories
  // ("staking", "pool2", "borrowed"). The suffixes come off, and a key that is only a category is not a chain.
  const chains = Object.keys((r.currentChainTvls ?? {}) as Record<string, unknown>)
    .map((k) => k.replace(/-(staking|pool2|borrowed|vesting|offers)$/i, ""))
    .filter((k) => !/^(staking|pool2|borrowed|vesting|offers)$/i.test(k))
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 12);
  return {
    name: pName, symbol: pSym, tvlUsd: last,
    tvl7dPct: last !== null && weekAgo !== null && weekAgo !== 0 ? ((last - weekAgo) / weekAgo) * 100 : null,
    chains, mcapUsd: num(r.mcap),
  };
}

/** Compact dollar figure for a sentence: 1.36B, 940.2M, 12.4K. */
export function shortUsd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

/** Blockscout's public instance for Ethereum answers without a key, which is what makes holder counts possible here.
 *  It covers one chain only: a token that lives on another chain gets no holder line rather than a wrong one. */
export const bsTokenUrl = (address: string) => `https://eth.blockscout.com/api/v2/tokens/${encodeURIComponent(address)}`;
export const bsHoldersUrl = (address: string) => `https://eth.blockscout.com/api/v2/tokens/${encodeURIComponent(address)}/holders`;

export type Holders = { count: number | null; top10Pct: number | null; chain: string };

export function parseHolders(token: unknown, holders: unknown): Holders | null {
  if (!token || typeof token !== "object") return null;
  const t = token as Record<string, any>;
  const countRaw = typeof t.holders_count === "string" ? Number(t.holders_count) : null;
  const supplyRaw = typeof t.total_supply === "string" ? Number(t.total_supply) : null;
  const count = countRaw !== null && Number.isFinite(countRaw) ? countRaw : null;
  const supply = supplyRaw !== null && Number.isFinite(supplyRaw) && supplyRaw > 0 ? supplyRaw : null;
  const items = holders && typeof holders === "object" ? (holders as { items?: unknown }).items : null;
  let top = 0;
  let seen = 0;
  if (Array.isArray(items)) {
    for (const it of items.slice(0, 10)) {
      const raw = (it as Record<string, any>)?.value;
      const v = typeof raw === "string" ? Number(raw) : null;
      if (v !== null && Number.isFinite(v)) { top += v; seen += 1; }
    }
  }
  if (count === null && seen === 0) return null;
  return { count, top10Pct: supply !== null && seen > 0 ? (top / supply) * 100 : null, chain: "Ethereum" };
}

export const gtNetworksUrl = "https://api.geckoterminal.com/api/v2/networks";
export const gtPoolsUrl = (net: string, addr: string) => `https://api.geckoterminal.com/api/v2/networks/${encodeURIComponent(net)}/tokens/${encodeURIComponent(addr)}/pools?page=1`;

export type PricePoint = { time: number; value: number };
export function parseHistory(raw: unknown): PricePoint[] {
  const prices = raw && typeof raw === "object" ? (raw as { prices?: unknown }).prices : null;
  if (!Array.isArray(prices)) return [];
  const out: PricePoint[] = [];
  let lastDay = -1;
  for (const row of prices) {
    if (!Array.isArray(row) || typeof row[0] !== "number" || typeof row[1] !== "number" || !Number.isFinite(row[1])) continue;
    const day = Math.floor(row[0] / 86400000);
    if (day === lastDay) out[out.length - 1] = { time: day * 86400, value: row[1] }; // keep one point per day
    else out.push({ time: day * 86400, value: row[1] });
    lastDay = day;
  }
  return out;
}

export type Pool = { address: string; name: string; dex: string; liquidityUsd: number | null; volume24hUsd: number | null; createdAt: string | null };
export function parsePools(raw: unknown): Pool[] {
  const d = raw && typeof raw === "object" ? (raw as { data?: unknown }).data : null;
  if (!Array.isArray(d)) return [];
  const out: Pool[] = [];
  for (const p of d) {
    const a = (p?.attributes ?? {}) as Record<string, any>;
    if (typeof a.address !== "string") continue;
    const f = (v: unknown) => { const n = Number(v); return v !== null && v !== undefined && Number.isFinite(n) ? n : null; };
    out.push({ address: a.address, name: String(a.name ?? ""), dex: String(p?.relationships?.dex?.data?.id ?? ""), liquidityUsd: f(a.reserve_in_usd), volume24hUsd: f(a.volume_usd?.h24), createdAt: typeof a.pool_created_at === "string" ? a.pool_created_at : null });
  }
  return out;
}

/** CoinGecko platform id -> GeckoTerminal network id, built from GeckoTerminal's own network list. */
export function networkMap(raw: unknown): Record<string, string> {
  const d = raw && typeof raw === "object" ? (raw as { data?: unknown }).data : null;
  const out: Record<string, string> = {};
  if (!Array.isArray(d)) return out;
  for (const n of d) {
    const cg = n?.attributes?.coingecko_asset_platform_id;
    if (typeof n?.id === "string" && typeof cg === "string" && cg) out[cg] = n.id;
  }
  return out;
}
