import { describe, expect, it } from "vitest";
import { parseBtcBlocks, parseEthBlocks } from "./wallet";

describe("latest block heads", () => {
  it("reads the newest Bitcoin block from mempool.space's list", () => {
    const b = parseBtcBlocks([
      { height: 979465, timestamp: 1796848107, tx_count: 3762, size: 1539776 },
      { height: 979464, timestamp: 1796847500, tx_count: 3000, size: 1400000 },
    ]);
    expect(b).toEqual({ height: 979465, timestamp: 1796848107, txs: 3762, sizeMb: 1.539776 });
  });
  it("refuses a Bitcoin answer with no block in it", () => {
    expect(parseBtcBlocks([])).toBeNull();
    expect(parseBtcBlocks({ error: "rate limited" })).toBeNull();
    expect(parseBtcBlocks([{ height: null, timestamp: null }])).toBeNull();
  });
  it("reads the newest Ethereum block and how full it was", () => {
    const e = parseEthBlocks({
      items: [{ height: 26595065, timestamp: "2026-12-09T20:38:23.000000Z", transactions_count: 242, gas_used: "20805083", gas_limit: "60000000" }],
    });
    expect(e?.height).toBe(26595065);
    expect(e?.txs).toBe(242);
    expect(e?.gasUsedPct).toBeCloseTo(34.675, 2);
    expect(new Date((e?.timestamp ?? 0) * 1000).toISOString()).toBe("2026-12-09T20:38:23.000Z");
  });
  it("leaves the fill percentage blank rather than inventing one", () => {
    const e = parseEthBlocks({ items: [{ height: 1, timestamp: "2026-12-09T20:38:23.000000Z", transactions_count: 1 }] });
    expect(e?.gasUsedPct).toBeNull();
    expect(parseEthBlocks({ items: [] })).toBeNull();
    expect(parseEthBlocks(null)).toBeNull();
  });
});
