// Network view: what the Bitcoin and Ethereum chains say right now, what a transaction costs at those rates, and how
// much value and volume sits on the chains themselves. Free public endpoints only, read by this browser:
// mempool.space for Bitcoin, a public JSON-RPC for Ethereum gas, DefiLlama for TVL / DEX volume / stablecoin supply,
// and OKX tickers for the prices used to put costs in dollars.
import { fmtDay } from "./format";
import { useEffect, useMemo, useState } from "react";

import { GAS_SWAP, GAS_TRANSFER, VB_TYPICAL, btcNetworkSummary, gasCostEth, missingSources, parseFeeTiers, parseGasPriceGwei, parseHashrateEhs, parseMempool, parseNextBlock, txCostSat, txCostUsd, type BtcNetwork } from "./onchain";
import { lendingProtocols, loadDefi as loadDefiSnapshot, type DefiSnapshot } from "./defi";
import { chainDexUrl, moveClass, parseChainDex, parseChainTvls, parseDexOverview, parseStablecoins, parseTvlHistory, pctText, usdCompact, type ChainDex, type ChainTvl, type DexVolume, type StableSupply, type TvlHistory } from "./defiLive";
import { parseOkxSpot } from "./spotVenues";
import { num0 } from "./format";
import { Fresh } from "./Fresh";
import { Reading } from "./states";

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
    return { gwei: null, error: "no answer" };
  } finally { clearTimeout(t); }
}

// DefiLlama's aggregates move over hours, not seconds, and its DEX overview is a few MB. Read it at most once every
// ten minutes and keep the answer in memory, so tabbing back to Network does not refetch it.
export interface DefiData {
  tvl: TvlHistory;
  chains: ChainTvl[];
  dex: DexVolume;
  stables: StableSupply;
  at: number;
  errors: string[];
}
const DEFI_TTL_MS = 10 * 60 * 1000;
let defiCache: DefiData | null = null;

async function loadDefi(): Promise<DefiData> {
  if (defiCache && Date.now() - defiCache.at < DEFI_TTL_MS) return defiCache;
  const errors: string[] = [];
  const grab = async (url: string, what: string): Promise<any> => {
    // Name the figure that is missing, not the browser's or the venue's error text: "no answer" is the fact a reader
    // can use, and a truncated exception message is not.
    try { return await getJson(url, 12_000); } catch { errors.push(`${what} did not answer`); return null; }
  };
  const [tvlFeed, chainFeed, dexFeed, stableFeed] = await Promise.all([
    grab("https://api.llama.fi/charts", "TVL history"),
    grab("https://api.llama.fi/v2/chains", "chain TVL"),
    grab("https://api.llama.fi/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=dailyVolume", "DEX volume"),
    grab("https://stablecoins.llama.fi/stablecoins?includePrices=false", "stablecoins"),
  ]);
  const data: DefiData = {
    tvl: parseTvlHistory(tvlFeed),
    chains: parseChainTvls(chainFeed),
    dex: parseDexOverview(dexFeed ?? {}, 6),
    stables: parseStablecoins(stableFeed ?? {}, 5),
    at: Date.now(),
    errors,
  };
  // Only cache a read that actually produced something; a failed feed is retried on the next load.
  if (!errors.length) defiCache = data;
  return data;
}

