// Wallet and transaction lookup, read-only, from two free public explorers that answer browser requests:
//   Ethereum mainnet: Blockscout (eth.blockscout.com)   Bitcoin: mempool.space
// Other chains are not covered. No labels, no risk scores, no ownership claims.

export type Query =
  | { kind: "evm-address"; value: string }
  | { kind: "evm-tx"; value: string }
  | { kind: "btc-address"; value: string }
  | { kind: "btc-tx"; value: string }
  | { kind: "unknown"; value: string };

const BTC_ADDR = /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/;

export function classifyQuery(raw: string): Query {
  const v = raw.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(v)) return { kind: "evm-address", value: v };
  if (/^0x[0-9a-fA-F]{64}$/.test(v)) return { kind: "evm-tx", value: v };
  if (/^[0-9a-fA-F]{64}$/.test(v)) return { kind: "btc-tx", value: v.toLowerCase() };
  if (BTC_ADDR.test(v)) return { kind: "btc-address", value: v };
  return { kind: "unknown", value: v };
}

export const BS = "https://eth.blockscout.com/api/v2";
export const MP = "https://mempool.space/api";

/** Integer string in smallest units to a decimal string, exact (BigInt), trimmed to maxDp places. */
export function fromUnits(s: unknown, decimals: number, maxDp = 6): string {
  if (typeof s !== "string" || !/^-?\d+$/.test(s)) return "n/a";
  const neg = s.startsWith("-"); const d = BigInt(neg ? s.slice(1) : s);
  const base = 10n ** BigInt(decimals);
  const whole = d / base; let frac = (d % base).toString().padStart(decimals, "0").slice(0, maxDp).replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
}

const str = (x: unknown): string | null => (typeof x === "string" ? x : null);
const numOrNull = (x: unknown): number | null => { const n = typeof x === "string" ? Number(x) : (x as number); return typeof n === "number" && Number.isFinite(n) ? n : null; };

export interface EvmAddress { address: string; balanceWei: string | null; ens: string | null; isContract: boolean; verified: boolean; usdPrice: number | null; txCount: number | null; transferCount: number | null }
export function parseEvmAddress(a: any, counters: any): EvmAddress | null {
  if (!a || typeof a !== "object" || typeof a.hash !== "string") return null;
  return { address: a.hash, balanceWei: str(a.coin_balance), ens: str(a.ens_domain_name), isContract: a.is_contract === true, verified: a.is_verified === true, usdPrice: numOrNull(a.exchange_rate), txCount: numOrNull(counters?.transactions_count), transferCount: numOrNull(counters?.token_transfers_count) };
}

export interface EvmTx { hash: string; time: string | null; from: string | null; to: string | null; valueWei: string | null; feeWei: string | null; status: string | null; method: string | null; block: number | null }
export function parseEvmTx(t: any): EvmTx | null {
  if (!t || typeof t.hash !== "string") return null;
  return { hash: t.hash, time: str(t.timestamp), from: str(t.from?.hash), to: str(t.to?.hash), valueWei: str(t.value), feeWei: str(t.fee?.value), status: str(t.status), method: str(t.method), block: numOrNull(t.block_number) };
}
export const parseEvmTxList = (j: any): EvmTx[] => (Array.isArray(j?.items) ? j.items.map(parseEvmTx).filter((x: EvmTx | null): x is EvmTx => x !== null) : []);

export interface TokenHolding { symbol: string; name: string; type: string; amount: number; usd: number | null; volume24h: number | null }
/** Tokens with less than this much 24h trading volume (USD, as reported by Blockscout) are treated as too thin to value. */
export const MIN_TOKEN_VOLUME = 1000;
/** Top holdings by USD value. Busy wallets hold thousands of airdropped spam tokens, and some have a quoted price from a tiny market that makes the value meaningless.
 *  So only ERC-20s with a price AND at least MIN_TOKEN_VOLUME of 24h volume are valued. The rest are only counted. */
