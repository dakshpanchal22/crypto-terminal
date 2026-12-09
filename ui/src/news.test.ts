import { describe, expect, it } from "vitest";
import { ago, assetsIn, baseOf, cleanSummary, matchSymbol, parseBriefPayload, parseNewsPayload, type NewsItem } from "./news";

const item = (over: Partial<NewsItem> = {}): NewsItem => ({
  id: "https://a.com/1", source: "Decrypt", title: "Bitcoin tests $50K", link: "https://a.com/1",
  published: 1_000, summary: "", author: "", image: null, assets: ["BTC"], ...over,
});

describe("asset detection", () => {
  it("finds tickers by name and by symbol, in order of first mention", () => {
    expect(assetsIn("Ethereum leads while Bitcoin lags")).toEqual(["ETH", "BTC"]);
    expect(assetsIn("SOL and solana again, then ETH")).toEqual(["SOL", "ETH"]);
  });
  it("does not invent a ticker from an ordinary word", () => {
    expect(assetsIn("Solana validators vote on a new proposal")).toEqual(["SOL"]);
    expect(assetsIn("The solution is a link to the near future")).toEqual([]);
    expect(assetsIn("")).toEqual([]);
  });
  it("matches a pair to an item", () => {
    expect(baseOf("BTCUSDT")).toBe("BTC");
    expect(baseOf("ethusd")).toBe("ETH");
    expect(matchSymbol(item(), "BTCUSDT")).toBe(true);
    expect(matchSymbol(item(), "ETHUSDT")).toBe(false);
  });
});

describe("payload parsing", () => {
  const payload = {
    fetched: 1_700_000_000_000,
    sources: [{ name: "Decrypt", ok: true, count: 38 }, { name: "CoinDesk", ok: false, count: 0, error: "http 429" }],
    items: [
      { title: " Bitcoin ETF buyers return ", link: "https://decrypt.co/1", source: "Decrypt", published: 1_700_000_000_000, summary: "Spot ETFs took in $632M.", author: "S", image: "https://img/1.png" },
      { title: "", link: "https://x.com/2", published: 1 },
      { title: "Bad link", link: "javascript:alert(1)", published: 1 },
      { title: "Bad date", link: "https://x.com/3", published: "nope" },
      { title: "No image", link: "https://x.com/4", published: 5, image: "javascript:alert(1)" },
    ],
  };
  it("keeps good rows and drops junk", () => {
    const p = parseNewsPayload(payload);
    expect(p.items.map((i) => i.title)).toEqual(["Bitcoin ETF buyers return", "No image"]);
    expect(p.items[0].assets).toEqual(["BTC"]);
    expect(p.items[1].image).toBeNull();
    expect(p.items[0].image).toBe("https://img/1.png");
  });
  it("reports which feeds answered and which did not", () => {
    const p = parseNewsPayload(payload);
    expect(p.sources.find((s) => s.name === "CoinDesk")?.ok).toBe(false);
    expect(p.sources.find((s) => s.name === "CoinDesk")?.error).toBe("http 429");
    expect(p.fetched).toBe(1_700_000_000_000);
  });
  it("survives junk answers", () => {
    expect(parseNewsPayload(null).items).toEqual([]);
    expect(parseNewsPayload({ items: "x" }).items).toEqual([]);
    expect(parseNewsPayload({ error: "news fetch failed" }).error).toBe("news fetch failed");
  });
});

describe("summary cleanup", () => {
  it("drops feed promo and the stray CDATA tail", () => {
    expect(cleanSummary("The Foundation favors a 2027 rollout. Read the full story on CryptoSlate Get the app ]]>")).toBe("The Foundation favors a 2027 rollout.");
    expect(cleanSummary("Short. Subscribe")).toBe("Short. Subscribe");
    expect(cleanSummary("")).toBe("");
    // a promo tail that says "This post ... appeared first on" is an advert, not the story
    expect(cleanSummary("Bitcoin dips under $50,000. This post Fed raises rates appeared first on Bitcoin Magazine and is written by Staff")).toBe("Bitcoin dips under $50,000.");
  });

  it("drops a headline the feed repeated as the first words of the description", () => {
    const title = "Fed raises rates by 25 basis points, most officials project two or three more hikes in 2027";
    const summary = "Fed raises rates by 25 basis points, most officials project two or three more hikes. The vote was 12-0.";
    expect(cleanSummary(summary, title)).toBe("The vote was 12-0.");
    // a summary that merely shares a few words with the headline is left alone
    expect(cleanSummary("Bitcoin fell 3% after the decision.", title)).toBe("Bitcoin fell 3% after the decision.");
    // the outlet name in front of the repeated headline is part of the repeat, not the story
    expect(cleanSummary(`Bitcoin Magazine ${summary}`, title)).toBe("The vote was 12-0.");
    // a description that is nothing but the headline leaves nothing to show
    expect(cleanSummary(title, title)).toBe("");
  });
});

describe("time labels", () => {
  it("reads naturally", () => {
    const now = 1_700_000_000_000;
    expect(ago(now - 30_000, now)).toBe("just now");
    expect(ago(now - 5 * 60_000, now)).toBe("5m ago");
    expect(ago(now - 3 * 3600_000, now)).toBe("3h ago");
    expect(ago(now - 3 * 86400_000, now)).toBe("3d ago");
  });
});

describe("AI brief payload", () => {
  const j = {
    model: "meta/llama-4-scout-17b-16e-instruct",
    generated: 1_700_000_000_000,
    parsed: true,
    items: [{ id: 0, source: "Decrypt", title: "ETF inflows", published: 1 }, { id: 1, source: "Cointelegraph", title: "Quantum race", published: 2 }],
    report: {
      overview: "ETFs took in money.",
      themes: [{ name: "ETF demand", evidence: "$632M over two days", ids: [0] }, { nope: true }],
      stories: [{ id: 1, what_happened: "Foundation plans quantum work", why_it_matters: "Long-run security", what_to_watch: "Soft fork timing" }, { id: "x" }],
      market_read: { bias: "sideways", confidence: "high", horizon: "quarters", reasoning: "Flows", risks: "Regulation" },
      limits: "Cannot see full articles.",
    },
  };
  it("reads the report and drops malformed pieces", () => {
    const p = parseBriefPayload(j);
    expect(p.parsed).toBe(true);
    expect(p.items).toHaveLength(2);
    expect(p.report?.themes).toHaveLength(1);
    expect(p.report?.stories).toHaveLength(1);
    expect(p.report?.stories[0].whyItMatters).toBe("Long-run security");
  });
  it("falls back to honest labels when the model invents a value", () => {
    const mr = parseBriefPayload(j).report!.marketRead!;
    expect(mr.bias).toBe("unclear"); // "sideways" is not one of the allowed biases
    expect(mr.horizon).toBe("days"); // "quarters" is not allowed either
    expect(mr.confidence).toBe("high");
  });
  it("reports unparsed model text instead of pretending it is structured", () => {
    const p = parseBriefPayload({ model: "m", parsed: false, report: null, raw: "I think the market is bullish" });
    expect(p.parsed).toBe(false);
    expect(p.report).toBeNull();
    expect(p.raw).toContain("bullish");
  });
  it("carries the server's error through", () => {
    expect(parseBriefPayload({ error: "The free daily brief limit is reached." }).error).toBe("The free daily brief limit is reached.");
  });
});
