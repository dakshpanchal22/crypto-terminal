// News feed: crypto headlines from CoinDesk, Cointelegraph and Decrypt (public RSS).
// Browsers cannot read these RSS feeds directly (no CORS), so the UI goes through
// the free rss2json.com converter. That is a third party and it has rate limits;
// if it is down the panel says so. The Python version reads the RSS directly.
// Headlines only. No sentiment score: a keyword score would pretend to know more than it does.

export interface Headline {
  source: string;
  title: string;
  link: string;
  time: number; // ms
}

export const FEEDS: [string, string][] = [
  ["CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/"],
  ["Cointelegraph", "https://cointelegraph.com/rss"],
  ["Decrypt", "https://decrypt.co/feed"],
];

/** rss2json gives "YYYY-MM-DD HH:MM:SS" in UTC with no zone marker. */
export function parseUtc(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s ?? "");
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : NaN;
}

export function parseRss2Json(source: string, j: any): Headline[] {
  if (j?.status !== "ok" || !Array.isArray(j.items)) return [];
  const out: Headline[] = [];
  for (const it of j.items) {
    const title = String(it?.title ?? "").trim();
    const link = String(it?.link ?? "");
    const time = parseUtc(String(it?.pubDate ?? ""));
    // only http(s) links: never render a javascript: URL from a feed
    if (!title || !/^https?:\/\//i.test(link) || !Number.isFinite(time)) continue;
    out.push({ source, title, link, time });
  }
  return out;
}

const NAMES: Record<string, string[]> = {
  BTC: ["bitcoin", "btc"],
  ETH: ["ethereum", "ether", "eth"],
  SOL: ["solana", "sol"],
  BNB: ["bnb", "binance coin"],
  XRP: ["xrp", "ripple"],
  ADA: ["cardano", "ada"],
  DOGE: ["dogecoin", "doge"],
};

export function baseOf(symbol: string): string {
  return symbol.toUpperCase().replace(/USDT$|USD$/, "");
}

/** Whole-word match so "sol" does not match "solution". */
export function mentions(title: string, symbol: string): boolean {
  const b = baseOf(symbol);
  const words = NAMES[b] ?? [b.toLowerCase()];
  const t = title.toLowerCase();
  return words.some((w) => new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`).test(t));
}

/** Newest first, same link or same title only once. */
export function merge(lists: Headline[][]): Headline[] {
  const seen = new Set<string>();
  const all = lists.flat().sort((a, b) => b.time - a.time);
  return all.filter((h) => {
    const k1 = h.link;
    const k2 = h.title.toLowerCase();
    if (seen.has(k1) || seen.has(k2)) return false;
    seen.add(k1);
    seen.add(k2);
    return true;
  });
}

export function ago(time: number, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - time) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

async function getJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

export async function fetchNews(): Promise<{ items: Headline[]; errors: string[] }> {
  const res = await Promise.allSettled(
    FEEDS.map(([name, url]) => getJson(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(url)}`).then((j) => parseRss2Json(name, j))),
  );
  const lists: Headline[][] = [];
  const errors: string[] = [];
  res.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value.length) lists.push(r.value);
    else errors.push(FEEDS[i][0]);
  });
  return { items: merge(lists), errors };
}
