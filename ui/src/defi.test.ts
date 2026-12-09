import { lendingProtocols, toYields } from "./defi";
import { describe, expect, it } from "vitest";

describe("lending and yields", () => {
  it("keeps only pools big enough and plausible enough to quote", () => {
    const raw = { data: [
      { project: "aave", chain: "Ethereum", symbol: "USDC", tvlUsd: 50_000_000, apy: 4.2, apyBase: 4.2, apyReward: 0, stablecoin: true, ilRisk: "no" },
      { project: "tiny", chain: "Base", symbol: "XYZ", tvlUsd: 10_000, apy: 9 },
      { project: "farm", chain: "BSC", symbol: "MEME", tvlUsd: 20_000_000, apy: 5000 },
      { project: "neg", chain: "Base", symbol: "BAD", tvlUsd: 5_000_000, apy: -1 },
    ] };
    const y = toYields(raw);
    expect(y.length).toBe(1);
    expect(y[0]).toMatchObject({ project: "aave", apy: 4.2, stablecoin: true });
    expect(toYields(null)).toEqual([]);
  });
  it("picks lending protocols out of the snapshot list", () => {
    const p = [
      { name: "A", slug: "a", category: "Lending", chains: ["Ethereum"], tvl: 10, d1: 1, d7: null, url: "" },
      { name: "B", slug: "b", category: "DEX", chains: [], tvl: 20, d1: null, d7: null, url: "" },
      { name: "C", slug: "c", category: "Lending", chains: ["Base"], tvl: 5, d1: null, d7: null, url: "" },
    ];
    expect(lendingProtocols(p).map((x) => x.name)).toEqual(["A", "C"]);
  });
});
