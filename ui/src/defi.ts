// DeFi centre data: a build-time DefiLlama snapshot (the full protocol list is ~10 MB, too big for a browser).
export type Protocol = { name: string; slug: string; category: string; chains: string[]; tvl: number; d1: number | null; d7: number | null; url: string };
export type Chain = { name: string; tvl: number };
export type Stable = { name: string; symbol: string; pegType: string; circulating: number; price: number | null };
/** One yield pool, as DefiLlama reports it at build time. apy is theirs, split into base and reward where they say. */
export type YieldPool = { project: string; chain: string; symbol: string; tvlUsd: number; apy: number; apyBase: number | null; apyReward: number | null; stablecoin: boolean; ilRisk: string | null };

export type DefiSnapshot = {
  version: 1; generatedAt: string;
  sources: { id: string; ok: boolean; count: number; error?: string }[];
  protocols: Protocol[]; chains: Chain[]; stables: Stable[];
  yields?: YieldPool[];
};

const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const s = (v: unknown): string => (typeof v === "string" ? v : "");
const httpUrl = (v: unknown): string => (typeof v === "string" && /^https?:\/\//i.test(v) ? v : "");

/** Keep the top N protocols by TVL. Entries without a numeric TVL are dropped, never filled in. */
export function toProtocols(raw: unknown, top = 250): Protocol[] {
  if (!Array.isArray(raw)) return [];
  const out: Protocol[] = [];
  for (const p of raw) {
    const tvl = n(p?.tvl);
    if (tvl === null || tvl <= 0 || !s(p?.name)) continue;
    out.push({ name: s(p.name), slug: s(p.slug), category: s(p.category) || "Unknown", chains: Array.isArray(p.chains) ? p.chains.filter((c: unknown): c is string => typeof c === "string").slice(0, 12) : [], tvl, d1: n(p.change_1d), d7: n(p.change_7d), url: httpUrl(p.url) });
  }
  return out.sort((a, b) => b.tvl - a.tvl).slice(0, top);
}
export function toChains(raw: unknown, top = 60): Chain[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c) => (s(c?.name) && n(c?.tvl) !== null ? [{ name: s(c.name), tvl: c.tvl as number }] : [])).sort((a, b) => b.tvl - a.tvl).slice(0, top);
}
export function toStables(raw: unknown, top = 40): Stable[] {
  const arr = raw && typeof raw === "object" ? (raw as { peggedAssets?: unknown }).peggedAssets : null;
  if (!Array.isArray(arr)) return [];
  return arr.flatMap((a) => {
    const circ = n(a?.circulating?.peggedUSD);
    return circ !== null && circ > 0 && s(a?.name) ? [{ name: s(a.name), symbol: s(a.symbol), pegType: s(a.pegType), circulating: circ, price: n(a.price) }] : [];
  }).sort((a, b) => b.circulating - a.circulating).slice(0, top);
}

export function categoryTotals(p: Protocol[]): { category: string; tvl: number; count: number }[] {
  const m = new Map<string, { tvl: number; count: number }>();
  for (const x of p) { const e = m.get(x.category) ?? { tvl: 0, count: 0 }; e.tvl += x.tvl; e.count++; m.set(x.category, e); }
  return [...m.entries()].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.tvl - a.tvl);
}

/** Top yield pools by TVL. Pools under $1M are dropped as noise, and so is anything above 1000% APY, which in
 *  practice is a short-lived reward game rather than a rate anyone can hold. Both exclusions are stated on the page. */
export function toYields(raw: unknown, top = 40): YieldPool[] {
  const obj = raw as { data?: unknown } | null;
  const rows = Array.isArray(obj?.data) ? obj.data : Array.isArray(raw) ? raw : [];
  const out: YieldPool[] = [];
  for (const r of rows) {
    const tvl = n(r?.tvlUsd), apy = n(r?.apy);
    if (tvl === null || tvl < 1_000_000 || apy === null || apy < 0 || apy > 1000) continue;
    if (!s(r?.project) || !s(r?.symbol)) continue;
    out.push({ project: s(r.project), chain: s(r.chain) || "unknown", symbol: s(r.symbol), tvlUsd: tvl, apy, apyBase: n(r.apyBase), apyReward: n(r.apyReward), stablecoin: r?.stablecoin === true, ilRisk: s(r.ilRisk) || null });
  }
  return out.sort((a, b) => b.tvlUsd - a.tvlUsd).slice(0, top);
}

/** Lending protocols from the snapshot, biggest first. Same list the DEFI tab uses, filtered to that category. */
export function lendingProtocols(p: Protocol[], top = 6): Protocol[] {
  return p.filter((x) => x.category === "Lending").slice(0, top);
}

let cache: Promise<DefiSnapshot> | null = null;
export function loadDefi(): Promise<DefiSnapshot> {
  if (!cache) {
    cache = fetch(`${import.meta.env.BASE_URL}data/defi.json`)
      .then((r) => { if (!r.ok) throw new Error(`DeFi snapshot not found (HTTP ${r.status})`); return r.json() as Promise<DefiSnapshot>; })
      .catch((e) => { cache = null; throw e; });
  }
  return cache;
}
