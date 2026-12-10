// News desk: the reads that sit on top of the raw feed, all of them stated in the open. Stories are grouped by
// headline overlap (a measured text comparison, not an editorial judgement), ranked by an impact score whose
// components are printed next to it, and tagged with the coins and organisations their text names. Source tiers
// are our own editorial labels and the panel says so; nothing here is a sentiment score.

import type { NewsItem } from "./news";

// ---- source quality ----
// Hand-set tiers, not a measurement: the panel prints the label and says where it comes from.
const TIERS: Record<string, 1 | 2 | 3> = {
  reuters: 1, bloomberg: 1, "associated press": 1, ap: 1, cnbc: 1, wsj: 1, ft: 1, "financial times": 1,
  coindesk: 2, "the block": 2, cointelegraph: 2, decrypt: 2, blockworks: 2, "bitcoin magazine": 2,
  theblock: 2, dlnews: 2, unchained: 2, protos: 2,
  binance: 3, coinbase: 3, okx: 3, kraken: 3, bybit: 3, bitfinex: 3, gemini: 3, upbit: 3,
  cryptoslate: 3, newsbtc: 3, bitcoinist: 3, ambcrypto: 3, beincrypto: 3, cryptopolitan: 3,
  "news.bitcoin.com": 3, "bitcoin.com": 3, "bitcoin news": 3, thedefiant: 2, "crypto briefing": 3,
};

export interface SourceQuality { label: string; tier: 1 | 2 | 3 | 4 }

/** An exchange's own status page or announcement feed is the venue speaking for itself, which is primary rather
 *  than aggregation: a listing or a halt from the exchange outranks anyone's write-up of it. */
const VENUE_OWN = /\b(status|announcements?)\b/;

/** Quality label for a feed name. Unknown feeds are "unrated", never silently promoted. */
export function sourceQuality(name: string): SourceQuality {
  const k = String(name ?? "").toLowerCase().trim();
  if (VENUE_OWN.test(k)) return { label: "exchange notice", tier: 1 };
  const base = k.replace(/\s+(status|announcements?)$/, "").trim();
  const t = TIERS[k] ?? TIERS[base];
  if (t === 1) return { label: "major wire", tier: 1 };
  if (t === 2) return { label: "crypto desk", tier: 2 };
  if (t === 3) return { label: "exchange or trade press", tier: 3 };
  return { label: "unrated feed", tier: 4 };
}

// ---- entities ----
const ENTITIES: [string, string[]][] = [
  ["SEC", ["sec", "securities and exchange commission"]],
  ["CFTC", ["cftc"]],
  ["Fed", ["federal reserve", "the fed", "fomc"]],
  ["Treasury", ["treasury", "irs"]],
  ["BlackRock", ["blackrock"]],
  ["Fidelity", ["fidelity"]],
  ["Grayscale", ["grayscale"]],
  ["Coinbase", ["coinbase"]],
  ["Binance", ["binance"]],
  ["OKX", ["okx"]],
  ["Kraken", ["kraken"]],
  ["Tether", ["tether", "usdt"]],
  ["Circle", ["circle", "usdc"]],
  ["MicroStrategy", ["microstrategy", "strategy inc"]],
  ["FTX", ["ftx"]],
  ["Mt. Gox", ["mt. gox", "mt gox"]],
  ["ETF", ["etf", "exchange-traded fund"]],
  ["CME", ["cme"]],
  ["Visa", ["visa"]],
  ["Mastercard", ["mastercard"]],
  ["PayPal", ["paypal"]],
  ["Stripe", ["stripe"]],
  ["Nasdaq", ["nasdaq"]],
  ["JPMorgan", ["jpmorgan", "jp morgan"]],
];

const wordRe = (w: string) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i");

/** Organisations and instruments the text names, in order of first mention. */
export function entitiesIn(text: string): string[] {
  const t = String(text ?? "").toLowerCase();
  const hits: { name: string; at: number }[] = [];
  for (const [name, words] of ENTITIES) {
    let at = -1;
    for (const w of words) {
      const m = wordRe(w).exec(t);
      if (m) at = at < 0 ? m.index : Math.min(at, m.index);
    }
    if (at >= 0) hits.push({ name, at });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.name);
}

