// News feed: crypto headlines read server-side by Krypto Shesha's own Worker (/api/news), which fetches
// public RSS from several desks because a browser cannot (no CORS). Every row is the feed's own headline,
// summary, time and link. Nothing here is rewritten, scored or invented; a feed that is down is listed as down.

export interface NewsItem {
  id: string;
  source: string;
  title: string;
  link: string;
  published: number; // ms since epoch
  summary: string;
  author: string;
  image: string | null;
  assets: string[]; // tickers found in the headline and summary, in order of first mention
}

export interface FeedSource { name: string; ok: boolean; count: number; error?: string }
export interface NewsPayload { items: NewsItem[]; sources: FeedSource[]; fetched: number | null; error: string | null; hash: string | null }

/** Words that identify a coin in running text. Deliberately narrow: a false ticker is worse than a missed one. */
const ASSETS: [string, string[]][] = [
  ["BTC", ["bitcoin", "btc"]],
  ["ETH", ["ethereum", "ether", "eth"]],
  ["SOL", ["solana", "sol"]],
  ["XRP", ["xrp", "ripple"]],
  ["BNB", ["bnb", "binance coin"]],
  ["ADA", ["cardano"]],
  ["DOGE", ["dogecoin", "doge"]],
  ["AVAX", ["avalanche", "avax"]],
  ["LINK", ["chainlink"]],
  ["DOT", ["polkadot"]],
  ["LTC", ["litecoin", "ltc"]],
  ["SUI", ["sui"]],
  ["ARB", ["arbitrum"]],
  ["TON", ["toncoin"]],
  ["TRX", ["tron"]],
  ["MATIC", ["polygon"]],
  ["UNI", ["uniswap"]],
  ["ATOM", ["cosmos"]],
];

const wordRe = (w: string) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i");

/** Tickers mentioned in the text, ordered by where they first appear. */
export function assetsIn(text: string): string[] {
  const t = (text ?? "").toLowerCase();
  const hits: { ticker: string; at: number }[] = [];
  for (const [ticker, words] of ASSETS) {
    let at = -1;
    for (const w of words) {
      const m = wordRe(w).exec(t);
      if (m) { const i = m.index; at = at < 0 ? i : Math.min(at, i); }
    }
    if (at >= 0) hits.push({ ticker, at });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.ticker);
}

export function baseOf(symbol: string): string {
  return symbol.toUpperCase().replace(/USDT$|USDC$|USD$/, "");
}

/** True when the item's detected assets include this pair's base coin. */
export function matchSymbol(item: NewsItem, symbol: string): boolean {
  return item.assets.includes(baseOf(symbol));
}

export function ago(time: number, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - time) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const str = (x: unknown) => (typeof x === "string" ? x : "");

/** Feed descriptions often carry promo text and a stray CDATA tail. Keep the sentence, drop the advert. */
const PROMO = /\s*(Read the full story on|Read more|Subscribe|Sign up|Get The Catalyst|Follow us on|(?:The|This) post .* appeared first on)\b/i;
const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Many feeds repeat the headline as the first words of the description, sometimes cut short. Drop that repeat
 *  when the summary opens with the title word for word, and leave a summary that merely shares a word alone. */
function dropTitleEcho(t: string, title: string): string {
  const tw = norm(title).split(" ").filter(Boolean);
  if (tw.length < 4) return t;
  const words = t.split(/\s+/).filter(Boolean);
  const need = Math.max(4, Math.ceil(tw.length * 0.6));
  // Several feeds put the outlet name in front of the repeated headline ("Bitcoin Magazine Fed raises..."), so the
  // match is allowed to start a few words in. The longest run wins, and it has to cover most of the title.
  let best = 0, bestSkip = 0;
  for (let skip = 0; skip <= 3 && skip < words.length; skip++) {
    let i = 0;
    while (skip + i < words.length && i < tw.length && norm(words[skip + i]) === tw[i]) i++;
    if (i > best) { best = i; bestSkip = skip; }
    if (best >= tw.length) break;
  }
  if (best < need) return t;
  return words.slice(bestSkip + best).join(" ").replace(/^[\s,;:·|\-–—]+/, "");
}

export function cleanSummary(s: string, title = ""): string {
  let t = String(s ?? "").replace(/\]\]>/g, " ");
  // Status and announcement feeds escape their own HTML, so a single tag strip can leave markup behind:
  // strip, decode the escapes, then strip again until nothing is left.
  for (let i = 0; i < 3 && /<[a-z!/]/i.test(t); i++) {
    t = t.replace(/<[^>]*>/g, " ")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  }
  t = t.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const m = PROMO.exec(t);
  if (m && m.index > 20) t = t.slice(0, m.index).trim();
  t = t.replace(/[\s,;:·\-]+$/, "");
  return dropTitleEcho(t, title);
}

