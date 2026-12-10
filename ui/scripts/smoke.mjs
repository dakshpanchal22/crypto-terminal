#!/usr/bin/env node
// Deploy smoke check: reads only the deployed URL and nothing else.
//
// Why it exists. GitHub Pages serves the page HTML from a different cache than the bundle, so for a few minutes
// after a push the page can name an older bundle, and a bundle can be live while the page still points at the
// previous one. That is the seam where a claim outlives its evidence: "the new string is on the page" is only
// true if the bundle actually being served contains it. So this check never trusts a name it remembered and
// never reads the local build. It fetches the page with a cache-busting query, reads the bundle name off the
// page it just got, fetches that exact bundle, and looks for the strings there. If a string is missing it
// retries with a fresh query a few times, because a deploy in flight is a normal state, and only then fails.
//
// Usage: node scripts/smoke.mjs [url]
//   SMOKE_TIMEOUT_S  how long to keep retrying (default 240)
//   SMOKE_EXPECT     comma-separated extra strings that must appear in the bundle

const URL_ARG = process.argv[2] || process.env.SMOKE_URL || "https://dakshpanchal22.github.io/crypto-terminal/";
const TIMEOUT_S = Number(process.env.SMOKE_TIMEOUT_S || 240);

// Each of these is a phrase a visitor can see, tied to a change that had to reach the bundle. They are chosen to
// be stable sentences rather than identifiers, so minification cannot remove them and a rename cannot fake them.
const EXPECT = [
  "more to the right",
  "times in ",
  "no second source",
  "no open interest",
  "did not answer from this browser on this network",
  "Sample: ",
  "Showing the run stored at ",
  "Cost multiplier",
  "Search name, ticker or contract address",
  "the asset index is still loading",
  "looking that address up in the contract map",
  ...(process.env.SMOKE_EXPECT ? process.env.SMOKE_EXPECT.split(",").map((s) => s.trim()).filter(Boolean) : []),
];

const bust = (url) => `${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function get(url) {
  const r = await fetch(url, { cache: "no-store", headers: { "cache-control": "no-cache" } });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r.text();
}

// One snapshot, two payloads: the full registry that asset pages read, and the small index the header search reads.
// Two files that can disagree is a new way for the site to contradict itself, so the check is not that each exists
// but that they carry the same snapshot date, which only holds if one generator wrote both.
async function registryCheck() {
  const base = new globalThis.URL("./", URL_ARG).href;
  const [fullText, indexText] = await Promise.all([
    get(bust(new globalThis.URL("data/registry.json", base).href)),
    get(bust(new globalThis.URL("data/registry-index.json", base).href)),
  ]);
  const full = JSON.parse(fullText);
  const index = JSON.parse(indexText);
  if (!full.generatedAt || !index.generatedAt) throw new Error("a registry file carries no snapshot date");
  if (full.generatedAt !== index.generatedAt) {
    throw new Error(`the registry files disagree on the snapshot date: ${full.generatedAt} vs ${index.generatedAt}`);
  }
  if (!Array.isArray(index.assets) || index.assets.length === 0) throw new Error("the registry index carries no assets");
  if (index.assets.length !== (full.assets || []).length) {
    throw new Error(`the index has ${index.assets.length} assets and the full registry ${(full.assets || []).length}`);
  }
  // The address map is sharded. Every shard the list names must exist and hold what the list says it holds, and the
  // shards must add up to the unsharded total: a missing shard would otherwise answer "no match" for the sixth of
  // the address space it covered, which is the one failure this check exists to make loud.
  const [manifestText, wholeText] = await Promise.all([
    get(bust(new globalThis.URL("data/registry-address/index.json", base).href)),
    get(bust(new globalThis.URL("data/registry-address.json", base).href)),
  ]);
  const manifest = JSON.parse(manifestText);
  const whole = JSON.parse(wholeText);
  if (!manifest.total || !whole.a) throw new Error("the address map carries no total");
  if (manifest.total !== whole.a.length) throw new Error(`the shard list totals ${manifest.total} addresses, the whole map holds ${whole.a.length}`);
  // The shards are fetched together: 36 files one after another made this check slow enough to time out, and a
  // check that cannot finish is a check nobody runs.
  const keys = Object.keys(manifest.shards);
  const shardTexts = await Promise.all(keys.map((key) => get(bust(new globalThis.URL(`data/registry-address/${key}.json`, base).href))));
  let sum = 0;
  keys.forEach((key, i) => {
    const sh = JSON.parse(shardTexts[i]);
    const n = manifest.shards[key];
    if (!Array.isArray(sh.a) || sh.a.length !== n) throw new Error(`address shard ${key} holds ${sh.a ? sh.a.length : "nothing"}, the list says ${n}`);
    if (sh.generatedAt !== manifest.generatedAt) throw new Error(`address shard ${key} is from ${sh.generatedAt}, the list from ${manifest.generatedAt}`);
    sum += sh.a.length;
  });
  if (sum !== manifest.total) throw new Error(`the shards add up to ${sum} addresses, the map holds ${manifest.total}`);
  return { generatedAt: full.generatedAt, full: full.assets.length, addresses: manifest.total, shards: Object.keys(manifest.shards).length };
}

async function attempt() {
  const page = await get(bust(URL_ARG));
  const names = [...page.matchAll(/assets\/(index-[A-Za-z0-9_-]+\.js)/g)].map((m) => m[1]);
  if (names.length === 0) throw new Error("the page names no index-*.js bundle");
  const name = names[0];
  const bundle = await get(bust(new globalThis.URL(`assets/${name}`, URL_ARG).href));
  const missing = EXPECT.filter((s) => !bundle.includes(s));
  const registry = await registryCheck();
  return { name, missing, bytes: bundle.length, registry };
}

const started = Date.now();
let last = null;
for (;;) {
  try {
    last = await attempt();
    if (last.missing.length === 0) {
      console.log(`PASS  ${URL_ARG}`);
      console.log(`      bundle served by the page: ${last.name} (${Math.round(last.bytes / 1024)} kB)`);
      console.log(`      ${EXPECT.length} expected strings present, read from the deployed bundle`);
      console.log(`      registry snapshot ${last.registry.generatedAt}: ${last.registry.full} assets in both files`);
      console.log(`      address map: ${last.registry.addresses} addresses across ${last.registry.shards} shards, all present and adding up`);
      process.exit(0);
    }
    console.log(`wait  ${last.name}: ${last.missing.length} string(s) not in it yet: ${last.missing.slice(0, 3).join(" | ")}`);
  } catch (e) {
    console.log(`wait  ${e instanceof Error ? e.message : String(e)}`);
  }
  if ((Date.now() - started) / 1000 > TIMEOUT_S) {
    console.error(`FAIL  ${URL_ARG}`);
    if (last) console.error(`      last bundle: ${last.name}; still missing: ${last.missing.join(" | ")}`);
    console.error(`      gave up after ${TIMEOUT_S}s. A deploy may still be building, or the strings are genuinely absent.`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 10_000));
    }
