import { useEffect, useState } from "react";
import { Fresh, ReadFailed } from "./Fresh";
import { useProviderRetry } from "./retry";
import { BS, MP, classifyQuery, fromUnits, parseBtcAddress, parseBtcBlocks, parseBtcTx, parseBtcTxList, parseEthBlocks, parseEvmAddress, parseEvmTx, parseEvmTxList, topTokens, type BtcAddress, type BtcBlock, type BtcTx, type EthBlock, type EvmAddress, type EvmTx, type Query } from "./wallet";
import { ago } from "./news";
import { dirClass, num0, pctOf } from "./format";

async function get(url: string, ms = 30000): Promise<any> {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (r.status === 404) throw new Error("not found");
    if (r.status === 429) throw new Error("the explorer is rate limiting this browser (HTTP 429), try again in a minute");
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).hostname}`);
    return await r.json();
  } catch (e: any) { throw new Error(e?.name === "AbortError" ? "the explorer did not answer in time" : e.message); } finally { clearTimeout(t); }
}
const short = (s: string | null) => (s ? s.slice(0, 8) + "..." + s.slice(-6) : "n/a");
const btc = (sats: number) => (sats / 1e8).toFixed(8).replace(/0+$/, "").replace(/\.$/, ".0");
const EV = (h: string) => `https://eth.blockscout.com/tx/${h}`;

type Result =
  | { k: "evm-address"; a: EvmAddress; txs: EvmTx[] }
  | { k: "evm-tx"; t: EvmTx; conf: number | null }
  | { k: "btc-address"; a: BtcAddress; txs: BtcTx[] }
  | { k: "btc-tx"; t: BtcTx };