export function NetworkView() {
  const [btc, setBtc] = useState<BtcNetwork | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [gas, setGas] = useState<{ gwei: number | null; error: string | null } | null>(null);
  const [btcUsd, setBtcUsd] = useState<number | null>(null);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  const [when, setWhen] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [defi, setDefi] = useState<DefiData | null>(null);
  const [defiBusy, setDefiBusy] = useState(true);
  // A rejected read here used to leave "Reading DefiLlama..." on screen forever, which is the worst shape a failure
  // can take: it never resolves and never explains itself.
  const [defiErr, setDefiErr] = useState<string | null>(null);
  const [defiFailAt, setDefiFailAt] = useState<number | null>(null);
  const [chainDex, setChainDex] = useState<ChainDex[] | null>(null);
  const [chainDexBusy, setChainDexBusy] = useState(false);
  const [chainDexErr, setChainDexErr] = useState<string | null>(null);
  const [snap, setSnap] = useState<DefiSnapshot | null>(null);
  const [snapErr, setSnapErr] = useState<string | null>(null);
  const [snapNonce, setSnapNonce] = useState(0);

  useEffect(() => {
    let dead = false;
    const load = async () => {
      const [height, fees, blocks, mempool, hashrate, gasNow, btcTick, ethTick] = await Promise.all([
        getJson("https://mempool.space/api/blocks/tip/height").catch(() => null),
        getJson("https://mempool.space/api/v1/fees/recommended").catch(() => null),
        getJson("https://mempool.space/api/v1/fees/mempool-blocks").catch(() => null),
        getJson("https://mempool.space/api/mempool").catch(() => null),
        getJson("https://mempool.space/api/v1/mining/hashrate/3d").catch(() => null),
        getGasPrice(),
        getJson("https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT").catch(() => null),
        getJson("https://www.okx.com/api/v5/market/ticker?instId=ETH-USDT").catch(() => null),
      ]);
      if (dead) return;
      const h = Number(height);
      const mem = parseMempool(mempool ?? {});
      const next: BtcNetwork = {
        height: Number.isFinite(h) && h > 0 ? h : null,
        mempoolTx: mem.count,
        mempoolVsizeMb: mem.vsizeMb,
        mempoolFeeBtc: mem.feeBtc,
        fees: parseFeeTiers(fees ?? {}),
        hashrateEhs: parseHashrateEhs(hashrate ?? {}),
        nextBlock: parseNextBlock(blocks ?? null),
        error: null,
      };
      const btcPx = parseOkxSpot(btcTick ?? {}, "BTC").last;
      const ethPx = parseOkxSpot(ethTick ?? {}, "ETH").last;
      setBtc(next);
      setGas(gasNow);
      setBtcUsd(btcPx);
      setEthUsd(ethPx);
      setSources(missingSources(next, gasNow, { btc: btcPx, eth: ethPx }));
      // A read is only stamped as current when something actually landed; a total silence is a failed read.
      const anything = next.height !== null || next.mempoolTx !== null || next.fees !== null || next.hashrateEhs !== null || gasNow.gwei !== null || btcPx !== null || ethPx !== null;
      if (anything) { setWhen(Date.now()); setFailAt(null); } else { setFailAt(Date.now()); }
      setBusy(false);
    };
    // A whole-load failure used to leave the last good time looking current.
    load().catch(() => { if (!dead) { setFailAt(Date.now()); setBusy(false); } });
    const t = window.setInterval(load, 30_000);
    return () => { dead = true; window.clearInterval(t); };
  }, []);

  useEffect(() => {
    let dead = false;
    const load = async () => {
      try {
        const d = await loadDefi();
        if (dead) return;
        setDefi(d);
        setDefiErr(null);
        setDefiFailAt(null);
      } catch (e) {
        if (dead) return;
        setDefiErr("the request did not come back");
        setDefiFailAt(Date.now());
      } finally {
        if (!dead) setDefiBusy(false);
      }
    };
    load();
    const t = window.setInterval(load, 10 * 60 * 1000);
    return () => { dead = true; window.clearInterval(t); };
  }, []);

  const summary = useMemo(() => (btc ? btcNetworkSummary(btc, btcUsd) : []), [btc, btcUsd]);
  // The endpoint's own tier names are aspirations, not measurements, so each row says "tier" and the measured
  // next-block median sits on its own line above the table.
  const tiers = btc?.fees ? [
    { name: "fastest tier", rate: btc.fees.fastest },
    { name: "half-hour tier", rate: btc.fees.halfHour },
    { name: "hour tier", rate: btc.fees.hour },
    { name: "economy tier", rate: btc.fees.economy },
  ] : [];

  useEffect(() => {
    let dead = false;
    // The request's own error text is not shown: what a reader can use is that no snapshot came back.
    loadDefiSnapshot().then((d) => { if (!dead) setSnap(d); }).catch(() => { if (!dead) setSnapErr("the request did not come back"); });
    return () => { dead = true; };
  }, [snapNonce]);

  // Per-chain DEX volume costs about 1.5 MB across five chains, so it is a button rather than part of the first paint.
  const loadChainDex = async () => {
    if (!defi) return;
    setChainDexBusy(true); setChainDexErr(null);
    const names = defi.chains.slice(0, 5).map((c) => c.name);
    const rows = await Promise.all(names.map((n) => getJson(chainDexUrl(n)).then((j) => parseChainDex(n, j)).catch(() => null)));
    const failed = names.filter((_, i) => rows[i] === null);
    setChainDex(rows.filter((r): r is ChainDex => r !== null));
    setChainDexErr(failed.length ? failed.join(", ") : null);
    setChainDexBusy(false);
  };
  const chainDexTotal = useMemo(() => (chainDex ? chainDex.reduce((s, c) => s + (c.vol24h ?? 0), 0) : 0), [chainDex]);

  const chainTotal = useMemo(() => (defi ? defi.chains.reduce((s, c) => s + c.tvl, 0) : 0), [defi]);
  const topChains = useMemo(() => (defi ? defi.chains.slice(0, 8) : []), [defi]);
  const topSum = useMemo(() => topChains.reduce((s, c) => s + c.tvl, 0), [topChains]);
  const chainName = useMemo(() => (defi ? defi.chains.length : 0), [defi]);

  return (
    <div className="page">
      <div className="panel">
        <h3>Network <small>on-chain, read from public nodes</small></h3>
        <p className="dim small">
          Bitcoin numbers come from mempool.space, Ethereum gas from a public JSON-RPC node's eth_gasPrice, prices from OKX tickers.
          No keys, no paid provider.
        </p>
        <Fresh at={when} every="30 s" failedAt={failAt} />
        {busy && !btc && <div className="dim">Reading the chains...</div>}
        {sources.map((line) => <div key={line} className="warn">{line}</div>)}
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
            <p className="small dim">Cost of a typical {VB_TYPICAL} vB transaction at each tier the recommended-fees endpoint returns. The size is an assumption about a one-input, two-output payment; a wallet with many inputs costs more.</p>
            {/* Four identical rows read as a table that failed to load. They are not: mempool.space's recommended-fees
                endpoint stops at 1 sat/vB, so below that floor every tier comes back the same. Its projection for the
                block being mined is measured from the mempool and does discriminate, so that is printed next to it. */}
            {btc?.nextBlock && btc.nextBlock.medianFee !== null && (() => {
              const nb = btc.nextBlock;
              const flat = tiers.length > 1 && tiers.every((t) => t.rate === tiers[0].rate);
              const med = nb.medianFee!;
              const medText = med < 1 ? med.toFixed(2) : med.toFixed(1);
              return (
                <p className="small dim">
                  Measured from the mempool, not from the tier table: mempool.space projects the next block at a median of{" "}
                  <b>{medText} sat/vB</b> across {num0(nb.nTx)} transactions{nb.vsizeMb !== null ? ` in ${nb.vsizeMb.toFixed(1)} MvB` : ""}
                  {nb.feeHigh !== null ? `, with its top fee at ${nb.feeHigh < 10 ? nb.feeHigh.toFixed(1) : Math.round(nb.feeHigh)} sat/vB` : ""}.
                  {flat
                    ? ` Every tier above reads ${tiers[0].rate} sat/vB because the recommended-fees endpoint stops at 1 sat/vB: below that floor it returns the same number for all four, which is the API's limit rather than four separate estimates.`
                    : ""}
                </p>
              );
            })()}
            <table className="small">
              <thead><tr><th>tier</th><th>sat/vB</th><th>fee (sat)</th><th>fee (USD)</th></tr></thead>
              <tbody>
                {tiers.map((t) => (
                  <tr key={t.name}>
                    <td>{t.name}</td>
                    <td>{t.rate}</td>
                    <td>{num0(txCostSat(VB_TYPICAL, t.rate) ?? null)}</td>
                    <td>{small(txCostUsd(VB_TYPICAL, t.rate, btcUsd))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <h4>Ethereum</h4>
        {/* The gas read can fail on its own, so it says so on its own line: unavailable is not a zero gwei. */}
        {gas?.error && <div className="warn">Gas price unavailable: the RPC did not answer, so there is no gas figure rather than a zero.</div>}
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
                      <td className="dim">{num0(t.limit)}</td>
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

        <h4>DeFi depth <small className="dim">DefiLlama, free public API</small></h4>
        <p className="small dim">
          Chain TVL, spot DEX volume and stablecoin supply all come from DefiLlama's own aggregates, read by this browser. They move over hours, so the refresh is every ten minutes.
        </p>
        <Fresh at={defi ? defi.at : null} every="10 min" staleAfterMs={1_200_000} failedAt={defiFailAt} />
        {defiBusy && !defi && <div className="dim">Reading DefiLlama...</div>}
        {!defiBusy && !defi && (
          <div className="warn">
            Could not read DefiLlama{defiErr ? `: ${defiErr}` : ""}. Nothing below is a zero: these figures are unknown
            until a read lands, and the ten-minute retry is already running.
          </div>
        )}
        {defi?.errors.length ? <div className="warn">DefiLlama did not answer for {defi.errors.join("; ")}. Those figures are left blank rather than filled in.</div> : null}
        {defi && (
          <>
            <table className="small"><tbody>
              <tr>
                <td className="dim">DeFi TVL, all chains</td>
                <td><b>{usdCompact(defi.tvl.total)}</b>{" "}
                  {defi.tvl.changePct !== null && <span className={moveClass(defi.tvl.changePct)}>{pctText(defi.tvl.changePct)} vs yesterday</span>}
                </td>
              </tr>
              <tr>
                <td className="dim">spot DEX volume, 24h</td>
                <td><b>{usdCompact(defi.dex.total24h)}</b>{" "}
                  {defi.dex.change1d !== null && <span className={moveClass(defi.dex.change1d)}>{pctText(defi.dex.change1d)} vs previous 24h</span>}
                  {defi.dex.total7d !== null && <span className="dim">{" "}· {usdCompact(defi.dex.total7d)} over 7d</span>}
                </td>
              </tr>
              <tr>
                <td className="dim">USD stablecoin supply</td>
                <td><b>{usdCompact(defi.stables.total)}</b>{" "}
                  {defi.stables.change24hPct !== null && <span className={moveClass(defi.stables.change24hPct)}>{pctText(defi.stables.change24hPct)} over 24h</span>}
                </td>
              </tr>
            </tbody></table>

            {topChains.length > 0 && (
              <>
                <div className="small dim" style={{ marginTop: 8 }}>
                  Chain TVL, top {topChains.length} of {chainName} chains DefiLlama tracks. Three different totals are in play and each figure below belongs to one of them:
                  the {topChains.length} rows shown add up to {usdCompact(topSum)}; DefiLlama's {chainName} per-chain figures add up to {usdCompact(chainTotal)}, and the share column is of
                  that {chainName}-chain sum, not of the rows shown; and its all-chains total above is {usdCompact(defi.tvl.total)}, which is larger than either and is a different aggregate
                  that includes chains it does not break out here. All three are DefiLlama's own numbers and are not reconciled here.
                </div>
                <table className="small">
                  <thead><tr><th>chain</th><th>TVL</th><th>share</th></tr></thead>
                  <tbody>
                    {topChains.map((c) => (
                      <tr key={c.name}>
                        <td>{c.name}</td>
                        <td>{usdCompact(c.tvl)}</td>
                        <td className="dim">{chainTotal > 0 ? `${((c.tvl / chainTotal) * 100).toFixed(1)}%` : "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            <div className="small dim" style={{ marginTop: 12 }}>
              Per-chain DEX volume is not part of the first paint: DefiLlama has no small endpoint for it, and reading the five biggest chains costs about 1.5 MB in five requests. Read it on demand and it is cached for this visit only.
            </div>
            <h4>Lending and yields <small className="dim">DefiLlama snapshot, rebuilt at each deploy</small></h4>
            <div className="small dim">
              Lending TVL comes from the same build-time snapshot the DeFi tab reads, filtered to protocols DefiLlama
              classifies as lending. Yield pools are the biggest by TVL at build time; pools under $1M and anything above
              1000% APY are left out, because a four-digit APY is almost always a short-lived reward game. APY is
              DefiLlama's own figure and includes reward tokens, so it is not what a deposit actually pays in cash. A dash
              means DefiLlama reports no rate for that pool, which is not the same as a zero rate; a rate too small to
              show at two decimals reads {"<0.01%"} instead of a false zero.
            </div>
            {snapErr && (
              <div className="warn">
                DeFi snapshot unavailable: {snapErr}. Lending and yield figures are left blank rather than filled in.{" "}
                <button onClick={() => { setSnapErr(null); setSnapNonce((n) => n + 1); }}>Try again</button>
              </div>
            )}
            {!snap && !snapErr && <Reading what="the DeFi snapshot" onRetry={() => setSnapNonce((n) => n + 1)} />}
            {snap && (
              <>
                {lendingProtocols(snap.protocols).length > 0 ? (
                  <table className="small">
                    <thead><tr><th>lending protocol</th><th>TVL</th><th>1d</th><th>chains</th></tr></thead>
                    <tbody>
                      {lendingProtocols(snap.protocols).map((p) => (
                        <tr key={p.slug || p.name}>
                          <td>{p.name}</td>
                          <td>{usdCompact(p.tvl)}</td>
                          <td className={p.d1 === null ? "dim" : moveClass(p.d1)}>{p.d1 === null ? "-" : pctText(p.d1)}</td>
                          <td className="dim">{p.chains.slice(0, 3).join(", ") || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <div className="warn">The snapshot has no lending protocols in it.</div>}
                {snap.yields && snap.yields.length > 0 ? (
                  <table className="small">
                    <thead><tr><th>yield pool</th><th>chain</th><th>TVL</th><th>APY</th><th>base / reward</th></tr></thead>
                    <tbody>
                      {snap.yields.slice(0, 12).map((y, i) => (
                        <tr key={`${y.project}-${y.symbol}-${i}`}>
                          <td>{y.symbol}{y.stablecoin ? <span className="dim"> · stable</span> : null}</td>
                          <td className="dim">{y.chain}</td>
                          <td>{usdCompact(y.tvlUsd)}</td>
                          <td><b>{y.apy >= 0.005 ? `${y.apy.toFixed(2)}%` : y.apy > 0 ? "<0.01%" : "-"}</b></td>
                          <td className="dim">{y.apyBase === null ? "-" : `${y.apyBase.toFixed(2)}%`} / {y.apyReward === null ? "-" : `${y.apyReward.toFixed(2)}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <div className="dim">This snapshot carries no yield pools yet: it was built before the yields job was added, and the next deploy fills it.</div>}
                <div className="small dim" style={{ marginTop: 4 }}>
                  Snapshot built {fmtDay(Date.parse(snap.generatedAt))}{snap.sources.some((x) => !x.ok) ? `; sources that failed at build time: ${snap.sources.filter((x) => !x.ok).map((x) => x.id).join(", ")}` : ""}. A build-time figure, not a live read.
                </div>
              </>
            )}

            {!chainDex && (
              <button onClick={loadChainDex} disabled={chainDexBusy}>{chainDexBusy ? "reading five chains, about 1.5 MB..." : "read per-chain DEX volume"}</button>
            )}
            {chainDexErr && <div className="warn">DefiLlama did not answer for {chainDexErr}. Those chains are left out rather than filled in.</div>}
            {chainDex && chainDex.length > 0 && (
              <table className="small">
                <thead><tr><th>chain</th><th>DEX volume, 24h</th><th>change</th><th>share of these {chainDex.length}</th><th>biggest venue</th></tr></thead>
                <tbody>
                  {chainDex.map((c) => (
                    <tr key={c.chain}>
                      <td>{c.chain}</td>
                      <td>{usdCompact(c.vol24h)}</td>
                      <td className={c.change1d === null ? "dim" : moveClass(c.change1d)}>{c.change1d === null ? "-" : pctText(c.change1d)}</td>
                      <td className="dim">{chainDexTotal > 0 && c.vol24h !== null ? `${((c.vol24h / chainDexTotal) * 100).toFixed(1)}%` : "-"}</td>
                      <td className="dim">{c.top ? `${c.top.name} ${usdCompact(c.top.vol24h)}` : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {chainDex && chainDex.length === 0 && <div className="warn">DefiLlama returned no per-chain DEX volume for these chains.</div>}

            {defi.dex.venues.length > 0 && (
              <>
                <div className="small dim" style={{ marginTop: 8 }}>Busiest spot DEXes by 24h volume. DefiLlama's DEX overview also counts prediction markets and perp venues; those are left out so this list is spot only. These figures are 24-hour trading volume, money that moved through each venue, not the value locked in it: the DeFi tab lists several of the same names with their TVL, which is a different quantity and normally a different size, so the two are not meant to agree.</div>
                <table className="small">
                  <thead><tr><th>venue</th><th>24h volume</th><th>top chains</th></tr></thead>
                  <tbody>
                    {defi.dex.venues.map((v) => (
                      <tr key={v.name}>
                        <td>{v.name}</td>
                        <td>{usdCompact(v.vol24h)}</td>
                        <td className="dim">{v.chains.slice(0, 3).join(", ") || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {defi.stables.coins.length > 0 && (
              <>
                <div className="small dim" style={{ marginTop: 8 }}>Largest USD-pegged stablecoins by supply. Coins pegged to something else (euro, gold) are not counted in the dollar total above.</div>
                <table className="small">
                  <thead><tr><th>stablecoin</th><th>supply</th><th>24h</th></tr></thead>
                  <tbody>
                    {defi.stables.coins.map((c) => (
                      <tr key={c.symbol + c.name}>
                        <td>{c.symbol || c.name} <span className="dim">{c.symbol ? c.name : ""}</span></td>
                        <td>{usdCompact(c.supply)}</td>
                        <td className={moveClass(c.change24hPct)}>{pctText(c.change24hPct, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <p className="small dim">
              DefiLlama counts TVL as the dollar value of tokens deposited in a chain's protocols, so it moves with price as well as with flows. A rising TVL is not proof of new money. These are third-party aggregates, not reads from a node: when the feed is down the rows stay blank.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
