// On-chain network state: what the chains themselves say right now, read from free public endpoints by this
// browser. Reachability measured 2026-12-10: mempool.space (blocks, fees, mempool, hashrate) and a public Ethereum
// JSON-RPC both answer. No keys, no paid provider, and nothing here is modelled: every number is a node's answer.

export interface FeeTiers { fastest: number; halfHour: number; hour: number; economy: number }

export interface NextBlock { medianFee: number | null; nTx: number | null; feeHigh: number | null; vsizeMb: number | null }

export interface BtcNetwork {
  height: number | null;
  mempoolTx: number | null;
  mempoolVsizeMb: number | null;
  mempoolFeeBtc: number | null;
  fees: FeeTiers | null;
  hashrateEhs: number | null;
  /** mempool.space's own projection for the block being mined, which is not the same thing as its recommended tiers. */
  nextBlock: NextBlock | null;
  error: string | null;
}

const num = (v: unknown): number | null => {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

/** mempool.space fee estimates, sat/vB. */
export function parseFeeTiers(j: any): FeeTiers | null {
  const f = { fastest: num(j?.fastestFee), halfHour: num(j?.halfHourFee), hour: num(j?.hourFee), economy: num(j?.economyFee) };
  if (f.fastest === null || f.halfHour === null || f.hour === null || f.economy === null) return null;
  return f as FeeTiers;
}

/** mempool.space mempool snapshot: transaction count, virtual size, and the total fee sitting in it. */
export function parseMempool(j: any): { count: number | null; vsizeMb: number | null; feeBtc: number | null } {
  const vsize = num(j?.vsize);
  const fee = num(j?.total_fee);
  return {
    count: num(j?.count),
    vsizeMb: vsize === null ? null : vsize / 1e6,
    // mempool.space reports total_fee in satoshis.
    feeBtc: fee === null ? null : fee / 1e8,
  };
}

/** The next block mempool.space projects: its median fee per vB, how many transactions it holds, and its top fee.
 *  This is measured from the mempool itself, so it survives the recommended-fees endpoint flooring every tier at
 *  one sat/vB: when the market is below that floor the tiers all read 1 while this still shows the real median. */
export function parseNextBlock(j: any): NextBlock | null {
  const b = Array.isArray(j) ? j[0] : null;
  if (!b) return null;
  const range = Array.isArray(b.feeRange) ? b.feeRange : [];
  const vsize = num(b.blockVSize);
  return {
    medianFee: num(b.medianFee),
    nTx: num(b.nTx),
    feeHigh: range.length ? num(range[range.length - 1]) : null,
    vsizeMb: vsize === null ? null : vsize / 1e6,
  };
}

/** Newest average hashrate from mempool.space, converted to EH/s. */
export function parseHashrateEhs(j: any): number | null {
  const rows = Array.isArray(j?.hashrates) ? j.hashrates : [];
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  const h = num(last?.avgHashrate);
  return h === null ? null : h / 1e18;
}

/** What a transaction of this size costs at this fee rate. Plain multiplication, no estimate of input count. */
export function txCostSat(vsize: number, satPerVb: number): number | null {
  if (!(vsize > 0) || !(satPerVb >= 0)) return null;
  return vsize * satPerVb;
}

/** The same cost in dollars, using a BTC price that the caller got from a live ticker. */
export function txCostUsd(vsize: number, satPerVb: number, btcUsd: number | null): number | null {
  const sats = txCostSat(vsize, satPerVb);
  if (sats === null || !(btcUsd && btcUsd > 0)) return null;
  return (sats / 1e8) * btcUsd;
}

/** eth_gasPrice returns wei as a hex string; this converts it to gwei without losing the integer. */
export function parseGasPriceGwei(j: any): number | null {
  const hex = j?.result;
  if (typeof hex !== "string" || !/^0x[0-9a-f]+$/i.test(hex)) return null;
  const wei = Number.parseInt(hex, 16);
  if (!Number.isFinite(wei)) return null;
  return wei / 1e9;
}

/** Cost of a transaction with this gas limit at this gas price, in ETH. */
export function gasCostEth(gwei: number | null, gasLimit: number): number | null {
  if (gwei === null || !(gwei >= 0) || !(gasLimit > 0)) return null;
  return (gwei * 1e-9) * gasLimit;
}

/** Gas limits for the two transactions most people actually send, so the panel can price them. */
export const GAS_TRANSFER = 21_000;
export const GAS_SWAP = 150_000;
/** A plain one-input, two-output Bitcoin transaction is about 250 vB; a batch payout is far larger. */
export const VB_TYPICAL = 250;

export function btcNetworkSummary(n: BtcNetwork, btcUsd: number | null): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  if (n.height !== null) out.push({ label: "block height", value: n.height.toLocaleString("en-US") });
  if (n.mempoolTx !== null) out.push({ label: "mempool", value: `${n.mempoolTx.toLocaleString("en-US")} txs${n.mempoolVsizeMb !== null ? `, ${n.mempoolVsizeMb.toFixed(1)} MvB` : ""}` });
  if (n.mempoolFeeBtc !== null) out.push({ label: "fees waiting", value: `${n.mempoolFeeBtc.toFixed(3)} BTC` });
  if (n.hashrateEhs !== null) out.push({ label: "hashrate", value: `${n.hashrateEhs.toFixed(1)} EH/s` });
  if (n.fees) {
    // The lowest number the endpoint returned, which is not always its fastest tier: on a quiet market all four come
    // back at the 1 sat/vB floor, and on a busy one the fastest is the highest of the four. Calling the fastest tier a
    // "floor" was wrong about its own number, so this prints the actual minimum and says what it is.
    const lowest = Math.min(n.fees.fastest, n.fees.halfHour, n.fees.hour, n.fees.economy);
    const cost = txCostUsd(VB_TYPICAL, lowest, btcUsd);
    out.push({ label: "lowest API tier", value: `${lowest} sat/vB${cost !== null ? ` (${cost < 0.01 ? "<$0.01" : "$" + cost.toFixed(2)} for ${VB_TYPICAL} vB)` : ""}` });
  }
  return out;
}

/** Which on-chain sources did not answer on this read, named one by one. A partial read must not look complete:
 *  a silent source leaves rows that read "-", and a dash with no explanation is the same silence this is here to fix. */
export function missingSources(
  n: BtcNetwork,
  gas: { gwei: number | null; error: string | null },
  prices: { btc: number | null; eth: number | null },
): string[] {
  const out: string[] = [];
  const missing: string[] = [];
  if (n.height === null) missing.push("block height");
  if (n.mempoolTx === null) missing.push("mempool");
  if (n.fees === null) missing.push("fee tiers");
  if (n.hashrateEhs === null) missing.push("hashrate");
  if (missing.length === 4) out.push("mempool.space did not answer, so every Bitcoin row below is blank rather than estimated.");
  else if (missing.length) out.push(`mempool.space answered without ${missing.join(", ")}, so those rows are blank rather than estimated.`);
  if (gas.gwei === null) out.push(gas.error && gas.error !== "no answer"
    ? `the Ethereum gas node did not answer (${gas.error}), so gas is blank rather than a guess.`
    : "the Ethereum gas node did not answer, so gas is blank rather than a guess.");
  const noBtc = prices.btc === null;
  const noEth = prices.eth === null;
  if (noBtc && noEth) out.push("OKX did not answer, so there is no USD price for BTC or ETH and no dollar cost for a transaction.");
  else if (noBtc || noEth) out.push(`OKX answered without a ${noBtc ? "BTC" : "ETH"} price.`);
  return out;
}
