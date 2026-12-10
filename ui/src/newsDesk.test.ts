import { describe, expect, it } from "vitest";
import { assetFilters, marketMoves, missingMoves, publicationOrder, clusterStories, corroboration, diffSnapshot, entitiesIn, impactOf, parseSnapshot, similarity, sourceQuality, takeSnapshot, tokens, wordMatch } from "./newsDesk";
import type { NewsItem } from "./news";
import type { StoryCluster } from "./newsDesk";

const item = (id: string, source: string, title: string, published: number, assets: string[] = [], summary = ""): NewsItem =>
  ({ id, source, title, published, assets, summary, link: `https://example.com/${id}`, author: "", image: null });

const now = Date.UTC(2026, 11, 9, 18, 0, 0);
const mins = (n: number) => now - n * 60_000;

describe("source quality", () => {
  it("labels known desks and never promotes an unknown feed", () => {
    expect(sourceQuality("Reuters").tier).toBe(1);
    expect(sourceQuality("CoinDesk").label).toBe("crypto desk");
    expect(sourceQuality("Binance").label).toBe("exchange or trade press");
    expect(sourceQuality("some blog").label).toBe("unrated feed");
  });
  it("rates a venue's own status or announcement feed as primary", () => {
    expect(sourceQuality("Kraken Status").label).toBe("exchange notice");
    expect(sourceQuality("Kraken Status").tier).toBe(1);
    expect(sourceQuality("Binance announcements").label).toBe("exchange notice");
    // the venue as a news subject is still trade press, not a notice
    expect(sourceQuality("Binance").label).toBe("exchange or trade press");
  });
  it("no longer leaves the feeds it carries unrated", () => {
    expect(sourceQuality("News.Bitcoin.com").label).toBe("exchange or trade press");
    expect(sourceQuality("Coinbase Status").tier).toBe(1);
  });
});

describe("entities", () => {
  it("finds organisations and instruments in running text", () => {
    const e = entitiesIn("SEC approves the spot Bitcoin ETF after BlackRock filing");
    expect(e).toContain("SEC");
    expect(e).toContain("ETF");
    expect(e).toContain("BlackRock");
    expect(entitiesIn("nothing to see here")).toEqual([]);
  });
});

describe("clustering", () => {
  it("merges the same story across two outlets and keeps unrelated stories apart", () => {
    const items = [
      item("a", "CoinDesk", "SEC approves spot bitcoin ETF after BlackRock filing", mins(30), ["BTC"]),
      item("b", "Reuters", "SEC approves spot bitcoin ETF after BlackRock filing", mins(25), ["BTC"]),
      item("c", "CoinDesk", "Solana network upgrade ships to mainnet", mins(20), ["SOL"]),
    ];
    const clusters = clusterStories(items, now);
    expect(clusters.length).toBe(2);
    const etf = clusters.find((c) => c.assets.includes("BTC"))!;
    expect(etf.items.length).toBe(2);
    expect(etf.sources.sort()).toEqual(["CoinDesk", "Reuters"]);
    expect(etf.lead.id).toBe("b");
  });
  it("does not merge two different stories that merely share a coin", () => {
    const items = [
      item("a", "CoinDesk", "Bitcoin miners face new energy rules in Texas", mins(60), ["BTC"]),
      item("b", "CoinDesk", "Bitcoin ETF inflows hit record for the week", mins(50), ["BTC"]),
    ];
    expect(clusterStories(items, now).length).toBe(2);
  });
  it("keeps the tokens it compares honest about stopwords", () => {
    expect(tokens("The SEC will not approve the ETF")).toEqual(["sec", "approve", "etf"]);
    expect(similarity(["sec", "approve", "etf"], ["sec", "approve", "etf", "blackrock"])).toBe(1);
  });
});

