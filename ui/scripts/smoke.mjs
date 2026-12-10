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
  ...(process.env.SMOKE_EXPECT ? process.env.SMOKE_EXPECT.split(",").map((s) => s.trim()).filter(Boolean) : []),
];

const bust = (url) => `${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function get(url) {
  const r = await fetch(url, { cache: "no-store", headers: { "cache-control": "no-cache" } });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r.text();
}

async function attempt() {
  const page = await get(bust(URL_ARG));
  const names = [...page.matchAll(/assets\/(index-[A-Za-z0-9_-]+\.js)/g)].map((m) => m[1]);
  if (names.length === 0) throw new Error("the page names no index-*.js bundle");
  const name = names[0];
  const bundle = await get(bust(new globalThis.URL(`assets/${name}`, URL_ARG).href));
  const missing = EXPECT.filter((s) => !bundle.includes(s));
  return { name, missing, bytes: bundle.length };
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
