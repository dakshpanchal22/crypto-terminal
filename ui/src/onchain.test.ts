import { describe, expect, it } from "vitest";
import { GAS_SWAP, GAS_TRANSFER, VB_TYPICAL, btcNetworkSummary, gasCostEth, missingSources, parseFeeTiers, parseGasPriceGwei, parseHashrateEhs, parseMempool, parseNextBlock, txCostSat, txCostUsd } from "./onchain";

describe("bitcoin network", () => {
  it("reads fee tiers and refuses a partial answer", () => {
    expect(parseFeeTiers({ fastestFee: 12, halfHourFee: 8, hourFee: 5, economyFee: 2 })).toEqual({ fastest: 12, halfHour: 8, hour: 5, economy: 2 });
    expect(parseFeeTiers({ fastestFee: 12 })).toBeNull();
  });
  it("converts the mempool snapshot to MB and BTC", () => {
    const m = parseMempool({ count: 82289, vsize: 34138142, total_fee: 6320339 });
    expect(m.count).toBe(82289);
    expect(m.vsizeMb).toBeCloseTo(34.14, 2);
    expect(m.feeBtc).toBeCloseTo(0.06320339, 8);
  });
  it("takes the newest hashrate and converts to EH/s", () => {
    const ehs = parseHashrateEhs({ hashrates: [{ avgHashrate: 1e20 }, { avgHashrate: 1.02e21 }] });
    expect(ehs).toBeCloseTo(1020, 6);
    expect(parseHashrateEhs({})).toBeNull();
  });
  it("prices a transaction from its size and the fee rate", () => {
    expect(txCostSat(VB_TYPICAL, 12)).toBe(3000);
    expect(txCostUsd(VB_TYPICAL, 12, 50_000)).toBeCloseTo((3000 / 1e8) * 50_000, 8);
    expect(txCostUsd(VB_TYPICAL, 12, null)).toBeNull();
    expect(txCostSat(0, 12)).toBeNull();
  });
  it("summarises without inventing missing fields", () => {
    const rows = btcNetworkSummary({ height: 979464, mempoolTx: 1000, mempoolVsizeMb: 34.1, mempoolFeeBtc: 0.063, fees: { fastest: 1, halfHour: 1, hour: 1, economy: 1 }, hashrateEhs: 1018.8, nextBlock: null, error: null }, 50_000);
    const labels = rows.map((r) => r.label);
    expect(labels).toContain("block height");
    expect(labels).toContain("lowest API tier");
    expect(labels).not.toContain("next block fee");
    expect(labels).not.toContain("API tier floor");
    const bare = btcNetworkSummary({ height: null, mempoolTx: null, mempoolVsizeMb: null, mempoolFeeBtc: null, fees: null, hashrateEhs: null, nextBlock: null, error: "down" }, null);
    expect(bare).toEqual([]);
  });
});

describe("ethereum gas", () => {
  it("parses eth_gasPrice hex into gwei", () => {
    // 0x310f03e0 wei = 0.823 gwei
    expect(parseGasPriceGwei({ result: "0x310f03e0" })).toBeCloseTo(0.823, 3);
    expect(parseGasPriceGwei({ result: "nope" })).toBeNull();
    expect(parseGasPriceGwei({})).toBeNull();
  });
  it("prices a transfer and a swap at that gas price", () => {
    expect(gasCostEth(20, GAS_TRANSFER)).toBeCloseTo(0.00042, 8);
    expect(gasCostEth(20, GAS_SWAP)).toBeCloseTo(0.003, 8);
    expect(gasCostEth(null, GAS_TRANSFER)).toBeNull();
  });
});

describe("missingSources", () => {
  const full: any = { height: 900000, mempoolTx: 12000, mempoolVsizeMb: 30, mempoolFeeBtc: 1.2, fees: { fastest: 5, halfHour: 4, hour: 3, economy: 1 }, hashrateEhs: 800, nextBlock: null, error: null };
  const gas = { gwei: 12, error: null };
  const prices = { btc: 50000, eth: 3000 };

  it("says nothing when every source answered", () => {
    expect(missingSources(full, gas, prices)).toEqual([]);
  });

  it("names the facts a partial mempool.space answer left out instead of leaving bare dashes", () => {
    const lines = missingSources({ ...full, height: null, hashrateEhs: null }, gas, prices);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("answered without block height, hashrate");
    expect(lines[0]).toContain("blank rather than estimated");
  });

  it("calls a dead mempool.space a dead source and names the gas node and OKX separately", () => {
    const dead: any = { height: null, mempoolTx: null, mempoolVsizeMb: null, mempoolFeeBtc: null, fees: null, hashrateEhs: null, error: null };
    const lines = missingSources(dead, { gwei: null, error: "http 429" }, { btc: null, eth: null });
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("mempool.space did not answer");
    expect(lines[1]).toContain("http 429");
    expect(lines[2]).toContain("no USD price for BTC or ETH");
    const partial = missingSources(dead, gas, { btc: null, eth: 3000 });
    expect(partial).toHaveLength(2);
    expect(partial[1]).toContain("without a BTC price");
  });

  it("reads the next block's own median fee, which survives the tier endpoint's floor", () => {
    // The real shape from mempool.space: feeRange is per-band and ascending, so the top fee is the last entry.
    const nb = parseNextBlock([{ blockSize: 1924973, blockVSize: 997985.75, nTx: 5322, totalFees: 927585, medianFee: 0.2020624719772829, feeRange: [0.1996, 0.2000, 0.2005, 0.2009, 0.2022, 1.2054, 803.65] }]);
    expect(nb!.medianFee).toBeCloseTo(0.202, 3);
    expect(nb!.nTx).toBe(5322);
    expect(nb!.feeHigh).toBeCloseTo(803.65, 2);
    expect(nb!.vsizeMb).toBeCloseTo(0.998, 3);
    expect(parseNextBlock(null)).toBeNull();
    expect(parseNextBlock([])).toBeNull();
  });
});
