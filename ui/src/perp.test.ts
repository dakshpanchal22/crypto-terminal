import { describe, expect, it } from "vitest";
import { parseBitgetCandles, parseOkxCandles } from "./perp";

describe("OKX perp candles", () => {
  it("parses newest-first rows into ascending candles in seconds", () => {
    const j = { data: [
      ["1796838000000", "50700", "50800", "50600", "50750", "120", "120", "120", "1"],
      ["1796837100000", "50600", "50710", "50550", "50700", "100", "100", "100", "1"],
    ] };
    const c = parseOkxCandles(j);
    expect(c.length).toBe(2);
    expect(c[0].time).toBe(1796837100);
    expect(c[1].time).toBe(1796838000);
    expect(c[1].close).toBe(50750);
  });
  it("drops a row with a missing price rather than guessing", () => {
    const j = { data: [["1796838000000", "", "50800", "50600", "50750", "1", "1", "1", "1"]] };
    expect(parseOkxCandles(j)).toEqual([]);
  });
  it("survives an error body", () => {
    expect(parseOkxCandles({ code: "50011", data: [] })).toEqual([]);
    expect(parseOkxCandles(null)).toEqual([]);
  });
});

describe("Bitget perp candles", () => {
  it("parses the same shape and sorts ascending", () => {
    const j = { data: [
      ["1796838000000", "50700", "50800", "50600", "50750", "12.5", "600000"],
      ["1796837100000", "50600", "50710", "50550", "50700", "11.0", "550000"],
    ] };
    const c = parseBitgetCandles(j);
    expect(c.map((x) => x.time)).toEqual([1796837100, 1796838000]);
    expect(c[0].volume).toBe(11);
  });
});

describe("perp failure text", () => {
  it("says a venue did not answer instead of repeating the fetch error", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new TypeError("Failed to fetch"))) as any;
    try {
      const { fetchPerpCandles, fetchPerpTrades } = await import("./perp");
      const c = await fetchPerpCandles("BTC", "1m");
      expect(c.candles).toEqual([]);
      expect(c.errors).toEqual(["OKX did not answer", "Bitget did not answer"]);
      expect(c.errors.join(" ")).not.toContain("Failed to fetch");
      const t = await fetchPerpTrades("BTC");
      expect(t.errors.join(" ")).not.toContain("Failed to fetch");
    } finally { globalThis.fetch = realFetch; }
  });
});