/** Reads the Worker's /api/news answer. Bad rows are dropped, never repaired. */
export function parseNewsPayload(j: any): NewsPayload {
  const raw = Array.isArray(j?.items) ? j.items : [];
  const items: NewsItem[] = [];
  for (const it of raw) {
    const title = str(it?.title).trim();
    const link = str(it?.link);
    const published = Number(it?.published);
    if (!title || !/^https?:\/\//i.test(link) || !Number.isFinite(published)) continue;
    const summary = cleanSummary(str(it?.summary), title);
    items.push({
      id: link,
      source: str(it?.source) || "unknown",
      title,
      link,
      published,
      summary,
      author: str(it?.author),
      image: /^https?:\/\//i.test(str(it?.image)) ? str(it.image) : null,
      assets: assetsIn(`${title} ${summary}`),
    });
  }
  const sources: FeedSource[] = (Array.isArray(j?.sources) ? j.sources : [])
    .filter((s: any) => s && typeof s.name === "string")
    .map((s: any) => ({ name: s.name, ok: !!s.ok, count: Number(s.count) || 0, error: s.error ? String(s.error) : undefined }));
  return {
    items,
    sources,
    fetched: Number.isFinite(Number(j?.fetched)) ? Number(j.fetched) : null,
    error: typeof j?.error === "string" ? j.error : null,
    hash: typeof j?.hash === "string" ? j.hash : null,
  };
}

export async function fetchNewsFeed(apiBase: string): Promise<NewsPayload> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(`${apiBase}/api/news`, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`news answered ${r.status}`);
    return parseNewsPayload(await r.json());
  } finally {
    clearTimeout(t);
  }
}

// ---- AI brief (Workers AI, model output) ----
// The Worker asks Workers AI to analyse the headlines it just fetched. Everything in this shape is the
// model's output, not a measurement, so the panel labels it as such and shows the reasoning it gave.

export interface BriefItemRef { id: number; source: string; title: string; published: number }
export interface BriefTheme { name: string; evidence: string; ids: number[] }
export interface BriefStory { id: number; whatHappened: string; whyItMatters: string; whatToWatch: string }
export interface MarketRead { bias: "bullish" | "bearish" | "mixed" | "unclear"; confidence: "low" | "medium" | "high"; horizon: "days" | "weeks"; reasoning: string; risks: string }
export interface BriefReport { overview: string; themes: BriefTheme[]; stories: BriefStory[]; marketRead: MarketRead | null; limits: string }
export interface BriefPayload {
  model: string;
  generated: number | null;
  items: BriefItemRef[];
  parsed: boolean;
  report: BriefReport | null;
  raw: string | null;
  error: string | null;
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

/** Reads the Worker's /api/brief answer. Unknown or malformed fields are dropped, never guessed. */
export function parseBriefPayload(j: any): BriefPayload {
  const refs: BriefItemRef[] = (Array.isArray(j?.items) ? j.items : [])
    .filter((i: any) => i && Number.isFinite(Number(i.id)) && typeof i.title === "string")
    .map((i: any) => ({ id: Number(i.id), source: str(i.source), title: String(i.title), published: Number(i.published) || 0 }));
  const r = j?.report;
  let report: BriefReport | null = null;
  if (r && typeof r === "object") {
    const themes: BriefTheme[] = (Array.isArray(r.themes) ? r.themes : [])
      .filter((t: any) => t && typeof t.name === "string")
      .map((t: any) => ({ name: String(t.name), evidence: str(t.evidence), ids: (Array.isArray(t.ids) ? t.ids : []).map(Number).filter(Number.isFinite) }));
    const stories: BriefStory[] = (Array.isArray(r.stories) ? r.stories : [])
      .filter((s: any) => s && Number.isFinite(Number(s.id)))
      .map((s: any) => ({ id: Number(s.id), whatHappened: str(s.what_happened), whyItMatters: str(s.why_it_matters), whatToWatch: str(s.what_to_watch) }));
    const m = r.market_read;
    const marketRead: MarketRead | null = m && typeof m === "object"
      ? {
          bias: oneOf(m.bias, ["bullish", "bearish", "mixed", "unclear"] as const, "unclear"),
          confidence: oneOf(m.confidence, ["low", "medium", "high"] as const, "low"),
          horizon: oneOf(m.horizon, ["days", "weeks"] as const, "days"),
          reasoning: str(m.reasoning),
          risks: str(m.risks),
        }
      : null;
    report = { overview: str(r.overview), themes, stories, marketRead, limits: str(r.limits) };
  }
  return {
    model: str(j?.model),
    generated: Number.isFinite(Number(j?.generated)) ? Number(j.generated) : null,
    items: refs,
    parsed: !!j?.parsed && !!report,
    report,
    raw: typeof j?.raw === "string" ? j.raw : null,
    error: typeof j?.error === "string" ? j.error : null,
  };
}

export async function fetchBrief(apiBase: string): Promise<BriefPayload> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 60000); // the model needs a few seconds
  try {
    const r = await fetch(`${apiBase}/api/brief`, { signal: ctrl.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok) return { ...parseBriefPayload(j), error: str(j?.error) || `brief answered ${r.status}` };
    return parseBriefPayload(j);
  } finally {
    clearTimeout(t);
  }
}

