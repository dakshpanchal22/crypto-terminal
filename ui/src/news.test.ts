import { describe, expect, it } from "vitest";
import { ago, assetsIn, baseOf, cleanSummary, matchSymbol, parseNewsPayload, type NewsItem } from "./news";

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
