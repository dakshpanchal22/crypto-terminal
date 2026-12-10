import { describe, expect, it } from "vitest";
import { addressMapFromWire, searchAddressMap, addressKey, type WireRegistry, type WireAsset } from "./registry";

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
