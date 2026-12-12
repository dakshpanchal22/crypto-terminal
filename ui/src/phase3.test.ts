import { describe, expect, it } from "vitest";
import { toProtocols, toChains, toStables, categoryTotals } from "./defi";
import { parseDexPools, poolFlags, dexUrl, parseNetworks, type DexPool } from "./dex";
import { parseExchanges } from "./exchanges";
import { parseHolders, parseProtocol, shortUsd, parseTickers, headlinesFor, profileSections } from "./profile";
import { streamUrl } from "./hosted";
import { parseRoute } from "./router";
import { usdShort, pct } from "./format";

describe("defi", () => {
  it("keeps top protocols by tvl and drops rows without numeric tvl", () => {
    const p = toProtocols([{ name: "A", tvl: 10, category: "Dex", chains: ["Ethereum"], url: "https://a.io" }, { name: "B", tvl: 50, change_1d: 1.5, url: "javascript:x" }, { name: "C" }, { name: "D", tvl: -1 }, null], 2);
    expect(p.map((x) => x.name)).toEqual(["B", "A"]);
    expect(p[0].url).toBe(""); expect(p[0].category).toBe("Unknown"); expect(p[0].d7).toBeNull();
    expect(toProtocols({})).toEqual([]);
  });
  it("chains, stablecoins and category totals", () => {
    expect(toChains([{ name: "X", tvl: 5 }, { name: "Y", tvl: 9 }, { name: "Z" }]).map((c) => c.name)).toEqual(["Y", "X"]);
    const st = toStables({ peggedAssets: [{ name: "T", symbol: "T", pegType: "peggedUSD", circulating: { peggedUSD: 100 }, price: 1.001 }, { name: "U", circulating: {} }] });
    expect(st).toHaveLength(1); expect(st[0].price).toBe(1.001);
    expect(toStables(null)).toEqual([]);
    const ct = categoryTotals(toProtocols([{ name: "A", tvl: 1, category: "Dex" }, { name: "B", tvl: 2, category: "Dex" }, { name: "C", tvl: 10, category: "Lending" }]));
    expect(ct[0]).toEqual({ category: "Lending", tvl: 10, count: 1 }); expect(ct[1].count).toBe(2);
  });
});

describe("dex", () => {
  const raw = { data: [{ attributes: { address: "0x1", name: "A / B", reserve_in_usd: "5000", volume_usd: { h24: "200000" }, price_change_percentage: { h24: "350" }, pool_created_at: "2026-12-08T10:00:00Z", base_token_price_usd: "0.1" }, relationships: { network: { data: { id: "eth" } }, dex: { data: { id: "uni" } } } }, { attributes: {} }] };
  it("parses pools and skips broken rows", () => {
    const p = parseDexPools(raw);
    expect(p).toHaveLength(1); expect(p[0].network).toBe("eth"); expect(p[0].liquidityUsd).toBe(5000); expect(p[0].change24hPct).toBe(350);
    expect(parseDexPools(null)).toEqual([]);
  });
  it("flags risky pools but never claims safety", () => {
    const p = parseDexPools(raw)[0];
    const fl = poolFlags(p, Date.parse("2026-12-08T12:00:00Z"));
    expect(fl).toEqual(expect.arrayContaining(["thin liquidity (<$10k)", "created <24h ago", "volume >20x liquidity", "price moved >200% in 24h"]));
    const calm: DexPool = { ...p, liquidityUsd: 5e6, volume24hUsd: 1e6, change24hPct: 1, createdAt: 0 };
    expect(poolFlags(calm, 1e12)).toEqual([]);
    expect(poolFlags({ ...calm, liquidityUsd: null }, 1e12)).toEqual(["liquidity unknown"]);
  });
  it("urls and networks", () => {
    expect(dexUrl("trending", null)).toContain("/networks/trending_pools");
    expect(dexUrl("new", "solana")).toContain("/networks/solana/new_pools");
    expect(parseNetworks({ data: [{ id: "eth", attributes: { name: "Ethereum" } }, {}] })).toEqual([{ id: "eth", name: "Ethereum" }]);
  });
});

