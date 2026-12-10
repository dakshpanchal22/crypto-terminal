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

/** The search index: what the header box matches on, and nothing else. One row per asset:
 *  [id, symbol, name, kind, active (1/0/-1), rank, primary network]. Contract addresses are most of the full
 *  snapshot's bytes and only an asset page renders one, so they stay in the full registry.
 *  Both files are written by one generator from one snapshot and carry the same generatedAt; the deploy smoke check
 *  asserts that, because two files that can disagree is a new way for the site to contradict itself. */
export type WireIndexAsset = [string, string, string, string, number, number, string];
export type WireIndex = { version: 1; generatedAt: string; assets: WireIndexAsset[] };

/** What the header search holds per asset: enough to match and to label a result, and no addresses. */
export type IndexAsset = { id: string; symbol: string; name: string; kind: AssetKind; active: boolean | null; rank: number | null; network: string };

export function indexFromWire(w: WireRegistry): WireIndex {
  return {
    version: 1,
    generatedAt: w.generatedAt,
    assets: (w.assets ?? []).map((a) => [a[0], a[1], a[2], a[4], a[5], a[6], a[3] && a[3].length ? a[3][0][0] : ""] as WireIndexAsset),
  };
}

export function unpackIndex(w: WireIndex): IndexAsset[] {
  const out: IndexAsset[] = [];
  for (const a of w.assets ?? []) {
    if (!Array.isArray(a) || typeof a[0] !== "string") continue;
    out.push({
      id: a[0], symbol: a[1] ?? "", name: a[2] ?? "",
      kind: KINDS.includes(a[3] as AssetKind) ? (a[3] as AssetKind) : "unclassified",
      active: a[4] === 1 ? true : a[4] === 0 ? false : null,
      rank: a[5] > 0 ? a[5] : null,
      network: a[6] || "",
    });
  }
  return out;
}

/** The address map: what a pasted contract address is looked up in, and nothing else. One row per address, sorted,
 *  with the 0x prefix stripped (EVM addresses are stored lowercase, so stripping the prefix is safe) and pointing at
 *  the row of the search index that owns it. It is fetched only when the query looks like an address, so a visitor
 *  who searches names and tickers never pays for it. */
// `net` carries the chain each address belongs to. Without it the header box could only show the asset's first
// chain, so a pasted Solana mint came back as "on Ethereum": the one thing the visitor asked, answered wrongly.
export type WireAddressMap = { version: 1; generatedAt: string; assets: number; a: string[]; o: number[]; net: string[] };

/** The key an address is stored under: no 0x prefix. EVM addresses are case-insensitive and already lowercased by
 *  normalizeAddress, so dropping the prefix cannot make two different addresses collide. */
export const addressKey = (address: string): string => {
  const a = normalizeAddress(address.trim());
  return a.toLowerCase().startsWith("0x") ? a.slice(2) : a;
};

export function addressMapFromWire(w: WireRegistry): WireAddressMap {
  const seen = new Map<string, { row: number; net: string }>();
  (w.assets ?? []).forEach((a, row) => {
    for (const [network, address] of a[3] ?? []) {
      const k = addressKey(address);
      if (k && !seen.has(k)) seen.set(k, { row, net: network });
    }
  });
  const keys = [...seen.keys()].sort();
  return {
    version: 1, generatedAt: w.generatedAt, assets: (w.assets ?? []).length,
    a: keys, o: keys.map((k) => (seen.get(k) as { row: number }).row), net: keys.map((k) => (seen.get(k) as { net: string }).net),
  };
}

/** One address match: which row of the search index owns the address, and which chain that address is on. */
export type AddressHit = { row: number; network: string };

/** The fewest characters an address lookup will answer for. Below this the box says the query is too short to be an
 *  address instead of reporting "no match", because a search that could not run is not a search that found nothing. */
export const MIN_ADDRESS_QUERY = 8;

/** An 0x fragment, or a bare run of hex, that is shorter than an address lookup can answer for. */
export function shortAddressQuery(q: string): boolean {
  const s = q.trim();
  if (/^0x[0-9a-fA-F]+$/.test(s)) return s.length - 2 < MIN_ADDRESS_QUERY;
  return /^[0-9a-fA-F]{6,7}$/.test(s);
}