// ---- Per-story deep read ----
// The Worker fetches the article the feed linked to and hands its own paragraphs to the model. The reply is
// split here into what the article states and what the model infers, so the panel can label each one, and a
// story whose article could not be fetched comes back with article.ok false instead of a guess.
export type StoryEffect = "positive" | "negative" | "unclear";
export interface StoryAsset { symbol: string; effect: StoryEffect; why: string }
export interface StoryAnalysis {
  whatHappened: string;
  articleFacts: string[];
  whyItMatters: string;
  assets: StoryAsset[];
  whatToWatch: string[];
  confidence: "low" | "medium" | "high";
  limits: string;
}
export interface StoryArticle {
  ok: boolean;
  site: string;
  title: string | null;
  chars: number;
  excerpt: string;
  error: string | null;
  status: number | null;
}
export interface StoryPayload {
  ok: boolean;
  url: string;
  headline: string;
  source: string;
  published: number | null;
  generated: number | null;
  model: string | null;
  article: StoryArticle;
  analysis: StoryAnalysis | null;
  parsed: boolean;
  raw: string | null;
  error: string | null;
  note: string;
}

const effOf = (x: any): StoryEffect => (x === "positive" || x === "negative" ? x : "unclear");

export function parseStoryPayload(j: any): StoryPayload {
  const a = j?.article ?? {};
  const an = j?.analysis ?? null;
  const analysis: StoryAnalysis | null = an
    ? {
        whatHappened: str(an.what_happened),
        articleFacts: Array.isArray(an.article_facts) ? an.article_facts.map((x: any) => str(x)).filter(Boolean) : [],
        whyItMatters: str(an.why_it_matters),
        assets: Array.isArray(an.assets)
          ? an.assets.filter((x: any) => x && str(x.symbol)).map((x: any) => ({ symbol: str(x.symbol).toUpperCase(), effect: effOf(x.effect), why: str(x.why) }))
          : [],
        whatToWatch: Array.isArray(an.what_to_watch) ? an.what_to_watch.map((x: any) => str(x)).filter(Boolean) : [],
        confidence: an.confidence === "high" ? "high" : an.confidence === "medium" ? "medium" : "low",
        limits: str(an.limits),
      }
    : null;
  return {
    ok: !!j?.ok,
    url: str(j?.url),
    headline: str(j?.headline),
    source: str(j?.source),
    published: Number.isFinite(Number(j?.published)) ? Number(j.published) : null,
    generated: Number.isFinite(Number(j?.generated)) ? Number(j.generated) : null,
    model: j?.model ? str(j.model) : null,
    article: {
      ok: !!a.ok,
      site: str(a.site),
      title: a.title ? str(a.title) : null,
      chars: Number(a.chars) || 0,
      excerpt: str(a.excerpt),
      error: a.error ? str(a.error) : null,
      status: Number.isFinite(Number(a.status)) ? Number(a.status) : null,
    },
    analysis,
    parsed: !!j?.parsed,
    raw: j?.raw ? str(j.raw) : null,
    error: j?.error ? str(j.error) : null,
    note: str(j?.note),
  };
}

export async function fetchStoryAnalysis(apiBase: string, item: { title: string; link: string; source: string; published: number }): Promise<StoryPayload> {
  const q = new URLSearchParams({ url: item.link, title: item.title, source: item.source, published: String(item.published) });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(`${apiBase}/api/story/analysis?${q.toString()}`, { signal: ctrl.signal });
    const j = await r.json();
    if (!r.ok && j?.error) return { ...parseStoryPayload(j), error: String(j.error) };
    return parseStoryPayload(j);
  } finally {
    clearTimeout(t);
  }
}