export function topTokens(j: any, n = 10): { total: number; priced: TokenHolding[]; thin: number } {
  const rows = Array.isArray(j) ? j : [];
  const priced: TokenHolding[] = []; let thin = 0;
  for (const r of rows) {
    const t = r?.token; if (!t || t.type !== "ERC-20") continue;
    const dec = Number(t.decimals); const raw = typeof r.value === "string" && /^\d+$/.test(r.value) ? r.value : null;
    if (raw === null || !Number.isFinite(dec)) continue;
    const amount = Number(raw) / 10 ** dec; const rate = numOrNull(t.exchange_rate);
    if (rate !== null && rate > 0 && amount > 0) {
      const vol = numOrNull(t.volume_24h);
      if (vol === null || vol < MIN_TOKEN_VOLUME) { thin++; continue; }
      priced.push({ symbol: String(t.symbol ?? "?").slice(0, 12), name: String(t.name ?? "").slice(0, 40), type: t.type, amount, usd: amount * rate, volume24h: vol });
    }
  }
  priced.sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
  return { total: rows.length, priced: priced.slice(0, n), thin };
}

export interface BtcAddress { address: string; balanceSats: number; received: number; txCount: number; unconfirmedTx: number }
export function parseBtcAddress(j: any): BtcAddress | null {
  const c = j?.chain_stats, m = j?.mempool_stats;
  if (!c || typeof j.address !== "string") return null;
  const f = Number(c.funded_txo_sum), s = Number(c.spent_txo_sum);
  if (!Number.isFinite(f) || !Number.isFinite(s)) return null;
  return { address: j.address, balanceSats: f - s, received: f, txCount: Number(c.tx_count) || 0, unconfirmedTx: Number(m?.tx_count) || 0 };
}

export interface BtcTx { txid: string; confirmed: boolean; height: number | null; time: number | null; fee: number | null; size: number | null; inputs: number; outputs: number; totalOut: number; net?: number }
/** net = sats received by `addr` minus sats spent from `addr` in this transaction. */
export function parseBtcTx(t: any, addr?: string): BtcTx | null {
  if (!t || typeof t.txid !== "string") return null;
  const vin = Array.isArray(t.vin) ? t.vin : [], vout = Array.isArray(t.vout) ? t.vout : [];
  const out = vout.reduce((a: number, o: any) => a + (Number(o?.value) || 0), 0);
  const r: BtcTx = { txid: t.txid, confirmed: t.status?.confirmed === true, height: numOrNull(t.status?.block_height), time: numOrNull(t.status?.block_time), fee: numOrNull(t.fee), size: numOrNull(t.size), inputs: vin.length, outputs: vout.length, totalOut: out };
  if (addr) {
    const got = vout.filter((o: any) => o?.scriptpubkey_address === addr).reduce((a: number, o: any) => a + (Number(o.value) || 0), 0);
    const spent = vin.filter((i: any) => i?.prevout?.scriptpubkey_address === addr).reduce((a: number, i: any) => a + (Number(i.prevout.value) || 0), 0);
    r.net = got - spent;
  }
  return r;
}
export const parseBtcTxList = (j: any, addr: string): BtcTx[] => (Array.isArray(j) ? j.map((t) => parseBtcTx(t, addr)).filter((x): x is BtcTx => x !== null) : []);

/** Newest Bitcoin block from mempool.space's recent-blocks list: height, when it was mined, how many transactions. */
export interface BtcBlock { height: number; timestamp: number; txs: number; sizeMb: number }
export function parseBtcBlocks(j: any): BtcBlock | null {
  const b = Array.isArray(j) ? j[0] : null;
  if (!b) return null;
  const height = Number(b.height), timestamp = Number(b.timestamp), txs = Number(b.tx_count), size = Number(b.size);
  if (!Number.isFinite(height) || height <= 0 || !Number.isFinite(timestamp)) return null;
  return { height, timestamp, txs: Number.isFinite(txs) ? txs : 0, sizeMb: Number.isFinite(size) ? size / 1e6 : 0 };
}

/** Newest Ethereum block from Blockscout: height, when it was mined, transactions, and how full the block was. */
export interface EthBlock { height: number; timestamp: number; txs: number; gasUsedPct: number | null }
export function parseEthBlocks(j: any): EthBlock | null {
  const b = j && Array.isArray(j.items) ? j.items[0] : null;
  if (!b) return null;
  const height = Number(b.height);
  const ts = Date.parse(String(b.timestamp));
  if (!Number.isFinite(height) || height <= 0 || !Number.isFinite(ts)) return null;
  const txs = Number(b.transactions_count);
  const used = Number(b.gas_used), limit = Number(b.gas_limit);
  return {
    height,
    timestamp: Math.floor(ts / 1000),
    txs: Number.isFinite(txs) ? txs : 0,
    gasUsedPct: Number.isFinite(used) && Number.isFinite(limit) && limit > 0 ? (used / limit) * 100 : null,
  };
}
