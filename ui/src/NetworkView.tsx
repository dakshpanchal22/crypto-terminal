// Network view: what the Bitcoin and Ethereum chains say right now, and what a transaction costs at those rates.
// Free public endpoints only, read by this browser: mempool.space for Bitcoin, a public JSON-RPC for Ethereum gas,
// and OKX tickers for the two prices used to put the costs in dollars.
import { useEffect, useMemo, useState } from "react";
import { GAS_SWAP, GAS_TRANSFER, VB_TYPICAL, btcNetworkSummary, gasCostEth, parseFeeTiers, parseGasPriceGwei, parseHashrateEhs, parseMempool, txCostSat, txCostUsd, type BtcNetwork } from "./onchain";
import { parseOkxSpot } from "./spotVenues";

const ETH_RPC = "https://ethereum-rpc.publicnode.com";
const px = (v: number | null) => (v === null ? "-" : v >= 1 ? `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${v.toFixed(4)}`);
const small = (v: number | null) => (v === null ? "-" : v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`);

async function getJson(url: string, ms = 8000): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`http ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function getGasPrice(): Promise<{ gwei: number | null; error: string | null }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(ETH_RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_gasPrice", params: [] }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`http ${r.status}`);
    return { gwei: parseGasPriceGwei(await r.json()), error: null };
  } catch (e) {
    return { gwei: null, error: String((e as Error)?.message ?? e).slice(0, 60) };
  } finally { clearTimeout(t); }
}

export function NetworkView() {
  const [btc, setBtc] = useState<BtcNetwork | null>(null);
  const [gas, setGas] = useState<{ gwei: number | null; error: string | null } | null>(null);
  const [btcUsd, setBtcUsd] = useState<number | null>(null);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  const [when, setWhen] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let dead = false;
    const load = async () => {
      const [height, fees, mempool, hashrate, gasNow, btcTick, ethTick] = await Promise.all([
        getJson("https://mempool.space/api/blocks/tip/height").catch(() => null),
        getJson("https://mempool.space/api/v1/fees/recommended").catch(() => null),
        getJson("https://mempool.space/api/mempool").catch(() => null),
        getJson("https://mempool.space/api/v1/mining/hashrate/3d").catch(() => null),
        getGasPrice(),
        getJson("https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT").catch(() => null),
        getJson("https://www.okx.com/api/v5/market/ticker?instId=ETH-USDT").catch(() => null),
      ]);
      if (dead) return;
      const h = Number(height);
      const mem = parseMempool(mempool ?? {});
      setBtc({
        height: Number.isFinite(h) && h > 0 ? h : null,
        mempoolTx: mem.count,
        mempoolVsizeMb: mem.vsizeMb,
        mempoolFeeBtc: mem.feeBtc,
        fees: parseFeeTiers(fees ?? {}),
        hashrateEhs: parseHashrateEhs(hashrate ?? {}),
        error: fees || mempool ? null : "mempool.space did not answer",
      });
      setGas(gasNow);
      setBtcUsd(parseOkxSpot(btcTick ?? {}, "BTC").last);
      setEthUsd(parseOkxSpot(ethTick ?? {}, "ETH").last);
      setWhen(Date.now());
      setBusy(false);
    };
    load();
    const t = window.setInterval(load, 30_000);
    return () => { dead = true; window.clearInterval(t); };
  }, []);

  const summary = useMemo(() => (btc ? btcNetworkSummary(btc, btcUsd) : []), [btc, btcUsd]);
  const tiers = btc?.fees ? [
    { name: "next block", rate: btc.fees.fastest },
    { name: "half hour", rate: btc.fees.halfHour },
    { name: "an hour", rate: btc.fees.hour },
    { name: "economy", rate: btc.fees.economy },
  ] : [];

  return (
    <div className="page">
      <div className="panel">
        <h3>Network <small>on-chain, read from public nodes</small></h3>
        <p className="dim small">
          Bitcoin numbers come from mempool.space, Ethereum gas from a public JSON-RPC node's eth_gasPrice, prices from OKX tickers.
          No keys, no paid provider, refreshed every 30s{when ? `, last read ${new Date(when).toLocaleTimeString()}` : ""}.
        </p>
        {busy && !btc && <div className="dim">Reading the chains...</div>}
        {btc?.error && <div className="warn">{btc.error}</div>}
        {summary.length > 0 && (
          <>
            <h4>Bitcoin</h4>
            <table className="small"><tbody>
              {summary.map((r) => <tr key={r.label}><td className="dim">{r.label}</td><td>{r.value}</td></tr>)}
            </tbody></table>
          </>
        )}
        {tiers.length > 0 && (
          <>
            <p className="small dim">Cost of a typical {VB_TYPICAL} vB transaction at each fee tier. The size is an assumption about a one-input, two-output payment; a wallet with many inputs costs more.</p>
            <table className="small">
              <thead><tr><th>tier</th><th>sat/vB</th><th>fee (sat)</th><th>fee (USD)</th></tr></thead>
              <tbody>
                {tiers.map((t) => (
                  <tr key={t.name}>
                    <td>{t.name}</td>
                    <td>{t.rate}</td>
                    <td>{txCostSat(VB_TYPICAL, t.rate)?.toLocaleString("en-US") ?? "-"}</td>
                    <td>{small(txCostUsd(VB_TYPICAL, t.rate, btcUsd))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <h4>Ethereum</h4>
        {gas?.error && <div className="warn">Gas price unavailable: {gas.error}</div>}
        {gas?.gwei !== null && gas?.gwei !== undefined && (
          <>
            <div className="small">Gas price now: <b>{gas.gwei.toFixed(3)} gwei</b>{ethUsd !== null ? ` (ETH ${px(ethUsd)})` : ""}</div>
            <table className="small">
              <thead><tr><th>transaction</th><th>gas limit</th><th>cost (ETH)</th><th>cost (USD)</th></tr></thead>
              <tbody>
                {[{ name: "plain transfer", limit: GAS_TRANSFER }, { name: "token swap", limit: GAS_SWAP }].map((t) => {
                  const eth = gasCostEth(gas.gwei, t.limit);
                  return (
                    <tr key={t.name}>
                      <td>{t.name}</td>
                      <td className="dim">{t.limit.toLocaleString("en-US")}</td>
                      <td>{eth === null ? "-" : eth.toFixed(6)}</td>
                      <td>{eth === null || ethUsd === null ? "-" : small(eth * ethUsd)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="small dim">eth_gasPrice is the node's suggested price, not a priority-fee estimate, and the gas limits are the usual figures for those two transactions, not a quote from a specific wallet.</p>
          </>
        )}
      </div>
    </div>
  );
        }