export function WalletView() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tok, setTok] = useState<ReturnType<typeof topTokens> | null>(null);
  const [tokBusy, setTokBusy] = useState(false);
  const [tokErr, setTokErr] = useState<string | null>(null);
  // The tab used to be an empty search box. Two latest blocks prove the explorers answer before anyone types anything.
  const [heads, setHeads] = useState<{ btc: BtcBlock | null; eth: EthBlock | null; at: number | null; err: string | null }>({ btc: null, eth: null, at: null, err: null });
  const [failAt, setFailAt] = useState<number | null>(null);
  const [headsNonce, setHeadsNonce] = useState(0);
  const headsRetry = useProviderRetry(!!heads.err, () => setHeadsNonce((n) => n + 1));

  useEffect(() => {
    let dead = false;
    const load = async () => {
      const [b, e] = await Promise.all([
        get(`${MP}/v1/blocks`, 12000).then(parseBtcBlocks).catch(() => null),
        get(`${BS}/blocks`, 12000).then(parseEthBlocks).catch(() => null),
      ]);
      if (dead) return;
      // Only a read that produced a block head is stamped as current; a dead explorer pair keeps the last
      // good time and is named separately.
      setHeads((h) => ({ btc: b, eth: e, at: b || e ? Date.now() : h.at, err: b || e ? null : "neither explorer answered" }));
      setFailAt(b || e ? null : Date.now());
    };
    void load();
    const t = window.setInterval(load, 60_000);
    return () => { dead = true; window.clearInterval(t); };
  }, [headsNonce]);

  async function go() {
    const query: Query = classifyQuery(q);
    setRes(null); setErr(null); setTok(null); setTokErr(null);
    if (query.kind === "unknown") { setErr("Not recognised. Paste an Ethereum address or transaction hash (0x...), or a Bitcoin address or transaction id."); return; }
    setBusy(true);
    try {
      if (query.kind === "evm-address") {
        const [a, c, t] = await Promise.all([get(`${BS}/addresses/${query.value}`), get(`${BS}/addresses/${query.value}/counters`).catch(() => null), get(`${BS}/addresses/${query.value}/transactions`).catch(() => null)]);
        const pa = parseEvmAddress(a, c); if (!pa) throw new Error("unexpected response");
        setRes({ k: "evm-address", a: pa, txs: parseEvmTxList(t).slice(0, 10) });
      } else if (query.kind === "evm-tx") {
        const t = await get(`${BS}/transactions/${query.value}`); const p = parseEvmTx(t); if (!p) throw new Error("unexpected response");
        setRes({ k: "evm-tx", t: p, conf: typeof t.confirmations === "number" ? t.confirmations : null });
      } else if (query.kind === "btc-address") {
        const [a, t] = await Promise.all([get(`${MP}/address/${query.value}`), get(`${MP}/address/${query.value}/txs`).catch(() => null)]);
        const pa = parseBtcAddress(a); if (!pa) throw new Error("unexpected response");
        setRes({ k: "btc-address", a: pa, txs: parseBtcTxList(t, query.value).slice(0, 10) });
      } else {
        const t = parseBtcTx(await get(`${MP}/tx/${query.value}`)); if (!t) throw new Error("unexpected response");
        setRes({ k: "btc-tx", t });
      }
    } catch (e: any) { setErr(String(e.message ?? e)); } finally { setBusy(false); }
  }
  async function loadTokens(addr: string) {
    setTokBusy(true); setTokErr(null);
    try { setTok(topTokens((await get(`${BS}/addresses/${addr}/tokens?type=ERC-20`, 30000))?.items)); } catch (e: any) { setTokErr(String(e.message ?? e)); } finally { setTokBusy(false); }
  }

  return (
    <div className="page">
      <div className="panel">
        <h3>Wallet and transaction lookup <small>Ethereum (Blockscout) and Bitcoin (mempool.space), read-only</small></h3>
        <div className="warn">Public chain data only. Covers Ethereum mainnet and Bitcoin, no other chains. There are no labels, no risk scores and no claims about who owns an address. What you search is sent to Blockscout or mempool.space.</div>
        {heads.err && <ReadFailed what="the latest blocks" why={heads.err} onRetry={headsRetry.retryNow} retry={headsRetry} />}
        {heads.err && <p className="small dim">The lookup below still works.</p>}
        {!heads.err && !heads.btc && !heads.eth && <div className="dim">Reading the latest blocks from mempool.space and Blockscout...</div>}
        {(heads.btc || heads.eth) && (
          <div className="small">
            <b>Latest blocks</b> <span className="dim">read from mempool.space and Blockscout. Paste an address or transaction below to look one up.</span>
            <table className="small" style={{ marginTop: 4 }}><thead><tr><th>chain</th><th>height</th><th>mined</th><th>transactions</th><th>detail</th></tr></thead><tbody>
              {heads.btc && <tr><td>Bitcoin</td><td>{num0(heads.btc.height)}</td><td className="dim">{ago(heads.btc.timestamp * 1000)}</td><td>{num0(heads.btc.txs)}</td><td className="dim">{heads.btc.sizeMb.toFixed(2)} MB block</td></tr>}
              {heads.eth && <tr><td>Ethereum</td><td>{num0(heads.eth.height)}</td><td className="dim">{ago(heads.eth.timestamp * 1000)}</td><td>{num0(heads.eth.txs)}</td><td className="dim">{heads.eth.gasUsedPct === null ? "gas used n/a" : `${pctOf(heads.eth.gasUsedPct, 1)} of the gas limit used`}</td></tr>}
            </tbody></table>
          </div>
        )}
        <Fresh at={heads.at} every="1 min" failedAt={failAt} />
        <div className="toolbar">
          <input aria-label="Address or transaction" placeholder="0x address, 0x tx hash, bc1... address or txid" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void go()} style={{ width: 520 }} />
          <button onClick={() => void go()} disabled={busy}>{busy ? "looking up..." : "look up"}</button>
        </div>
        {err && <div className="warn">{err}</div>}
        {res?.k === "evm-address" && <>
          <table><tbody>
            <tr><td>Address</td><td>{res.a.address}{res.a.ens ? ` (${res.a.ens})` : ""}</td></tr>
            <tr><td>Type</td><td>{res.a.isContract ? "flagged as a contract by Blockscout" + (res.a.verified ? " (source verified; a normal wallet can show this if it has delegated code)" : " (not verified)") : "externally owned account"}</td></tr>
            <tr><td>ETH balance</td><td><b>{fromUnits(res.a.balanceWei, 18, 6)} ETH</b>{res.a.usdPrice && res.a.balanceWei ? ` (about $${num0(Number(res.a.balanceWei) / 1e18 * res.a.usdPrice)} at $${num0(res.a.usdPrice)})` : ""}</td></tr>
            <tr><td>Transactions / token transfers</td><td>{res.a.txCount?.toLocaleString() ?? "n/a"} / {res.a.transferCount?.toLocaleString() ?? "n/a"}</td></tr>
          </tbody></table>
          <h4>Latest transactions</h4>
          {res.txs.length === 0 ? <div className="dim">None returned.</div> : <table><thead><tr><th>Hash</th><th>When</th><th>From</th><th>To</th><th>Value (ETH)</th><th>Status</th></tr></thead><tbody>
            {res.txs.map((t) => <tr key={t.hash}><td><a href={EV(t.hash)} target="_blank" rel="noreferrer">{short(t.hash)}</a></td><td className="dim">{t.time ? ago(Date.parse(t.time)) : "n/a"}</td><td>{short(t.from)}</td><td>{short(t.to)}</td><td>{fromUnits(t.valueWei, 18, 6)}</td><td className={t.status === "ok" ? "up" : "down"}>{t.status ?? "n/a"}</td></tr>)}
          </tbody></table>}
          <h4>Tokens</h4>
          {!tok && <div><button onClick={() => void loadTokens(res.a.address)} disabled={tokBusy}>{tokBusy ? "loading ..." : "load token balances"}</button> {tokErr && <span className="down small">{tokErr}</span>}</div>}
          {tok && <>
            <div className="dim small">Checked the {tok.total} ERC-20 holdings Blockscout ranks highest by its own quoted value, not the whole wallet. Only tokens with a price and at least $1,000 of 24h trading volume are valued ({tok.thin} priced tokens with less volume were left out, because airdropped spam can show a huge value from a tiny market). Values use the last quoted price, so a listed token can still be hard to sell. Not a safety check.</div>
            {tok.priced.length === 0 ? <div className="dim">No ERC-20 balances with enough trading volume to value.</div> : <table><thead><tr><th>Token</th><th>Amount</th><th>Approx. USD</th><th>24h volume</th></tr></thead><tbody>
              {tok.priced.map((t, i) => <tr key={i}><td>{t.symbol} <span className="dim small">{t.name}</span></td><td>{t.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td><td>{t.usd === null ? "-" : "$" + num0(t.usd)}</td><td className="dim">${(t.volume24h ?? num0(0))}</td></tr>)}
            </tbody></table>}
          </>}
        </>}
        {res?.k === "evm-tx" && <table><tbody>
          <tr><td>Hash</td><td><a href={EV(res.t.hash)} target="_blank" rel="noreferrer">{res.t.hash}</a></td></tr>
          <tr><td>Status</td><td className={res.t.status === "ok" ? "up" : "down"}>{res.t.status ?? "n/a"}</td></tr>
          <tr><td>Time</td><td>{res.t.time ?? "n/a"}{res.t.time ? ` (${ago(Date.parse(res.t.time))})` : ""}</td></tr>
          <tr><td>Block / confirmations</td><td>{res.t.block ?? "n/a"} / {res.conf ?? "n/a"}</td></tr>
          <tr><td>From</td><td>{res.t.from ?? "n/a"}</td></tr><tr><td>To</td><td>{res.t.to ?? "contract creation or n/a"}</td></tr>
          <tr><td>Value</td><td>{fromUnits(res.t.valueWei, 18, 8)} ETH</td></tr><tr><td>Fee</td><td>{fromUnits(res.t.feeWei, 18, 8)} ETH</td></tr><tr><td>Method</td><td>{res.t.method ?? "n/a"}</td></tr>
        </tbody></table>}
        {res?.k === "btc-address" && <>
          <table><tbody>
            <tr><td>Address</td><td>{res.a.address}</td></tr>
            <tr><td>Confirmed balance</td><td><b>{btc(res.a.balanceSats)} BTC</b></td></tr>
            <tr><td>Total received</td><td>{btc(res.a.received)} BTC</td></tr>
            <tr><td>Confirmed transactions / unconfirmed</td><td>{res.a.txCount.toLocaleString()} / {res.a.unconfirmedTx}</td></tr>
          </tbody></table>
          <h4>Latest transactions <small>net = received minus spent by this address</small></h4>
          {res.txs.length === 0 ? <div className="dim">None returned.</div> : <table><thead><tr><th>Txid</th><th>When</th><th>Net (BTC)</th><th>Fee (sats)</th><th>In / out</th><th>Status</th></tr></thead><tbody>
            {res.txs.map((t) => <tr key={t.txid}><td><a href={`https://mempool.space/tx/${t.txid}`} target="_blank" rel="noreferrer">{short(t.txid)}</a></td><td className="dim">{t.time ? ago(t.time * 1000) : "pending"}</td><td className={dirClass(t.net)}>{t.net === null || t.net === undefined ? "n/a" : (t.net >= 0 ? "+" : "") + btc(t.net)}</td><td>{t.fee ?? "n/a"}</td><td>{t.inputs} / {t.outputs}</td><td>{t.confirmed ? "confirmed" : "unconfirmed"}</td></tr>)}
          </tbody></table>}
        </>}
        {res?.k === "btc-tx" && <table><tbody>
          <tr><td>Txid</td><td><a href={`https://mempool.space/tx/${res.t.txid}`} target="_blank" rel="noreferrer">{res.t.txid}</a></td></tr>
          <tr><td>Status</td><td className={res.t.confirmed ? "up" : "dim"}>{res.t.confirmed ? `confirmed in block ${res.t.height ?? "n/a"}` : "unconfirmed"}</td></tr>
          <tr><td>Time</td><td>{res.t.time ? new Date(res.t.time * 1000).toISOString() : "pending"}</td></tr>
          <tr><td>Inputs / outputs</td><td>{res.t.inputs} / {res.t.outputs}</td></tr>
          <tr><td>Total output</td><td>{btc(res.t.totalOut)} BTC</td></tr><tr><td>Fee / size</td><td>{res.t.fee ?? "n/a"} sats / {res.t.size ?? "n/a"} bytes</td></tr>
        </tbody></table>}
      </div>
    </div>
  );
}
