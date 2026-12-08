// Build-time snapshot logic (pure, tested). The CI job fetches provider lists and calls buildWire().
// Cross-source matching is deliberately conservative: only an exact, unique name+symbol match
// links a CoinGecko asset to a CoinPaprika asset, and the link is marked unverified.

import { normalizeAddress, SourceStatus, WireAsset, WireRegistry } from "./registry";

export type CgCoin = { id?: unknown; symbol?: unknown; name?: unknown; platforms?: unknown };
export type PaprikaCoin = { id?: unknown; symbol?: unknown; name?: unknown; rank?: unknown; is_active?: unknown; type?: unknown };

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const key = (symbol: string, name: string) => `${symbol.toLowerCase()}|${name.toLowerCase()}`;

export function cleanPlatforms(p: unknown): [string, string][] {
  if (!p || typeof p !== "object") return [];
  const out: [string, string][] = [];
  const seen = new Set<string>();
  for (const [net, addr] of Object.entries(p as Record<string, unknown>)) {
    const n = net.trim(), a = typeof addr === "string" ? normalizeAddress(addr) : "";
    if (!n || !a) continue;
    const k = `${n}|${a}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push([n, a]);
  }
  return out;
}

export function buildWire(cg: CgCoin[], paprika: PaprikaCoin[] | null, sources: SourceStatus[], generatedAt: string): WireRegistry {
  // Count how often each name+symbol appears on each side. Only keys that are unique on BOTH sides link.
  const cgCount = new Map<string, number>();
  for (const c of cg) {
    const k = key(str(c.symbol), str(c.name));
    cgCount.set(k, (cgCount.get(k) ?? 0) + 1);
  }
  const pap = new Map<string, PaprikaCoin[]>();
  for (const p of paprika ?? []) {
    const k = key(str(p.symbol), str(p.name));
    pap.set(k, [...(pap.get(k) ?? []), p]);
  }
  const assets: WireAsset[] = [];
  const seenIds = new Set<string>();
  for (const c of cg) {
    const id = str(c.id), symbol = str(c.symbol), name = str(c.name);
    if (!id || seenIds.has(id)) continue; // ids must be unique
    seenIds.add(id);
    const platforms = cleanPlatforms(c.platforms);
    const k = key(symbol, name);
    const matches = pap.get(k) ?? [];
    const link = cgCount.get(k) === 1 && matches.length === 1 ? matches[0] : null;
    let kind = platforms.length > 0 ? "token" : "unclassified";
    let active = -1, rank = 0, xref = "";
    if (link) {
      xref = str(link.id);
      if (link.type === "coin" || link.type === "token") kind = link.type as string;
      if (typeof link.is_active === "boolean") active = link.is_active ? 1 : 0;
      if (typeof link.rank === "number" && link.rank > 0) rank = link.rank;
    }
    assets.push([id, symbol, name, platforms, kind, active, rank, xref]);
  }
  return { version: 1, generatedAt, sources, assets };
}