/** Indices into a sorted key list whose address starts with the query. A binary search for the exact address and then
 *  a walk over the contiguous prefix range, not a scan of 29,000 strings on every keystroke. */
function prefixMatches(keys: string[], query: string, limit: number): number[] {
  const k = addressKey(query);
  if (k.length < MIN_ADDRESS_QUERY) return [];
  let lo = 0, hi = keys.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] < k) lo = mid + 1; else hi = mid; }
  const out: number[] = [];
  if (keys[lo] === k) out.push(lo);
  for (let i = lo; i < keys.length && out.length < limit; i++) {
    if (!keys[i].startsWith(k)) break;
    if (keys[i] !== k) out.push(i);
  }
  return out.slice(0, limit);
}

export function searchAddressMap(map: WireAddressMap, query: string, limit = 8): AddressHit[] {
  return prefixMatches(map.a, query, limit).map((i) => ({ row: map.o[i], network: map.net[i] ?? "" }));
}

/** One shard of the address map: the addresses that begin with one character. A pasted address begins with a
 *  character we can read before we fetch anything, so the box only ever downloads the sixth-of-an-address-space
 *  shard that could contain it. The shard carries no snapshot date of its own beyond the one it was generated with. */
// `nets` is the chains this shard mentions and `n` indexes it once per address, so the chain travels with the
// address without repeating the word "ethereum" 1,500 times in a file that is fetched on every address search.
export type AddressShard = { version: 1; generatedAt: string; a: string[]; o: number[]; nets: string[]; n: number[] };
export type AddressShardFile = AddressShard & { key: string };

/** What the loader reads first: which shards exist and how many addresses each holds, so a shard that is missing is
 *  a 404 on a file that should exist rather than a silent "no match" for the addresses it covered. */
export type AddressManifest = { version: 1; generatedAt: string; total: number; shards: Record<string, number> };

/** The shard an address belongs to: its first character, lowercased. Base58 keys are case-sensitive, so lowercasing
 *  only decides which file holds them; the lookup inside the shard is still exact. */
export const addressShardKey = (address: string): string => addressKey(address).slice(0, 1).toLowerCase();

/** Splits the whole map into its shards. One generator run writes every one of them, so the set cannot half exist. */
export function shardAddressMap(map: WireAddressMap): AddressShardFile[] {
  const by = new Map<string, AddressShardFile>();
  for (let i = 0; i < map.a.length; i++) {
    const k = map.a[i].slice(0, 1).toLowerCase();
    const s = by.get(k) ?? { key: k, version: 1 as const, generatedAt: map.generatedAt, a: [], o: [], nets: [], n: [] };
    const net = map.net[i] ?? "";
    let ni = s.nets.indexOf(net);
    if (ni < 0) { s.nets.push(net); ni = s.nets.length - 1; }
    s.a.push(map.a[i]);
    s.o.push(map.o[i]);
    s.n.push(ni);
    by.set(k, s);
  }
  return [...by.values()].sort((x, y) => x.key.localeCompare(y.key));
}

export function addressManifest(map: WireAddressMap, shards: AddressShardFile[]): AddressManifest {
  const counts: Record<string, number> = {};
  for (const s of shards) counts[s.key] = s.a.length;
  return { version: 1, generatedAt: map.generatedAt, total: map.a.length, shards: counts };
}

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

/** The header search: the same scoring as searchRegistry, over the index. It deliberately cannot match a contract
 *  address, because the index carries none: the box says "name or ticker" and does not claim more than it can do.
 *  Address lookup lives on the asset page, which loads the full snapshot and renders the addresses. */
