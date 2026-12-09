// Runs in CI before the site build: npx vite-node scripts/build-defi.ts
// Writes public/data/defi.json from DefiLlama. A failed source is recorded, never invented.
import { mkdirSync, writeFileSync } from "node:fs";
import { toChains, toProtocols, toStables, toYields, type DefiSnapshot } from "../src/defi";

async function get(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "krypto-shesha-defi-build" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function main() {
  const snap: DefiSnapshot = { version: 1, generatedAt: new Date().toISOString(), sources: [], protocols: [], chains: [], stables: [] };
  const jobs: [string, string, (j: unknown) => void, () => number][] = [
    ["defillama-protocols", "https://api.llama.fi/protocols", (j) => { snap.protocols = toProtocols(j); }, () => snap.protocols.length],
    ["defillama-chains", "https://api.llama.fi/v2/chains", (j) => { snap.chains = toChains(j); }, () => snap.chains.length],
    ["defillama-stablecoins", "https://stablecoins.llama.fi/stablecoins?includePrices=true", (j) => { snap.stables = toStables(j); }, () => snap.stables.length],
    ["defillama-yields", "https://yields.llama.fi/pools", (j) => { snap.yields = toYields(j); }, () => (snap.yields ?? []).length],
  ];
  for (const [id, url, apply, count] of jobs) {
    try { apply(await get(url)); snap.sources.push({ id, ok: count() > 0, count: count() }); }
    catch (e) { snap.sources.push({ id, ok: false, count: 0, error: String(e) }); }
  }
  mkdirSync("public/data", { recursive: true });
  writeFileSync("public/data/defi.json", JSON.stringify(snap));
  console.log("defi snapshot:", JSON.stringify(snap.sources));
}
main().catch((e) => { console.error(e); process.exit(0); });
