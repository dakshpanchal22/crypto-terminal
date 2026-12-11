import { describe, expect, it } from "vitest";
import { searchRegistry, normalizeAddress, looksLikeAddress, sameSymbol, unpack, type WireRegistry } from "./registry";
import { classifyHealth, appendPing, summarize, ageLabel, type PingResult } from "./providers";
import { profileSections, toProfileView, parseHistory, parsePools, networkMap, plainText } from "./profile";
import { parseRoute } from "./router";

const wire: WireRegistry = {
  version: 1, generatedAt: "2026-12-08T00:00:00Z", sources: [],
  assets: [
    ["bitcoin", "btc", "Bitcoin", [], "coin", 1, 1, "btc-bitcoin"],
    ["wrapped-bitcoin", "wbtc", "Wrapped Bitcoin", [["ethereum", "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599"]], "token", 1, 15, ""],
    ["fake-btc", "btc", "Fake BTC Token", [["solana", "AbCdEfGhIjKlMnOpQrStUvWxYz123456789abcdef"]], "token", -1, 0, ""],
  ],
};
const reg = unpack(wire);
const ok = (ms: number, at = 1): PingResult => ({ id: "x", at, ok: true, status: 200, ms });

describe("registry search", () => {
  it("finds by ticker without merging same-ticker assets", () => {
    const h = searchRegistry(reg, "btc");
    expect(h.map((x) => x.asset.id)).toEqual(expect.arrayContaining(["bitcoin", "fake-btc"]));
    expect(sameSymbol(reg, reg.assets[0]).map((a) => a.id)).toEqual(["fake-btc"]);
  });
  it("ranks the ranked asset first", () => expect(searchRegistry(reg, "btc")[0].asset.id).toBe("bitcoin"));
  it("matches EVM address case-insensitively", () => {
    const h = searchRegistry(reg, "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599");
    expect(h[0].asset.id).toBe("wrapped-bitcoin");
    expect(h[0].reason).toBe("contract address");
  });
  it("keeps case for non-EVM addresses", () => {
    expect(searchRegistry(reg, "AbCdEfGhIjKlMnOpQrStUvWxYz123456789abcdef")[0].asset.id).toBe("fake-btc");
    expect(searchRegistry(reg, "abcdefghijklmnopqrstuvwxyz123456789abcdef")).toEqual([]);
  });
  it("normalizeAddress and looksLikeAddress", () => {
    expect(normalizeAddress("0xAbC0000000000000000000000000000000000001")).toBe("0xabc0000000000000000000000000000000000001");
    expect(normalizeAddress("SoLaNa")).toBe("SoLaNa");
    expect(looksLikeAddress("bitcoin")).toBe(false);
    expect(looksLikeAddress("0x2260fac5")).toBe(true);
  });
  it("returns nothing for empty query", () => expect(searchRegistry(reg, "  ")).toEqual([]));
});

describe("provider health", () => {
  it("classifies", () => {
    expect(classifyHealth(undefined)).toBe("not checked");
    expect(classifyHealth(ok(300))).toBe("healthy");
    expect(classifyHealth(ok(4000))).toBe("slow");
    expect(classifyHealth({ id: "x", at: 1, ok: false, status: 429, ms: 100 })).toBe("rate-limited");
    expect(classifyHealth({ id: "x", at: 1, ok: false, status: null, ms: null })).toBe("down");
  });
  it("summarises history", () => {
    let h: PingResult[] = [];
    h = appendPing(h, ok(100, 10)); h = appendPing(h, { id: "x", at: 20, ok: false, status: 500, ms: 50 }); h = appendPing(h, ok(300, 30));
    const s = summarize(h);
    expect(s.checks).toBe(3); expect(s.errors).toBe(1); expect(s.medianMs).toBe(100); expect(s.lastOkAt).toBe(30);
    expect(summarize([]).errorRate).toBeNull();
  });
  it("caps history length", () => {
    let h: PingResult[] = [];
    for (let i = 0; i < 50; i++) h = appendPing(h, ok(1, i));
    expect(h.length).toBe(30);
  });
  it("ageLabel", () => { expect(ageLabel(null, 5)).toBe("never"); expect(ageLabel(0, 30_000)).toBe("30s ago"); });
});

describe("profile", () => {
  const raw = { id: "bitcoin", name: "Bitcoin", symbol: "btc", market_cap_rank: 1, description: { en: "<b>Hi</b> &amp; bye" }, platforms: { "": "", ethereum: "0xabc" },
    market_data: { current_price: { usd: 100 }, market_cap: { usd: 5 }, total_volume: { usd: 3 }, circulating_supply: 10 }, links: { homepage: ["https://bitcoin.org"] } };
  it("normalises provider data and never invents missing fields", () => {
    const v = toProfileView(raw)!;
    expect(v.priceUsd).toBe(100); expect(v.fdvUsd).toBeNull(); expect(v.supply.max).toBeNull();
    expect(v.platforms).toEqual([{ network: "ethereum", address: "0xabc" }]);
    expect(v.description).toBe("Hi & bye");
    expect(toProfileView(null)).toBeNull(); expect(toProfileView({})).toBeNull();
  });
  it("sections are honest", () => {
    const v = toProfileView(raw);
    const s = profileSections({ profile: v, priceHistoryPoints: 0, poolCount: null, poolsTried: false });
    expect(s).toHaveLength(16);
    const by = (t: string) => s.find((x) => x.title === t)!;
    expect(by("Overview").status).toBe("available");
    expect(by("Price history").status).toBe("unavailable");
    expect(by("Holder distribution").status).toBe("unavailable");
    expect(by("News").status).toBe("unavailable");
    const none = profileSections({ profile: null, priceHistoryPoints: 0, poolCount: null, poolsTried: true });
    expect(none.find((x) => x.title === "Overview")!.status).toBe("unavailable");
    expect(none.find((x) => x.title === "Overview")!.source).toBe("none");
  });
  it("parses history one point per day, skips junk", () => {
    const d = 86400000;
    const p = parseHistory({ prices: [[d, 1], [d + 5, 2], [2 * d, 3], ["x", 1], [3 * d, null]] });
    expect(p).toEqual([{ time: 86400, value: 2 }, { time: 172800, value: 3 }]);
    expect(parseHistory({})).toEqual([]);
  });
  it("parses pools and network map", () => {
    expect(parsePools({ data: [{ attributes: { address: "0x1", name: "A / B", reserve_in_usd: "10.5", volume_usd: { h24: "3" } }, relationships: { dex: { data: { id: "uni" } } } }, {}] })).toEqual([{ address: "0x1", name: "A / B", dex: "uni", liquidityUsd: 10.5, volume24hUsd: 3, createdAt: null }]);
    expect(networkMap({ data: [{ id: "eth", attributes: { coingecko_asset_platform_id: "ethereum" } }, { id: "x", attributes: {} }] })).toEqual({ ethereum: "eth" });
    expect(plainText("<p>a</p>  b")).toBe("a b");
  });
});

describe("router", () => {
  it("parses hashes", () => {
    // The landing page is the project dashboard; the chart terminal is one click away at #/terminal.
    expect(parseRoute("")).toEqual({ view: "dashboard" });
    expect(parseRoute("#/terminal")).toEqual({ view: "terminal" });
    expect(parseRoute("#/assets")).toEqual({ view: "assets" });
    expect(parseRoute("#/coverage")).toEqual({ view: "coverage" });
    expect(parseRoute("#/asset/wrapped-bitcoin")).toEqual({ view: "asset", id: "wrapped-bitcoin" });
    expect(parseRoute("#/asset/")).toEqual({ view: "assets" });
  });
});