export function searchIndex(assets: IndexAsset[], query: string, limit = 8): IndexAsset[] {
  const l = query.trim().toLowerCase();
  if (l.length === 0) return [];
  const scored: { a: IndexAsset; score: number }[] = [];
  for (const a of assets) {
    const id = a.id.toLowerCase(), sym = a.symbol.toLowerCase(), name = a.name.toLowerCase();
    let score = 0;
    if (id === l) score = 100;
    else if (sym === l) score = 90;
    else if (name === l) score = 85;
    else if (sym.startsWith(l)) score = 70;
    else if (name.startsWith(l)) score = 60;
    else if (id.includes(l) || name.includes(l)) score = 40;
    else if (l.length >= 3 && sym.includes(l)) score = 30;
    if (score > 0) scored.push({ a, score });
  }
  scored.sort((x, y) =>
    y.score - x.score ||
    (x.a.rank ?? 1e9) - (y.a.rank ?? 1e9) ||
    x.a.name.length - y.a.name.length ||
    x.a.id.localeCompare(y.a.id));
  return scored.slice(0, limit).map((h) => h.a);
}

/** Assets sharing a ticker. Shown so the user can see the symbol is ambiguous. */
export function sameSymbol(reg: Registry, asset: RegAsset): RegAsset[] {
  const s = asset.symbol.toLowerCase();
  return reg.assets.filter((a) => a.id !== asset.id && a.symbol.toLowerCase() === s);
}

export function networkLabel(id: string): string {
  return id.split("-").map((w) => (w.length ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

export function kindLabel(a: Pick<RegAsset, "kind" | "active">): string {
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

let indexCache: Promise<IndexAsset[]> | null = null;
/** Loads the header search index once. Small enough to prefetch on idle; the full snapshot is for asset pages. */
export function loadIndex(): Promise<IndexAsset[]> {
  if (!indexCache) {
    const url = `${import.meta.env.BASE_URL}data/registry-index.json`;
    indexCache = fetch(url)
      .then((r) => { if (!r.ok) throw new Error(`registry index not found (HTTP ${r.status})`); return r.json() as Promise<WireIndex>; })
      .then(unpackIndex)
      .catch((e) => { indexCache = null; throw e; });
  }
  return indexCache;
}

let addrCache: Promise<WireAddressMap> | null = null;
/** Loads the address map once, and only when someone has pasted something that looks like a contract address. */
export function loadAddressMap(): Promise<WireAddressMap> {
  if (!addrCache) {
    const url = `${import.meta.env.BASE_URL}data/registry-address.json`;
    addrCache = fetch(url)
      .then((r) => { if (!r.ok) throw new Error(`address map not found (HTTP ${r.status})`); return r.json() as Promise<WireAddressMap>; })
      .catch((e) => { addrCache = null; throw e; });
  }
  return addrCache;
}

let manifestCache: Promise<AddressManifest> | null = null;
const shardCache = new Map<string, Promise<AddressShardFile>>();

/** The shard list, fetched before any shard, so the box knows whether a shard exists at all. */
export function loadAddressManifest(): Promise<AddressManifest> {
  if (!manifestCache) {
    const url = `${import.meta.env.BASE_URL}data/registry-address/index.json`;
    manifestCache = fetch(url)
      .then((r) => { if (!r.ok) throw new Error(`address shard list not found (HTTP ${r.status})`); return r.json() as Promise<AddressManifest>; })
      .catch((e) => { manifestCache = null; throw e; });
  }
  return manifestCache;
}

/** One shard. A failure here is reported as a failure, never as "no match": a search that could not run is not a
 *  search that found nothing. */
export function loadAddressShard(key: string): Promise<AddressShardFile> {
  const have = shardCache.get(key);
  if (have) return have;
  const url = `${import.meta.env.BASE_URL}data/registry-address/${key}.json`;
  const p = fetch(url)
    .then((r) => { if (!r.ok) throw new Error(`the address shard for "${key}" did not load (HTTP ${r.status})`); return r.json() as Promise<AddressShardFile>; })
    .catch((e) => { shardCache.delete(key); throw e; });
  shardCache.set(key, p);
  return p;
}

/** The same lookup as searchAddressMap, over one shard, with the chain read from the shard's own table. */
export function searchAddressShard(shard: AddressShard, query: string, limit = 8): AddressHit[] {
  return prefixMatches(shard.a, query, limit).map((i) => ({ row: shard.o[i], network: shard.nets[shard.n[i]] ?? "" }));
}