describe("exchanges, news, order book stream, router", () => {
  it("parses exchanges", () => {
    const e = parseExchanges([{ id: "okx", name: "OKX", trust_score: 10, trust_score_rank: 3, trade_volume_24h_btc: 1234.5, url: "https://okx.com" }, { id: "bad" }]);
    expect(e).toHaveLength(1); expect(e[0].trust).toBe(10); expect(e[0].year).toBeNull();
  });
  it("headlinesFor matches by name or upper-case ticker only", () => {
    const h = [{ title: "Solana network upgrade" }, { title: "SOL rallies" }, { title: "A solution for banks" }, { title: "ETH and BTC move" }, { title: "ada news" }];
    expect(headlinesFor(h, "Solana", "sol").map((x) => x.title)).toEqual(["Solana network upgrade", "SOL rallies"]);
    expect(headlinesFor(h, "Bitcoin", "btc").map((x) => x.title)).toEqual(["ETH and BTC move"]);
    expect(headlinesFor(h, "Ada", "ada").map((x) => x.title)).toEqual(["ada news"]);
  });
  it("news section status follows the data", () => {
    const base = { profile: null, priceHistoryPoints: 0, poolCount: null, poolsTried: false };
    const st = (n?: number | null) => profileSections({ ...base, newsCount: n }).find((s) => s.title === "News")!.status;
    expect(st()).toBe("unavailable"); expect(st(null)).toBe("unavailable"); expect(st(0)).toBe("partial"); expect(st(3)).toBe("available");
  });
  it("adds a custom pair stream without duplicating", () => {
    const u = streamUrl(["BTCUSDT"], "LINKUSDT");
    expect(u).toContain("linkusdt@depth20@1000ms"); expect(u).toContain("linkusdt@trade");
    expect(streamUrl(["BTCUSDT"], "BTCUSDT").match(/btcusdt@trade/g)).toHaveLength(1);
    expect(streamUrl(["BTCUSDT"], "bad pair")).not.toContain("bad");
  });
  it("routes", () => { expect(parseRoute("#/exchanges")).toEqual({ view: "exchanges" }); expect(parseRoute("#/dex")).toEqual({ view: "dex" }); expect(parseRoute("#/defi")).toEqual({ view: "defi" }); });
  it("formats", () => { expect(usdShort(2.5e9)).toBe("$2.50B"); expect(usdShort(null)).toBe("n/a"); expect(pct(-1.234)).toBe("-1.23%"); });
});

describe("parseTickers", () => {
  const row = (market: string, base: string, target: string, usd: number | null, vol: number | null) => ({
    market: { name: market }, base, target,
    converted_last: usd === null ? undefined : { usd },
    converted_volume: vol === null ? undefined : { usd: vol },
    trust_score: "green",
  });

  it("keeps the venue, the pair and what that venue reports", () => {
    const v = parseTickers({ tickers: [row("Binance", "BTC", "USDT", 46700, 900000000)] });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ market: "Binance", pair: "BTC/USDT", priceUsd: 46700, volumeUsd: 900000000, trust: "green" });
  });

  it("ranks by the volume each venue reports, biggest first", () => {
    const v = parseTickers({ tickers: [row("Small", "BTC", "USDT", 1, 10), row("Big", "BTC", "USDT", 1, 10000)] });
    expect(v.map((x) => x.market)).toEqual(["Big", "Small"]);
  });

  it("keeps a venue that reports no volume but sorts it last, and drops rows with no venue or pair", () => {
    const v = parseTickers({ tickers: [row("NoVol", "BTC", "USD", 1, null), row("HasVol", "BTC", "USDT", 1, 5), { market: { name: "" }, base: "BTC", target: "USD" }] });
    expect(v.map((x) => x.market)).toEqual(["HasVol", "NoVol"]);
    expect(v).toHaveLength(2);
  });

  it("collapses the same venue and pair listed twice and caps the table", () => {
    expect(parseTickers({ tickers: [row("Binance", "BTC", "USDT", 1, 5), row("Binance", "BTC", "USDT", 2, 6)] })).toHaveLength(1);
    const many = Array.from({ length: 30 }, (_, i) => row(`V${i}`, "BTC", "USDT", 1, i));
    expect(parseTickers({ tickers: many })).toHaveLength(12);
  });

  it("returns nothing for a shape it does not recognise", () => {
    expect(parseTickers(null)).toEqual([]);
    expect(parseTickers({ nope: 1 })).toEqual([]);
  });
});