// ---- clustering ----
const STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "will", "has", "have", "are", "was", "were", "after", "over", "into", "its", "his", "her", "their", "but", "not", "you", "your", "out", "now", "new", "says", "said", "could", "would", "may", "amid", "than", "then", "them", "they", "what", "when", "who", "why", "how", "all", "can", "just", "more", "most", "one", "two", "first", "up", "down", "off", "about", "against", "while", "ahead", "set", "get", "gets", "top", "big"]);

export function tokens(title: string): string[] {
  const words = String(title ?? "").toLowerCase().replace(/[^a-z0-9$ ]+/g, " ").split(/\s+/).filter(Boolean);
  return Array.from(new Set(words.filter((w) => w.length >= 3 && !STOP.has(w))));
}

const WINDOW_MS = 12 * 60 * 60_000;

/** How much of the shorter headline's words appear in the longer one. Containment, so a short wire headline that
 *  repeats a longer desk headline still merges. */
export function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let shared = 0;
  for (const w of a) if (setB.has(w)) shared += 1;
  return shared / Math.min(a.length, b.length);
}

export interface StoryCluster {
  key: string;
  lead: NewsItem;
  items: NewsItem[];
  sources: string[];
  first: number;
  last: number;
  assets: string[];
  entities: string[];
  score: number;
  basis: string[];
}

const IMPACT_WORDS: [string, string[]][] = [
  ["regulatory", ["sec", "cftc", "lawsuit", "sues", "charges", "court", "judge", "settlement", "ban", "regulat*", "approv*", "reject*"]],
  ["fund flows", ["etf", "inflow", "outflow", "inflows", "outflows", "treasury", "reserve", "buyback", "accumulat*"]],
  ["security incident", ["hack", "hacked", "exploit", "breach", "stolen", "drained", "vulnerab*"]],
  ["market structure", ["delist*", "halt*", "listing", "suspend*", "margin", "liquidat*"]],
  ["corporate action", ["bankrupt*", "insolven*", "merger", "acquisition", "acquire", "partnership", "invest*", "raise"]],
  ["protocol change", ["upgrade*", "fork", "mainnet", "migration", "unlock*", "halving"]],
];

/** A trailing * means "starts with", anything else must match a whole word. Whole-word matching matters: a plain
 *  substring test let "seconds" count as a regulatory "sec" hit and inflated the score on unrelated stories. */
