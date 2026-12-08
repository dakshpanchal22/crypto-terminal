// Universal asset registry: types, identity rules and search.
// Identity rule: a ticker is NOT an identifier. Every asset keeps its own provider id, and
// a token's identity on a network is (network, contract address). Same-symbol assets are never merged.

export type Platform = { network: string; address: string };
export type AssetKind = "coin" | "token" | "unclassified";
export type RegAsset = {
  id: string; // provider (CoinGecko) id, the registry's canonical key in this build
  symbol: string;
  name: string;
  platforms: Platform[];
  kind: AssetKind;
  active: boolean | null; // null = unknown (no second source said)
  rank: number | null;
  xref: string | null; // cross-reference id from a second provider, matched by exact name+symbol, UNVERIFIED
};
export type SourceStatus = { id: string; ok: boolean; count: number; ms: number; fetchedAt: string; error?: string };
export type Registry = { version: 1; generatedAt: string; sources: SourceStatus[]; assets: RegAsset[] };

/** Compact wire format used by the snapshot file: [id, symbol, name, [[network, address]...], kind, active(1/0/-1), rank, xref]. */
export type WireAsset = [string, string, string, [string, string][], string, number, number, string];
export type WireRegistry = { version: 1; generatedAt: string; sources: SourceStatus[]; assets: WireAsset[] };

const KINDS: AssetKind[] = ["coin", "token", "unclassified"];

export function unpack(w: WireRegistry): Registry {
  const assets: RegAsset[] = [];
  for (const a of w.assets ?? []) {
    if (!Array.isArray(a) || typeof a[0] !== "string") continue;
    const kind = KINDS.includes(a[4] as AssetKind) ? (a[4] as AssetKind) : "unclassified";
    assets.push({
      id: a[0], symbol: a[1], name: a[2],
      platforms: (a[3] ?? []).map(([network, address]) => ({ network, address })),
      kind, active: a[5] === 1 ? true : a[5] === 0 ? false : null,
      rank: a[6] > 0 ? a[6] : null, xref: a[7] || null,
    });
  }
  return { version: 1, generatedAt: w.generatedAt, sources: w.sources ?? [], assets };
}

const EVM = /^0x[0-9a-fA-F]{40}$/;
export const isEvmAddress = (s: string) => EVM.test(s.trim());

/** EVM addresses are case-insensitive (lowercase them); other chains (Solana, TON, ...) are case-sensitive, so keep them as they are. */
export function normalizeAddress(address: string): string {
  const a = address.trim();
  return isEvmAddress(a) ? a.toLowerCase() : a;
}

/** Does the text look like a contract address (full or a long fragment)? */
export function looksLikeAddress(q: string): boolean {
  const s = q.trim();
  if (/^0x[0-9a-fA-F]{8,40}$/.test(s)) return true;
  return s.length >= 26 && /^[A-Za-z0-9_\-]+$/.test(s) && !/^[a-z\-]+$/.test(s);
}

export type SearchHit = { asset: RegAsset; score: number; reason: string; network?: string; address?: string };

function addressMatch(p: Platform, q: string): boolean {
  if (/^0x/i.test(q)) return p.address.toLowerCase() === q.toLowerCase() || (q.length >= 10 && p.address.toLowerCase().startsWith(q.toLowerCase()));
  return p.address === q || (q.length >= 12 && p.address.startsWith(q));
}

export function searchRegistry(reg: Registry, query: string, limit = 20): SearchHit[] {
  const q = query.trim();
  if (q.length === 0) return [];
  const hits: SearchHit[] = [];
  if (looksLikeAddress(q)) {
    for (const a of reg.assets) {
      for (const p of a.platforms) if (addressMatch(p, q)) hits.push({ asset: a, score: 100, reason: "contract address", network: p.network, address: p.address });
    }
    return hits.slice(0, limit);
  }
  const l = q.toLowerCase();
  for (const a of reg.assets) {
    const id = a.id.toLowerCase(), sym = a.symbol.toLowerCase(), name = a.name.toLowerCase();
    let score = 0, reason = "";
    if (id === l) { score = 100; reason = "id"; }
    else if (sym === l) { score = 90; reason = "ticker"; }
    else if (name === l) { score = 85; reason = "name"; }
    else if (sym.startsWith(l)) { score = 70; reason = "ticker prefix"; }
    else if (name.startsWith(l)) { score = 60; reason = "name prefix"; }
    else if (id.includes(l) || name.includes(l)) { score = 40; reason = "name contains"; }
    else if (l.length >= 3 && sym.includes(l)) { score = 30; reason = "ticker contains"; }
    if (score > 0) hits.push({ asset: a, score, reason });
  }
  hits.sort((x, y) =>
    y.score - x.score ||
    (x.asset.rank ?? 1e9) - (y.asset.rank ?? 1e9) ||
    Number(y.asset.active === true) - Number(x.asset.active === true) ||
    x.asset.name.length - y.asset.name.length ||
    x.asset.id.localeCompare(y.asset.id));
  return hits.slice(0, limit);
}

/** Assets sharing a ticker. Shown so the user can see the symbol is ambiguous. */
export function sameSymbol(reg: Registry, asset: RegAsset): RegAsset[] {
  const s = asset.symbol.toLowerCase();
  return reg.assets.filter((a) => a.id !== asset.id && a.symbol.toLowerCase() === s);
}

export function networkLabel(id: string): string {
  return id.split("-").map((w) => (w.length ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

export function kindLabel(a: RegAsset): string {
  const status = a.active === false ? ", inactive" : a.active === true ? ", active" : ", activity unknown";
  const k = a.kind === "coin" ? "coin" : a.kind === "token" ? "token" : "unclassified";
  return k + status;
}

export type RegistryStats = { total: number; withContracts: number; networks: number; coins: number; tokens: number; unclassified: number; active: number; inactive: number; unknownActivity: number; withSecondSource: number };
export function registryStats(reg: Registry): RegistryStats {
  const nets = new Set<string>();
  const s: RegistryStats = { total: reg.assets.length, withContracts: 0, networks: 0, coins: 0, tokens: 0, unclassified: 0, active: 0, inactive: 0, unknownActivity: 0, withSecondSource: 0 };
  for (const a of reg.assets) {
    if (a.platforms.length) s.withContracts++;
    for (const p of a.platforms) nets.add(p.network);
    if (a.kind === "coin") s.coins++; else if (a.kind === "token") s.tokens++; else s.unclassified++;
    if (a.active === true) s.active++; else if (a.active === false) s.inactive++; else s.unknownActivity++;
    if (a.xref) s.withSecondSource++;
  }
  s.networks = nets.size;
  return s;
}

let cache: Promise<Registry> | null = null;
/** Loads the build-time snapshot once. Rejects with a clear message when it is missing. */
export function loadRegistry(): Promise<Registry> {
  if (!cache) {
    const url = `${import.meta.env.BASE_URL}data/registry.json`;
    cache = fetch(url)
      .then((r) => { if (!r.ok) throw new Error(`registry snapshot not found (HTTP ${r.status})`); return r.json() as Promise<WireRegistry>; })
      .then(unpack)
      .catch((e) => { cache = null; throw e; });
  }
  return cache;
}