describe("impact", () => {
  it("scores wire coverage of a major coin with a regulatory angle above a single trade-press item", () => {
    const clusters = clusterStories([
      item("a", "Reuters", "SEC approves spot bitcoin ETF", mins(20), ["BTC"]),
      item("b", "CoinDesk", "SEC approves spot bitcoin ETF", mins(18), ["BTC"]),
      item("c", "Binance", "New listing for a small token", mins(15), ["SUI"]),
    ], now);
    expect(clusters[0].assets).toContain("BTC");
    expect(clusters[0].score).toBeGreaterThan(clusters[1].score);
    expect(clusters[0].basis.join(" ")).toContain("outlets");
    expect(clusters[0].basis.join(" ")).toContain("regulatory");
  });
  it("says why a lone old story scores low", () => {
    const c = { items: [item("a", "some blog", "A quiet week", mins(9 * 60))], assets: [], entities: [], first: mins(540), last: mins(540) };
    const { score, basis } = impactOf(c, now);
    expect(score).toBeLessThan(15);
    expect(basis).toEqual([]);
  });
});

describe("impact keywords", () => {
  it("matches whole words and explicit stems, so seconds is not a regulatory hit", () => {
    expect(wordMatch("crack a key in 21 seconds", "sec")).toBe(false);
    expect(wordMatch("the sec charged the firm", "sec")).toBe(true);
    expect(wordMatch("new regulatory guidance", "regulat*")).toBe(true);
    expect(wordMatch("bankruptcy filing", "bankrupt*")).toBe(true);
  });
  it("does not put a regulatory basis on a quantum computing story", () => {
    const c = { items: [item("a", "News.Bitcoin.com", "Google researchers say quantum computers could crack bitcoin keys in 21 seconds", mins(120), ["BTC"], "adding urgency to efforts to safeguard networks")], assets: ["BTC"], entities: [], first: mins(120), last: mins(120) };
    const { basis } = impactOf(c, now);
    expect(basis).not.toContain("regulatory");
  });
});

describe("what changed", () => {
  it("reports new stories and clusters that picked up coverage since the snapshot", () => {
    const before = clusterStories([item("a", "CoinDesk", "SEC approves spot bitcoin ETF", mins(40), ["BTC"])], now);
    const snap = takeSnapshot(before, mins(30));
    const after = clusterStories([
      item("a", "CoinDesk", "SEC approves spot bitcoin ETF", mins(40), ["BTC"]),
      item("b", "Reuters", "SEC approves spot bitcoin ETF", mins(10), ["BTC"]),
      item("c", "CoinDesk", "Solana upgrade ships", mins(5), ["SOL"]),
    ], now);
    const d = diffSnapshot(snap, after);
    expect(d.since).toBe(mins(30));
    expect(d.added.map((i) => i.id).sort()).toEqual(["b", "c"]);
    expect(d.developing.length).toBe(1);
    expect(d.developing[0].was).toBe(1);
  });
  it("does not call a story developing when only an aggregator repeated it", () => {
    const before = clusterStories([item("a", "CryptoSlate", "Solana upgrade ships with lower fees", mins(40), ["SOL"])], now);
    const snap = takeSnapshot(before, mins(30));
    const after = clusterStories([
      item("a", "CryptoSlate", "Solana upgrade ships with lower fees", mins(40), ["SOL"]),
      item("b", "News.Bitcoin.com", "Solana upgrade ships with lower fees", mins(20), ["SOL"]),
    ], now);
    const d = diffSnapshot(snap, after);
    expect(d.added.length).toBe(1);
    expect(d.developing.length).toBe(0);
  });
  it("calls a story developing when a venue or a real desk picks it up", () => {
    const before = clusterStories([item("a", "CryptoSlate", "Solana upgrade ships with lower fees", mins(40), ["SOL"])], now);
    const snap = takeSnapshot(before, mins(30));
    const after = clusterStories([
      item("a", "CryptoSlate", "Solana upgrade ships with lower fees", mins(40), ["SOL"]),
      item("b", "Kraken Status", "Solana upgrade ships with lower fees", mins(20), ["SOL"]),
    ], now);
    expect(diffSnapshot(snap, after).developing.length).toBe(1);
  });
  it("handles a missing or broken snapshot", () => {
    expect(diffSnapshot(null, []).since).toBeNull();
    expect(parseSnapshot("{not json")).toBeNull();
    expect(parseSnapshot(null)).toBeNull();
    const s = takeSnapshot([], now);
    expect(parseSnapshot(JSON.stringify(s))?.at).toBe(now);
  });
});