export function wordMatch(text: string, w: string): boolean {
  const stem = w.endsWith("*");
  const body = (stem ? w.slice(0, -1) : w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = stem ? new RegExp(`\\b${body}`) : new RegExp(`\\b${body}\\b`);
  return re.test(text);
}

/** The impact score and the components behind it. The number is only useful with the basis next to it. */
export function impactOf(c: { items: NewsItem[]; assets: string[]; entities: string[]; first: number; last: number }, now = Date.now()): { score: number; basis: string[] } {
  const basis: string[] = [];
  let score = 0;

  const outlets = new Set(c.items.map((i) => i.source.toLowerCase())).size;
  if (outlets > 1) {
    const add = Math.min(18, (outlets - 1) * 6);
    score += add;
    basis.push(`${outlets} outlets`);
  }
  const best = c.items.map((i) => sourceQuality(i.source)).sort((a, b) => a.tier - b.tier)[0];
  if (best && best.tier === 1) { score += 12; basis.push(best.label); }
  else if (best && best.tier === 2) { score += 7; basis.push(best.label); }

  const majors = c.assets.filter((a) => a === "BTC" || a === "ETH");
  if (majors.length) { score += 8; basis.push(`mentions ${majors.join(", ")}`); }
  const others = c.assets.filter((a) => a !== "BTC" && a !== "ETH");
  if (others.length) { score += Math.min(6, others.length * 2); basis.push(`${others.length} other coin${others.length === 1 ? "" : "s"}`); }

  const text = c.items.map((i) => `${i.title} ${i.summary}`).join(" ").toLowerCase();
  for (const [name, words] of IMPACT_WORDS) {
    if (words.some((w) => wordMatch(text, w))) { score += 8; basis.push(name); }
  }

  const age = Math.max(0, now - c.last);
  if (age < 60 * 60_000) { score += 10; basis.push("under an hour old"); }
  else if (age < 3 * 60 * 60_000) { score += 6; basis.push("under three hours old"); }
  else if (age < 6 * 60 * 60_000) { score += 3; }

  return { score: Math.min(100, score), basis };
}

/** Group items that report the same thing. Two items join when their headlines share at least two significant
 *  words and one headline's words are at least 60% contained in the other, inside a 12 hour window. */
export function clusterStories(items: NewsItem[], now = Date.now()): StoryCluster[] {
  const live = items.filter((i) => now - i.published <= WINDOW_MS * 2);
  const toks = new Map<string, string[]>();
  for (const i of live) toks.set(i.id, tokens(i.title));

  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) && parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const i of live) parent.set(i.id, i.id);

  for (let a = 0; a < live.length; a++) {
    for (let b = a + 1; b < live.length; b++) {
      const A = live[a], B = live[b];
      if (Math.abs(A.published - B.published) > WINDOW_MS) continue;
      const ta = toks.get(A.id)!, tb = toks.get(B.id)!;
      const shared = ta.filter((w) => tb.includes(w)).length;
      if (shared < 2) continue;
      if (similarity(ta, tb) >= 0.6) union(A.id, B.id);
    }
  }

  const groups = new Map<string, NewsItem[]>();
  for (const i of live) {
    const r = find(i.id);
    const g = groups.get(r) ?? [];
    g.push(i);
    groups.set(r, g);
  }

  const out: StoryCluster[] = [];
  for (const [, group] of groups) {
    const sorted = [...group].sort((x, y) => y.published - x.published || x.id.localeCompare(y.id));
    const lead = sorted[0];
    // The key is the oldest item's id, not the union-find root: a snapshot has to recognise the same story after
    // more outlets join it, and a root changes when the cluster grows.
    const key = sorted[sorted.length - 1].id;
    const assets = Array.from(new Set(sorted.flatMap((i) => i.assets)));
    const entities = Array.from(new Set(sorted.flatMap((i) => entitiesIn(`${i.title} ${i.summary}`))));
    const first = Math.min(...sorted.map((i) => i.published));
    const last = Math.max(...sorted.map((i) => i.published));
    const { score, basis } = impactOf({ items: sorted, assets, entities, first, last }, now);
    out.push({ key, lead, items: sorted, sources: Array.from(new Set(sorted.map((i) => i.source))), first, last, assets, entities, score, basis });
  }
  return out.sort((a, b) => b.score - a.score || b.last - a.last);
}

// ---- what changed ----
export interface NewsSnapshot { at: number; ids: string[]; clusters: { key: string; size: number; lead: string; entities?: string[] }[] }

export function takeSnapshot(clusters: StoryCluster[], now = Date.now()): NewsSnapshot {
  return {
    at: now,
    ids: clusters.flatMap((c) => c.items.map((i) => i.id)),
    clusters: clusters.map((c) => ({ key: c.key, size: c.items.length, lead: c.lead.title, entities: c.entities })),
  };
}

export interface NewsDiff { since: number | null; added: NewsItem[]; developing: { cluster: StoryCluster; was: number }[]; gone: number }

/** What is new since the stored snapshot: stories whose id was not there, and stories that changed materially.
 *  "Developing" is deliberately narrow: the cluster has to gain a real desk reporting it (tier 1 or 2) or a new
 *  named actor, so a story merely syndicated wider by aggregators does not count as an update. */
export function diffSnapshot(prev: NewsSnapshot | null, clusters: StoryCluster[]): NewsDiff {
  if (!prev) return { since: null, added: [], developing: [], gone: 0 };
  const known = new Set(prev.ids);
  const was = new Map(prev.clusters.map((c) => [c.key, c]));
  const added: NewsItem[] = [];
  const developing: { cluster: StoryCluster; was: number }[] = [];
  for (const c of clusters) {
    for (const i of c.items) if (!known.has(i.id)) added.push(i);
    const before = was.get(c.key);
    if (!before) continue;
    const fresh = c.items.filter((i) => !known.has(i.id));
    if (!fresh.length) continue;
    const beforeEntities = new Set(before.entities ?? []);
    const newEntity = c.entities.some((e) => !beforeEntities.has(e));
    const realDesk = fresh.some((i) => sourceQuality(i.source).tier <= 2);
    if (newEntity || realDesk) developing.push({ cluster: c, was: before.size });
  }
  const liveKeys = new Set(clusters.map((c) => c.key));
  const gone = prev.clusters.filter((c) => !liveKeys.has(c.key)).length;
  added.sort((a, b) => b.published - a.published);
  return { since: prev.at, added, developing, gone };
}

