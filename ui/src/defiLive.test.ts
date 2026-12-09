import { describe, expect, it } from "vitest";
import { moveClass, parseChainTvls, parseDexOverview, parseStablecoins, parseTvlHistory, pctText, usdCompact, parseChainDex } from "./defiLive";

describe("chain TVL", () => {
  it("sorts by size and drops chains that report nothing", () => {
    const rows = parseChainTvls([
      { name: "Small", tvl: 5_000_000, tokenSymbol: "SML" },
      { name: "Ethereum", tvl: 68_000_000_000, tokenSymbol: "ETH" },
      { name: "Zero", tvl: 0, tokenSymbol: "Z" },
      { name: "Broken", tvl: null },
      { name: "Base", tvl: 12_000_000_000, tokenSymbol: "ETH" },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Ethereum", "Base", "Small"]);
    expect(rows[0].symbol).toBe("ETH");
  });
  it("survives a feed that returns an error object", () => {
    expect(parseChainTvls({ error: "rate limited" })).toEqual([]);
    expect(parseChainTvls(null)).toEqual([]);
  });
});

describe("total TVL series", () => {
  it("compares the newest point with the one before it", () => {
    const t = parseTvlHistory([
      { date: "1", totalLiquidityUSD: 100e9 },
      { date: "2", totalLiquidityUSD: 110e9 },
      { date: "3", totalLiquidityUSD: 121e9 },
    ]);
    expect(t.total).toBe(121e9);
    expect(t.previous).toBe(110e9);
    expect(t.changePct).toBeCloseTo(10, 6);
  });
  it("reports a fall as a fall", () => {
    const t = parseTvlHistory([{ totalLiquidityUSD: 200e9 }, { totalLiquidityUSD: 190e9 }]);
    expect(t.changePct).toBeCloseTo(-5, 6);
  });
  it("has no change to report from a single point", () => {
    const t = parseTvlHistory([{ totalLiquidityUSD: 50e9 }]);
    expect(t.total).toBe(50e9);
    expect(t.changePct).toBeNull();
  });
  it("returns nothing rather than a guess when the series is empty", () => {
    expect(parseTvlHistory([]).total).toBeNull();
    expect(parseTvlHistory({}).changePct).toBeNull();
  });
});

describe("DEX volume", () => {
  const feed = {
    total24h: 6_380_445_260,
    total7d: 73_896_440_131,
    change_1d: -25.45,
    protocols: [
      { name: "Uniswap V4", total24h: 878_160_351, chains: ["Ethereum", "Base"], category: "Dexs" },
      { name: "Kalshi", total24h: 598_641_167, chains: ["Off Chain"], category: "Prediction Market" },
      { name: "PancakeSwap AMM V3", total24h: 346_471_122, chains: ["BSC"], category: "Dexs" },
      { name: "Quiet DEX", total24h: 0, chains: ["Base"], category: "Dexs" },
      { name: "No Category", total24h: 9e9 },
    ],
  };
  it("keeps spot DEX venues only and sorts them by volume", () => {
    const d = parseDexOverview(feed, 5);
    expect(d.venues.map((v) => v.name)).toEqual(["Uniswap V4", "PancakeSwap AMM V3"]);
    expect(d.total24h).toBe(6_380_445_260);
    expect(d.total7d).toBe(73_896_440_131);
    expect(d.change1d).toBeCloseTo(-25.45, 6);
  });
  it("respects the venue limit", () => {
    expect(parseDexOverview(feed, 1).venues).toHaveLength(1);
  });
  it("returns an empty venue list when the feed is missing", () => {
    expect(parseDexOverview({}).venues).toEqual([]);
    expect(parseDexOverview(null).total24h).toBeNull();
  });
});

describe("stablecoin supply", () => {
  const feed = {
    peggedAssets: [
      { name: "Tether", symbol: "USDT", pegType: "peggedUSD", circulating: { peggedUSD: 172_325_363_088 }, circulatingPrevDay: { peggedUSD: 171_805_934_598 } },
      { name: "USD Coin", symbol: "USDC", pegType: "peggedUSD", circulating: { peggedUSD: 75_000_000_000 }, circulatingPrevDay: { peggedUSD: 76_000_000_000 } },
      { name: "Euro Coin", symbol: "EURC", pegType: "peggedEUR", circulating: { peggedEUR: 200_000_000 }, circulatingPrevDay: { peggedEUR: 190_000_000 } },
      { name: "Gold Coin", symbol: "XAUT", pegType: "peggedGOLD", circulating: { peggedGOLD: 1_000_000 } },
    ],
  };
  it("adds up USD-pegged supply only, never mixing another peg unit into the dollar total", () => {
    const s = parseStablecoins(feed);
    expect(s.total).toBe(247_325_363_088);
    expect(s.coins.map((c) => c.symbol)).toEqual(["USDT", "USDC"]);
  });
  it("computes the day change from the same coins' previous supply", () => {
    const s = parseStablecoins(feed);
    expect(s.previous).toBe(247_805_934_598);
    expect(s.change24hPct).toBeCloseTo(((247_325_363_088 - 247_805_934_598) / 247_805_934_598) * 100, 6);
    expect(s.coins[0].change24hPct).toBeCloseTo(0.3023, 3);
    expect(s.coins[1].change24hPct).toBeCloseTo(-1.3158, 3);
  });
  it("leaves a coin's change blank when it has no previous day", () => {
    const s = parseStablecoins({ peggedAssets: [{ name: "New", symbol: "NEW", pegType: "peggedUSD", circulating: { peggedUSD: 1000 } }] });
    expect(s.coins[0].change24hPct).toBeNull();
    expect(s.total).toBe(1000);
    expect(s.change24hPct).toBeNull();
  });
  it("returns nothing when the feed is empty", () => {
    const s = parseStablecoins({});
    expect(s.total).toBeNull();
    expect(s.coins).toEqual([]);
  });
});

describe("formatting", () => {
  it("compacts dollars without losing the magnitude", () => {
    expect(usdCompact(68_000_000_000)).toBe("$68.00B");
    expect(usdCompact(2_500_000_000_000)).toBe("$2.50T");
    expect(usdCompact(6_380_445_260)).toBe("$6.38B");
    expect(usdCompact(12_500)).toBe("$12.5K");
    expect(usdCompact(null)).toBe("-");
  });
  it("keeps the sign on a percentage so a fall never reads as a rise", () => {
    expect(pctText(2.5)).toBe("+2.5%");
    expect(pctText(-3.2)).toBe("-3.2%");
    expect(pctText(null)).toBe("-");
  });
  it("colours a move by its direction", () => {
    expect(moveClass(1)).toBe("up");
    expect(moveClass(-1)).toBe("down");
    expect(moveClass(0)).toBe("dim");
    expect(moveClass(null)).toBe("dim");
  });
});

describe("per-chain DEX volume", () => {
  it("reads the 24h figure, the change and the biggest venue", () => {
    const j = { total24h: 1477055908.46, change_1d: -29.52, protocols: [
      { name: "Uniswap", total24h: 900 },
      { name: "Curve", total24h: 2100 },
      { name: "Dead", total24h: 0 },
      { total24h: 5000 },
    ] };
    const d = parseChainDex("Ethereum", j);
    expect(d.chain).toBe("Ethereum");
    expect(d.vol24h).toBeCloseTo(1477055908.46, 2);
    expect(d.change1d).toBeCloseTo(-29.52, 2);
    expect(d.top).toEqual({ name: "Curve", vol24h: 2100 });
  });
  it("leaves blanks instead of inventing figures", () => {
    expect(parseChainDex("X", null)).toEqual({ chain: "X", vol24h: null, change1d: null, top: null });
    expect(parseChainDex("X", { protocols: "nope" }).top).toBeNull();
  });
});
