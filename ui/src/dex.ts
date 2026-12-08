// DEX analytics from GeckoTerminal public API: trending and new pools, with heuristic risk flags.
export type DexPool = { address: string; name: string; network: string; dex: string; liquidityUsd: number | null; volume24hUsd: number | null; change24hPct: number | null; priceUsd: number | null; createdAt: number | null };

const f = (v: unknown): number | null => { const x = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return v !== null && v !== "" && Number.isFinite(x) ? x : null; };

export function parseDexPools(raw: unknown): DexPool[] {
  const d = raw && typeof raw === "object" ? (raw as { data?: unknown }).data : null;
  if (!Array.isArray(d)) return [];
  const out: DexPool[] = [];
  for (const p of d) {
    const a = (p?.attributes ?? {}) as Record<string, any>;
    if (typeof a.address !== "string") continue;
    const created = typeof a.pool_created_at === "string" ? Date.parse(a.pool_created_at) : NaN;
    out.push({
      address: a.address, name: String(a.name ?? ""), network: String(p?.relationships?.network?.data?.id ?? ""), dex: String(p?.relationships?.dex?.data?.id ?? ""),
      liquidityUsd: f(a.reserve_in_usd), volume24hUsd: f(a.volume_usd?.h24), change24hPct: f(a.price_change_percentage?.h24), priceUsd: f(a.base_token_price_usd),
      createdAt: Number.isFinite(created) ? created : null,
    });
  }
  return out;
}

/** Simple rule-of-thumb flags. They are NOT a safety check: a pool with no flags can still be a scam. */
export function poolFlags(p: DexPool, now = Date.now()): string[] {
  const out: string[] = [];
  if (p.liquidityUsd === null) out.push("liquidity unknown");
  else if (p.liquidityUsd < 10_000) out.push("thin liquidity (<$10k)");
  if (p.createdAt !== null && now - p.createdAt < 24 * 3600_000) out.push("created <24h ago");
  if (p.liquidityUsd && p.volume24hUsd !== null && p.volume24hUsd / p.liquidityUsd > 20) out.push("volume >20x liquidity");
  if (p.change24hPct !== null && Math.abs(p.change24hPct) > 200) out.push("price moved >200% in 24h");
  return out;
}

export const dexUrl = (kind: "trending" | "new", network: string | null) =>
  `https://api.geckoterminal.com/api/v2/networks/${network ? encodeURIComponent(network) + "/" : ""}${kind === "trending" ? "trending_pools" : "new_pools"}?page=1`;
export const dexNetworksUrl = "https://api.geckoterminal.com/api/v2/networks?page=1";

export function parseNetworks(raw: unknown): { id: string; name: string }[] {
  const d = raw && typeof raw === "object" ? (raw as { data?: unknown }).data : null;
  if (!Array.isArray(d)) return [];
  return d.flatMap((n) => (typeof n?.id === "string" ? [{ id: n.id, name: String(n?.attributes?.name ?? n.id) }] : []));
}
