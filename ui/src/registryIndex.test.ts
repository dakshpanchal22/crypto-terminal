import { describe, expect, it } from "vitest";
import { indexFromWire, unpackIndex, searchIndex, type WireRegistry, type WireAsset } from "./registry";

const wire: WireRegistry = {
  version: 1,
  generatedAt: "2026-12-10T10:33:50.513Z",
  sources: [{ id: "coingecko", ok: true, count: 3, ms: 10, fetchedAt: "2026-12-10T10:33:50.513Z" }],
  assets: [
    ["bitcoin", "btc", "Bitcoin", [["ethereum", "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599"]], "coin", 1, 1, "btc-x"] as WireAsset,
    ["wrapped-bitcoin", "wbtc", "Wrapped Bitcoin", [["ethereum", "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599"], ["solana", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh"]], "token", 1, 100, ""] as WireAsset,
    ["dead-coin", "dcd", "Dead Coin", [], "unclassified", 0, 0, ""] as WireAsset,
  ],
};

describe("the search index is the full snapshot minus the addresses", () => {
  it("keeps the fields a result row shows and the snapshot date", () => {
    const idx = indexFromWire(wire);
    expect(idx.generatedAt).toBe(wire.generatedAt);
    expect(idx.assets).toHaveLength(3);
    expect(idx.assets[0]).toEqual(["bitcoin", "btc", "Bitcoin", "coin", 1, 1, "ethereum"]);
  });

  it("drops every contract address, which is the point of the split", () => {
    const idx = indexFromWire(wire);
    const text = JSON.stringify(idx);
    expect(text).not.toContain("0x2260fac5");
    expect(text).not.toContain("3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh");
  });

  it("carries an asset with no platform as an empty network rather than inventing one", () => {
    const idx = indexFromWire(wire);
    expect(idx.assets[2][6]).toBe("");
  });

  it("unpacks back to the same three states of activity", () => {
    const a = unpackIndex(indexFromWire(wire));
    expect(a.map((x) => x.active)).toEqual([true, true, false]);
    expect(a[2].rank).toBeNull();
    expect(a[1].network).toBe("ethereum");
  });
});

describe("searchIndex", () => {
  const idx = unpackIndex(indexFromWire(wire));

  it("ranks an exact ticker above a name prefix", () => {
    const hits = searchIndex(idx, "btc");
    expect(hits[0].symbol).toBe("btc");
    expect(hits[1].symbol).toBe("wbtc");
  });

  it("matches a name prefix", () => {
    expect(searchIndex(idx, "wrapped")[0].id).toBe("wrapped-bitcoin");
  });

  it("returns nothing for a contract address, because the index has none and the box does not claim to", () => {
    expect(searchIndex(idx, "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599")).toEqual([]);
  });

  it("returns nothing for an empty query", () => {
    expect(searchIndex(idx, "   ")).toEqual([]);
  });
});
