// DeFi depth read live from DefiLlama's free public API: how much value sits in the chains (TVL), how much moves
// through spot DEXes, and how big the USD stablecoin float is. Every number is DefiLlama's own answer; nothing here is
// modelled or extrapolated. This is the live counterpart to ./defi.ts, which reads a build-time snapshot for the DEFI
// tab; these reads come from the browser and refresh on a timer.
// Reachability measured 2026-12-10 from the live site origin: api.llama.fi and stablecoins.llama.fi both answer 200
// with CORS open, no key required.

export interface ChainTvl { name: string; tvl: number; symbol: string | null }

export interface TvlHistory { total: number | null; previous: number | null; changePct: number | null }

export interface DexVenue { name: string; vol24h: number; chains: string[]; category: string | null }

export interface DexVolume {
  total24h: number | null;
  total7d: number | null;
  change1d: number | null;
  venues: DexVenue[];
}

export interface StableCoin { name: string; symbol: string; supply: number; change24hPct: number | null }

export interface StableSupply { total: number | null; previous: number | null; change24hPct: number | null; coins: StableCoin[] }

const num = (v: unknown): number | null => {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

const pctChange = (now: number | null, before: number | null): number | null => {
  if (now === null || before === null || before <= 0) return null;
  return ((now - before) / before) * 100;
};

/** Per-chain TVL from /v2/chains, biggest first, chains that report nothing dropped. */
export function parseChainTvls(j: any): ChainTvl[] {
  const rows = Array.isArray(j) ? j : [];
  const out: ChainTvl[] = [];
  for (const r of rows) {
    const tvl = num(r?.tvl);
    const name = typeof r?.name === "string" ? r.name : null;
    if (tvl === null || tvl <= 0 || !name) continue;
    out.push({ name, tvl, symbol: typeof r?.tokenSymbol === "string" ? r.tokenSymbol : null });
  }
  return out.sort((a, b) => b.tvl - a.tvl);
}

/** DefiLlama's own total TVL series (/charts), daily points; the change is the newest point against the one before. */
export function parseTvlHistory(j: any): TvlHistory {
  const rows = Array.isArray(j) ? j : [];
  const points: number[] = [];
  for (const r of rows) {
    const v = num(r?.totalLiquidityUSD);
    if (v !== null && v > 0) points.push(v);
  }
  if (!points.length) return { total: null, previous: null, changePct: null };
  const total = points[points.length - 1];
  const previous = points.length > 1 ? points[points.length - 2] : null;
  return { total, previous, changePct: pctChange(total, previous) };
}

/** Spot DEX venues only. DefiLlama's DEX overview also carries prediction markets and other categories; those are
 *  left out so the list is what its heading says it is. */
export function parseDexOverview(j: any, limit = 6): DexVolume {
  const venues: DexVenue[] = [];
  const rows = Array.isArray(j?.protocols) ? j.protocols : [];
  for (const r of rows) {
    const cat = typeof r?.category === "string" ? r.category : null;
    if (!cat || !/^dex/i.test(cat)) continue;
    const vol = num(r?.total24h);
    const name = typeof r?.name === "string" ? r.name : typeof r?.displayName === "string" ? r.displayName : null;
    if (vol === null || vol <= 0 || !name) continue;
    venues.push({ name, vol24h: vol, chains: Array.isArray(r?.chains) ? r.chains.filter((c: unknown) => typeof c === "string") : [], category: cat });
  }
  venues.sort((a, b) => b.vol24h - a.vol24h);
  return {
    total24h: num(j?.total24h),
    total7d: num(j?.total7d),
    change1d: num(j?.change_1d),
    venues: venues.slice(0, limit),
  };
}

/** Supply of every stablecoin whose peg is the US dollar, in dollars. Other peg types (EUR, gold) are denominated in
 *  their own unit in this feed, so adding them to a dollar total would be wrong; they are left out and the panel says
 *  the figure is USD-pegged supply. */
export function parseStablecoins(j: any, limit = 5): StableSupply {
  const rows = Array.isArray(j?.peggedAssets) ? j.peggedAssets : [];
  const coins: StableCoin[] = [];
  let total = 0;
  let previous = 0;
  let sawTotal = false;
  let sawPrevious = false;
  for (const r of rows) {
    const peg = typeof r?.pegType === "string" ? r.pegType : "";
    if (peg !== "peggedUSD") continue;
    const supply = num(r?.circulating?.peggedUSD);
    if (supply === null || supply <= 0) continue;
    const prev = num(r?.circulatingPrevDay?.peggedUSD);
    const name = typeof r?.name === "string" ? r.name : null;
    const symbol = typeof r?.symbol === "string" ? r.symbol : "";
    if (!name) continue;
    coins.push({ name, symbol, supply, change24hPct: pctChange(supply, prev) });
    total += supply;
    sawTotal = true;
    if (prev !== null) { previous += prev; sawPrevious = true; }
  }
  coins.sort((a, b) => b.supply - a.supply);
  const prevTotal = sawPrevious ? previous : null;
  return {
    total: sawTotal ? total : null,
    previous: prevTotal,
    change24hPct: pctChange(sawTotal ? total : null, prevTotal),
    coins: coins.slice(0, limit),
  };
}

/** Compact dollar amount for a table cell. */
export function usdCompact(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "-";
  const a = Math.abs(v);
  if (a >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
}

/** Signed percentage for a table cell, with the sign kept so a fall never reads as a rise. */
export function pctText(v: number | null, digits = 1): string {
  if (v === null || !Number.isFinite(v)) return "-";
  const s = v.toFixed(digits);
  return v > 0 ? `+${s}%` : `${s}%`;
}

/** Which way a number moved, for colouring. */
export function moveClass(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "dim";
  return v > 0 ? "up" : v < 0 ? "down" : "dim";
}

/** Per-chain DEX volume. DefiLlama has no small endpoint for this: each chain costs a ~300 KB response even with
 *  both charts excluded, because the payload carries every protocol on that chain. So the page asks before paying
 *  for it, and reads only the biggest chains. Measured 2026-12-10: Ethereum 307 KB, Solana 236 KB, BSC 316 KB,
 *  Arbitrum 258 KB, Base 363 KB, each about 1 s, CORS open, no key. */
export const chainDexUrl = (chain: string) =>
  `https://api.llama.fi/overview/dexs/${encodeURIComponent(chain)}?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=dailyVolume`;

export interface ChainDex { chain: string; vol24h: number | null; change1d: number | null; top: { name: string; vol24h: number } | null }

/** 24h DEX volume for one chain, plus the single biggest venue on it. DefiLlama's own figures, nothing added. */
export function parseChainDex(chain: string, j: any): ChainDex {
  const rows = Array.isArray(j?.protocols) ? j.protocols : [];
  let top: { name: string; vol24h: number } | null = null;
  for (const r of rows) {
    const v = num(r?.total24h);
    const name = typeof r?.name === "string" ? r.name : null;
    if (v === null || v <= 0 || !name) continue;
    if (!top || v > top.vol24h) top = { name, vol24h: v };
  }
  return { chain, vol24h: num(j?.total24h), change1d: num(j?.change_1d), top };
}
