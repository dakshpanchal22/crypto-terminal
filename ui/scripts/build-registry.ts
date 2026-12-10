// Runs in CI before the site build (npx vite-node scripts/build-registry.ts).
// Fetches public provider lists, builds a compact snapshot, writes public/data/registry.json.
// Never fabricates data: when a provider fails the failure is recorded in the snapshot.
import { mkdirSync, writeFileSync } from "node:fs";
import { buildWire, CgCoin, PaprikaCoin } from "../src/registryBuild";
import { addressManifest, addressMapFromWire, indexFromWire, shardAddressMap, type SourceStatus } from "../src/registry";

async function get(url: string): Promise<{ data: unknown; ms: number }> {
  const t0 = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "krypto-shesha-registry-build" } });
    if (r.ok) return { data: await r.json(), ms: Date.now() - t0 };
    if (r.status === 429 && attempt < 2) { await new Promise((s) => setTimeout(s, 20000)); continue; }
    throw new Error(`HTTP ${r.status}`);
  }
  throw new Error("unreachable");
}

async function main() {
  const now = new Date().toISOString();
  const sources: SourceStatus[] = [];
  let cg: CgCoin[] = [];
  let paprika: PaprikaCoin[] | null = null;
  try {
    const { data, ms } = await get("https://api.coingecko.com/api/v3/coins/list?include_platform=true");
    cg = Array.isArray(data) ? (data as CgCoin[]) : [];
    sources.push({ id: "coingecko", ok: cg.length > 0, count: cg.length, ms, fetchedAt: now });
  } catch (e) {
    sources.push({ id: "coingecko", ok: false, count: 0, ms: 0, fetchedAt: now, error: String(e) });
  }
  try {
    const { data, ms } = await get("https://api.coinpaprika.com/v1/coins");
    paprika = Array.isArray(data) ? (data as PaprikaCoin[]) : null;
    sources.push({ id: "coinpaprika", ok: !!paprika, count: paprika?.length ?? 0, ms, fetchedAt: now });
  } catch (e) {
    sources.push({ id: "coinpaprika", ok: false, count: 0, ms: 0, fetchedAt: now, error: String(e) });
  }
  const wire = buildWire(cg, paprika, sources, now);
  mkdirSync("public/data", { recursive: true });
  writeFileSync("public/data/registry.json", JSON.stringify(wire));
  // One snapshot, two payloads: the full registry (with every contract address) for the pages that render one, and
  // the search index the header box matches on. Same generatedAt in both, so the deploy smoke check can prove they
  // came from the same build rather than letting two files drift into disagreeing.
  const index = indexFromWire(wire);
  writeFileSync("public/data/registry-index.json", JSON.stringify(index));
  console.log(`registry index: ${index.assets.length} assets, snapshot ${index.generatedAt}`);
  // The address map is a third payload, fetched only when someone pastes a contract address. One row per address,
  // sorted, no 0x prefix, pointing at the search index row that owns it, so it carries no names or records.
  const addr = addressMapFromWire(wire);
  // Kept as the unsharded whole, which the smoke check counts the shards against; the app itself never fetches it.
  writeFileSync("public/data/registry-address.json", JSON.stringify(addr));
  // Every shard is written in this one run, with a list of what exists, so the set cannot half exist. A shard that
  // is missing then fails the smoke check instead of quietly answering "no match" for its sixth of the space.
  const shards = shardAddressMap(addr);
  mkdirSync("public/data/registry-address", { recursive: true });
  for (const sh of shards) writeFileSync(`public/data/registry-address/${sh.key}.json`, JSON.stringify(sh));
  const manifest = addressManifest(addr, shards);
  writeFileSync("public/data/registry-address/index.json", JSON.stringify(manifest));
  console.log(`address map: ${addr.a.length} addresses in ${shards.length} shards, snapshot ${addr.generatedAt}`);
  console.log(`registry: ${wire.assets.length} assets, sources:`, JSON.stringify(sources));
  if (wire.assets.length === 0) console.warn("registry is EMPTY: the app will show 'snapshot has no assets'.");
}
main().catch((e) => { console.error(e); process.exit(0); }); // never fail the deploy; the app reports an empty registry