describe("parseProtocol", () => {
  const raw = (name: string, symbol: string, tvl: number[], chains: Record<string, number>) => ({
    name, symbol, tvl: tvl.map((v, i) => ({ date: i, totalLiquidityUSD: v })), currentChainTvls: chains, mcap: 1,
  });

  it("reads the latest TVL and the 7-day change", () => {
    const p = parseProtocol(raw("Aave", "AAVE", [100, 100, 100, 100, 100, 100, 100, 100, 110], { Ethereum: 1 }), "AAVE", "Aave");
    expect(p).not.toBeNull();
    expect(p!.tvlUsd).toBe(110);
    expect(p!.tvl7dPct).toBeCloseTo(10, 5);
  });

  it("refuses a protocol that is a different asset with the same slug", () => {
    // DeFiLlama's slug happens to equal the CoinGecko id often enough that a mismatch must be rejected, not shown.
    expect(parseProtocol(raw("Wrapped Bitcoin", "WBTC", [1], {}), "BTC", "Bitcoin")).toBeNull();
  });

  it("accepts a name match when the symbol is reported differently", () => {
    expect(parseProtocol(raw("Bitcoin", "BTC", [1], {}), "BTC", "Bitcoin")).not.toBeNull();
  });

  it("counts chains once, dropping the staking and borrowed variants", () => {
    const p = parseProtocol(raw("Aave", "AAVE", [1], { Ethereum: 1, "Ethereum-staking": 2, "Ethereum-borrowed": 3, Polygon: 4 }), "AAVE", "Aave");
    expect(p!.chains).toEqual(["Ethereum", "Polygon"]);
  });

  it("does not call a bare category a chain", () => {
    // DeFiLlama reports "staking", "pool2" and "borrowed" alongside real chains; they are breakdowns, not places.
    const p = parseProtocol(raw("Aave", "AAVE", [1], { Ethereum: 1, staking: 2, pool2: 3, borrowed: 4, Arbitrum: 5 }), "AAVE", "Aave");
    expect(p!.chains).toEqual(["Ethereum", "Arbitrum"]);
  });

  it("leaves the 7-day change null when there is not a week of history", () => {
    expect(parseProtocol(raw("Aave", "AAVE", [100, 110], {}), "AAVE", "Aave")!.tvl7dPct).toBeNull();
  });

  it("formats a dollar figure in one short form", () => {
    expect(shortUsd(13_598_807_721)).toBe("$13.60B");
    expect(shortUsd(940_200_000)).toBe("$940.2M");
    expect(shortUsd(12_400)).toBe("$12.4K");
  });
});

describe("parseHolders", () => {
  it("reads the holder count and the share the ten largest addresses hold", () => {
    const token = { holders_count: "1000", total_supply: "1000", decimals: "0" };
    const holders = { items: [{ value: "100" }, { value: "50" }] };
    const h = parseHolders(token, holders);
    expect(h).toMatchObject({ count: 1000, chain: "Ethereum" });
    expect(h!.top10Pct).toBeCloseTo(15, 6);
  });

  it("says nothing rather than zero when the explorer did not report a count", () => {
    // Number(null) is 0, which would read as a token with no holders. That is a wrong fact, not a missing one.
    expect(parseHolders({ holders_count: null, total_supply: "10" }, null)).toBeNull();
  });

  it("keeps the count when the top-holder list did not land", () => {
    const h = parseHolders({ holders_count: "42", total_supply: "1000" }, null);
    expect(h).toMatchObject({ count: 42, top10Pct: null });
  });
});