export function parseSnapshot(raw: string | null): NewsSnapshot | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (!j || !Array.isArray(j.ids) || !Array.isArray(j.clusters) || !Number.isFinite(Number(j.at))) return null;
    return { at: Number(j.at), ids: j.ids.map(String), clusters: j.clusters.filter((c: any) => c && typeof c.key === "string").map((c: any) => ({ key: String(c.key), size: Number(c.size) || 0, lead: String(c.lead ?? ""), entities: Array.isArray(c.entities) ? c.entities.map(String) : [] })) };
  } catch { return null; }
}

/** Coins worth offering as filter chips: the ones that appear in the most clusters, majors first. */
export function assetFilters(clusters: StoryCluster[], max = 8): string[] {
  const counts = new Map<string, number>();
  for (const c of clusters) for (const a of c.assets) counts.set(a, (counts.get(a) ?? 0) + 1);
  return Array.from(counts.entries())
    .sort((a, b) => (b[1] - a[1]) || (a[0] === "BTC" ? -1 : b[0] === "BTC" ? 1 : 0) || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([a]) => a);
}

export interface Corroboration {
  outlets: number;
  label: string;
  note: string;
  /** True when only one outlet carries the story: it has no independent confirmation in this feed. */
  single: boolean;
}

/** How many outlets carry a story, said plainly. This counts carriers, not confirmations: two feeds can repeat one
 *  press release, so the note says what the number is and what it is not. */
export function corroboration(c: StoryCluster): Corroboration {
  const outlets = c.sources.length;
  if (outlets <= 1) {
    return {
      outlets,
      label: "1 outlet",
      note: "Only one outlet carries this. Nothing in this feed confirms it independently.",
      single: true,
    };
  }
  if (outlets === 2) {
    return {
      outlets,
      label: "2 outlets",
      note: "Two outlets carry this. They may still be repeating one origin, so this is not independent confirmation.",
      single: false,
    };
  }
  return {
    outlets,
    label: `${outlets} outlets`,
    note: `${outlets} outlets carry this. That counts how many feeds ran it, not how many confirmed it: they can share one origin.`,
    single: false,
  };
}

export interface TimelineEntry { source: string; title: string; link: string; published: number; lead: boolean }

/** One story as the order the outlets published it. This is publication order, which is not the order the facts
 *  happened: a smaller desk can publish first and a wire can sit on a fact. The panel says so where it shows this. */
export function publicationOrder(c: StoryCluster): TimelineEntry[] {
  return [...c.items]
    .sort((a, b) => a.published - b.published)
    .map((i) => ({ source: i.source, title: i.title, link: i.link, published: i.published, lead: i.id === c.lead.id }));
}

export interface MarketMove { sym: string; last: number; changePct: number }

/** The two reference coins for the news header. A symbol the exchange did not answer is left out rather than
 *  printed as zero: a missing quote is not a flat market. */
export function marketMoves(quotes: Record<string, { last: number; changePct: number }>): MarketMove[] {
  const want: [string, string][] = [["BTC", "BTCUSDT"], ["ETH", "ETHUSDT"]];
  const out: MarketMove[] = [];
  for (const [sym, pair] of want) {
    const q = quotes[pair];
    if (!q) continue;
    if (!Number.isFinite(q.last) || !Number.isFinite(q.changePct)) continue;
    out.push({ sym, last: q.last, changePct: q.changePct });
  }
  return out;
}

/** Which of the two reference coins the exchange did not answer for. Used to name the gap instead of leaving a
 *  coin out of the line silently: a coin that vanishes from a header reads as if it were unchanged or irrelevant. */
export function missingMoves(quotes: Record<string, { last: number; changePct: number }>): string[] {
  const want: [string, string][] = [["BTC", "BTCUSDT"], ["ETH", "ETHUSDT"]];
  return want
    .filter(([, pair]) => {
      const q = quotes[pair];
      return !q || !Number.isFinite(q.last) || !Number.isFinite(q.changePct);
    })
    .map(([sym]) => sym);
}
