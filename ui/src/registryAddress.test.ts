import { describe, expect, it } from "vitest";
import { addressManifest, addressMapFromWire, addressShardKey, searchAddressMap, searchAddressShard, shardAddressMap, addressKey, type WireRegistry, type WireAsset } from "./registry";

const WBTC = "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599";
const SOL = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";

const wire: WireRegistry = {
  version: 1,
  generatedAt: "2026-12-10T10:33:50.513Z",
  sources: [],
  assets: [
    ["bitcoin", "btc", "Bitcoin", [], "coin", 1, 1, ""] as WireAsset,
    ["wrapped-bitcoin", "wbtc", "Wrapped Bitcoin", [["ethereum", WBTC], ["solana", SOL]], "token", 1, 100, ""] as WireAsset,
    ["bridged-wbtc", "wbtc", "Bridged WBTC", [["ethereum", WBTC]], "token", 1, 900, ""] as WireAsset,
  ],
};

describe("the address map", () => {
  const map = addressMapFromWire(wire);

  it("stores addresses without the 0x prefix and points at the index row that owns them", () => {
    expect(map.a).toContain(WBTC.slice(2));
    expect(map.a).toContain(SOL);
    expect(map.o[map.a.indexOf(WBTC.slice(2))]).toBe(1);
  });

  it("keeps the snapshot date and the row count so it can be checked against the other payloads", () => {
    expect(map.generatedAt).toBe(wire.generatedAt);
    expect(map.assets).toBe(3);
  });

  it("keeps the first owner when two assets share a contract", () => {
    expect(map.a.filter((a) => a === WBTC.slice(2))).toHaveLength(1);
  });

  it("carries no names, tickers or records", () => {
    expect(JSON.stringify(map)).not.toContain("Wrapped Bitcoin");
  });

  it("finds an exact address pasted with its 0x prefix", () => {
    expect(searchAddressMap(map, WBTC, 8)).toEqual([1]);
  });

  it("finds a long prefix of an address", () => {
    expect(searchAddressMap(map, "0x2260fac5", 8)).toEqual([1]);
  });

  it("returns nothing for a fragment too short to be an identity", () => {
    expect(searchAddressMap(map, "0x22", 8)).toEqual([]);
  });

  it("normalises an EVM address's case, because EVM addresses are case-insensitive", () => {
    expect(addressKey("0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599")).toBe(WBTC.slice(2));
  });
});

describe("the address shards", () => {
  const map = addressMapFromWire(wire);
  const shards = shardAddressMap(map);
  const manifest = addressManifest(map, shards);

  it("puts every address in exactly one shard and loses none", () => {
    expect(shards.reduce((n, s) => n + s.a.length, 0)).toBe(map.a.length);
  });

  it("lists every shard it wrote, with the count it holds, so a missing file is a 404 and not a silent miss", () => {
    for (const s of shards) expect(manifest.shards[s.key]).toBe(s.a.length);
    expect(manifest.total).toBe(map.a.length);
  });

  it("picks the shard from the first character of the address, ignoring the 0x prefix", () => {
    expect(addressShardKey("0x2260fac5e5542a773aa44fbcfedf7c193bc2c599")).toBe("2");
    expect(addressShardKey("3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh")).toBe("3");
  });

  it("finds the address inside its own shard", () => {
    const two = shards.find((s) => s.key === "2")!;
    expect(searchAddressShard(two, "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599")).toEqual([1]);
  });
});
