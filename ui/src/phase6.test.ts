import { describe, expect, it } from "vitest";
import { classifyQuery, fromUnits, parseEvmAddress, parseEvmTx, parseEvmTxList, topTokens, parseBtcAddress, parseBtcTx, parseBtcTxList } from "./wallet";
import { parseRoute } from "./router";

describe("wallet query classification", () => {
  it("tells apart address and tx kinds", () => {
    expect(classifyQuery(" 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 ").kind).toBe("evm-address");
    expect(classifyQuery("0x" + "ab".repeat(32)).kind).toBe("evm-tx");
    expect(classifyQuery("AB".repeat(32))).toEqual({ kind: "btc-tx", value: "ab".repeat(32) });
    expect(classifyQuery("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh").kind).toBe("btc-address");
    expect(classifyQuery("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa").kind).toBe("btc-address");
  });
  it("rejects junk instead of guessing", () => {
    for (const x of ["", "hello", "0x123", "0x" + "z".repeat(40), "bc1", "BTCUSDT", "0" + "a".repeat(39)]) expect(classifyQuery(x).kind).toBe("unknown");
  });
  it("routes", () => { expect(parseRoute("#/wallet")).toEqual({ view: "wallet" }); });
});

describe("amount formatting", () => {
  it("formats wei exactly without float error", () => {
    expect(fromUnits("5836646564042253784", 18, 6)).toBe("5.836646");
    expect(fromUnits("1000000000000000000", 18)).toBe("1");
    expect(fromUnits("123456789012345678901234567890", 18, 4)).toBe("123,456,789,012.3456");
    expect(fromUnits("0", 18)).toBe("0");
    expect(fromUnits("-1500000000000000000", 18)).toBe("-1.5");
    expect(fromUnits("1", 18, 6)).toBe("0");
    expect(fromUnits(null, 18)).toBe("n/a"); expect(fromUnits("1.5", 18)).toBe("n/a");
  });
});

describe("ethereum parsing", () => {
  it("parses address and counters, tolerates missing parts", () => {
    const a = parseEvmAddress({ hash: "0xabc", coin_balance: "10", ens_domain_name: "v.eth", is_contract: true, is_verified: false, exchange_rate: "1414.17" }, { transactions_count: "78569", token_transfers_count: "3" })!;
    expect(a.ens).toBe("v.eth"); expect(a.txCount).toBe(78569); expect(a.usdPrice).toBeCloseTo(1414.17); expect(a.isContract).toBe(true);
    expect(parseEvmAddress({ hash: "0x1" }, null)!.txCount).toBeNull();
    expect(parseEvmAddress(null, null)).toBeNull(); expect(parseEvmAddress({}, null)).toBeNull();
  });
  it("parses transactions", () => {
    const t = parseEvmTx({ hash: "0xh", timestamp: "2026-12-08T14:49:47.000000Z", value: "10", status: "ok", method: null, fee: { value: "5" }, block_number: 7, from: { hash: "0xf" }, to: null })!;
    expect(t.to).toBeNull(); expect(t.feeWei).toBe("5"); expect(t.block).toBe(7);
    expect(parseEvmTxList({ items: [{ hash: "0x1" }, null, {}] }).length).toBe(1); expect(parseEvmTxList(null)).toEqual([]);
  });
  it("lists only priced ERC-20 holdings, biggest first, and counts all records", () => {
    const r = (sym: string, value: string, rate: string | null, type = "ERC-20", decimals = "18", vol: string | null = "5000") => ({ token: { symbol: sym, name: sym, type, decimals, exchange_rate: rate, volume_24h: vol }, value });
    const out = topTokens([r("A", "2000000000000000000", "10"), r("B", "1000000000000000000", "100"), r("SPAM", "999000000000000000000000", null), r("NFT", "1", "5", "ERC-721"), r("Z", "0", "5"), r("BAD", "x", "5"), r("THIN", "10000000000000000000000000", "30", "ERC-20", "18", "43.2"), r("NOVOL", "10000000000000000000", "30", "ERC-20", "18", null)], 10);
    expect(out.total).toBe(8); expect(out.thin).toBe(2); expect(out.priced.map((t) => t.symbol)).toEqual(["B", "A"]); expect(out.priced[0].usd).toBeCloseTo(100);
    expect(topTokens(null).total).toBe(0);
  });
});

describe("bitcoin parsing", () => {
  it("computes balance from funded minus spent", () => {
    const a = parseBtcAddress({ address: "bc1q", chain_stats: { funded_txo_sum: 1687003745, spent_txo_sum: 1287005839, tx_count: 1180 }, mempool_stats: { tx_count: 2 } })!;
    expect(a.balanceSats).toBe(399997906); expect(a.txCount).toBe(1180); expect(a.unconfirmedTx).toBe(2);
    expect(parseBtcAddress({ address: "x" })).toBeNull(); expect(parseBtcAddress({ address: "x", chain_stats: { funded_txo_sum: "a", spent_txo_sum: 1 } })).toBeNull();
  });
  it("computes net effect for the searched address", () => {
    const tx = { txid: "t1", fee: 500, size: 200, status: { confirmed: true, block_height: 9, block_time: 1700000000 },
      vin: [{ prevout: { scriptpubkey_address: "me", value: 10000 } }, { prevout: { scriptpubkey_address: "other", value: 5000 } }],
      vout: [{ scriptpubkey_address: "me", value: 3000 }, { scriptpubkey_address: "dest", value: 11500 }] };
    const r = parseBtcTx(tx, "me")!;
    expect(r.net).toBe(3000 - 10000); expect(r.totalOut).toBe(14500); expect(r.inputs).toBe(2); expect(r.confirmed).toBe(true);
    expect(parseBtcTx(tx)!.net).toBeUndefined();
    expect(parseBtcTx({ txid: "t2", status: { confirmed: false }, vin: [], vout: [] })!.time).toBeNull();
    expect(parseBtcTxList([tx, null, {}], "me").length).toBe(1); expect(parseBtcTxList("x", "me")).toEqual([]);
  });
});
