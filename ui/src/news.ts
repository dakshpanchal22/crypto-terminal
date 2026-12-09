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
export interface NewsPayload { items: NewsItem[]; sources: FeedSource[]; fetched: number | null; error: string | null }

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
const PROMO = /\s*(Read the full story on|Read more|Subscribe|Sign up|Get The Catalyst|Follow us on|The post .* appeared first on)\b/i;
export function cleanSummary(s: string): string {
  let t = String(s ?? "").replace(/\]\]>/g, " ").replace(/\s+/g, " ").trim();
  const m = PROMO.exec(t);
  if (m && m.index > 20) t = t.slice(0, m.index).trim();
  return t.replace(/[\s,;:·\-]+$/, "");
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
    const summary = cleanSummary(str(it?.summary));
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