describe("filters", () => {
  it("offers the coins that appear most, with BTC first on a tie", () => {
    const clusters = clusterStories([
      item("a", "CoinDesk", "Bitcoin breaks a level", mins(10), ["BTC"]),
      item("b", "CoinDesk", "Solana breaks a level", mins(9), ["SOL"]),
      item("c", "CoinDesk", "Solana and Bitcoin flows", mins(8), ["SOL", "BTC"]),
    ], now);
    const f = assetFilters(clusters, 4);
    expect(f[0]).toBe("BTC");
    expect(f).toContain("SOL");
  });
});

describe("corroboration", () => {
  const cluster = (sources: string[]) => ({ key: "k", lead: null as any, items: [], sources, first: 0, last: 0, assets: [], entities: [], score: 0, basis: [] });

  it("marks a single-outlet story as unconfirmed rather than letting it look like the rest", () => {
    const c = corroboration(cluster(["CoinDesk"]));
    expect(c.single).toBe(true);
    expect(c.label).toBe("1 outlet");
    expect(c.note).toContain("Nothing in this feed confirms it independently");
  });

  it("counts carriers, and says two outlets are not independent confirmation", () => {
    const two = corroboration(cluster(["CoinDesk", "The Block"]));
    expect(two.single).toBe(false);
    expect(two.label).toBe("2 outlets");
    expect(two.note).toContain("repeating one origin");
    const five = corroboration(cluster(["a", "b", "c", "d", "e"]));
    expect(five.label).toBe("5 outlets");
    expect(five.note).toContain("not how many confirmed it");
  });
});

describe("publicationOrder", () => {
  const mk = (id: string, source: string, published: number, title = `${source} report`) =>
    ({ id, source, title, link: `https://${source}.example/${id}`, published, summary: "", assets: [], score: 0, summaryOf: "" } as unknown as NewsItem);

  it("puts the earliest publication first, whichever item is the lead", () => {
    const cluster = { lead: mk("b", "wire", 2000), items: [mk("b", "wire", 2000), mk("a", "desk", 1000)], key: "k" } as unknown as StoryCluster;
    const out = publicationOrder(cluster);
    expect(out.map((e: { source: string }) => e.source)).toEqual(["desk", "wire"]);
    expect(out[1].lead).toBe(true);
    expect(out[0].lead).toBe(false);
  });

  it("does not mutate the cluster's own order", () => {
    const items = [mk("b", "wire", 2000), mk("a", "desk", 1000)];
    const cluster = { lead: items[0], items, key: "k" } as unknown as StoryCluster;
    publicationOrder(cluster);
    expect(items.map((i: { source: string }) => i.source)).toEqual(["wire", "desk"]);
  });
});

describe("marketMoves", () => {
  it("reads BTC and ETH from the 24h tickers in that order", () => {
    const out = marketMoves({ ETHUSDT: { last: 1469.59, changePct: 2.67 }, BTCUSDT: { last: 48783.06, changePct: 2.52 } });
    expect(out.map((m) => m.sym)).toEqual(["BTC", "ETH"]);
    expect(out[0].changePct).toBe(2.52);
  });

  it("leaves out a coin the exchange did not answer instead of printing it as flat", () => {
    const out = marketMoves({ BTCUSDT: { last: 48783.06, changePct: -0.4 } });
    expect(out).toHaveLength(1);
    expect(out[0].sym).toBe("BTC");
  });

  it("drops a quote with a non-numeric field", () => {
    const out = marketMoves({ BTCUSDT: { last: NaN, changePct: 1 } as never, ETHUSDT: { last: 1469, changePct: 0 } });
    expect(out.map((m) => m.sym)).toEqual(["ETH"]);
  });
});

describe("missingMoves", () => {
  it("names a coin the exchange did not answer for", () => {
    expect(missingMoves({ BTCUSDT: { last: 48783.06, changePct: 2.52 } })).toEqual(["ETH"]);
  });

  it("names nothing when both answered", () => {
    expect(missingMoves({ BTCUSDT: { last: 1, changePct: 1 }, ETHUSDT: { last: 2, changePct: -1 } })).toEqual([]);
  });

  it("counts a quote with a non-numeric field as missing", () => {
    expect(missingMoves({ BTCUSDT: { last: 1, changePct: 1 }, ETHUSDT: { last: 2, changePct: NaN } })).toEqual(["ETH"]);
  });
});
