import { useEffect, useState } from "react";
import { Fresh, ReadFailed } from "./Fresh";
import { cachedJson } from "./profile";
import { exchangesUrl, parseExchanges, type Exchange } from "./exchanges";
import { compare, deviations, fetchSpot, verdict, baseOf, type Quote } from "./spot";
import { cleanPair, isPair } from "./chartTools";
import { useProviderRetry } from "./retry";

export function ExchangesView() {
  const [ex, setEx] = useState<Exchange[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pair, setPair] = useState("BTCUSDT");
  const [input, setInput] = useState("BTCUSDT");
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [at, setAt] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const [dirNonce, setDirNonce] = useState(0);
  const dirRetry = useProviderRetry(!!err, () => setDirNonce((n) => n + 1));
  const quoteRetry = useProviderRetry(!quotes || quotes.length === 0 ? !!failAt : false, () => setRetry((n) => n + 1));

  useEffect(() => { setErr(null); cachedJson<unknown>(exchangesUrl, 600_000).then(({ data }) => setEx(parseExchanges(data))).catch((e) => setErr(String(e.message ?? e))); }, [dirNonce]);
  useEffect(() => {
    let dead = false; setQuotes(null);
    const go = () => fetchSpot(pair)
      .then((r) => { if (!dead) { setQuotes(r.quotes); setFailed(r.errors); setAt(Date.now()); setFailAt(null); } })
      .catch((e) => { if (!dead) { setFailAt(Date.now()); setFailed([String((e as Error)?.message ?? e).slice(0, 60)]); } });
    void go(); const t = setInterval(go, 10000);
    return () => { dead = true; clearInterval(t); };
  }, [pair, retry]);

  const c = quotes ? compare(quotes) : null;
  const dev = c ? Object.fromEntries(deviations(c).map((d) => [d.venue, d.pct])) : {};
  return (
    <div className="page">
      <div className="panel">
        <h3>Price across exchanges <small>OKX, Gate, Bitget, Kraken, Coinbase, refreshed every 10s</small></h3>
        <div className="toolbar">
          <input aria-label="Pair" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { const s = cleanPair(input); if (isPair(s)) setPair(s); } }} style={{ width: 130 }} />
          <button onClick={() => { const s = cleanPair(input); if (isPair(s)) setPair(s); }}>compare</button>
          <span className="dim small">asset: {baseOf(pair)} (USDT pairs; Coinbase is USD)</span>
        </div>
        {(!c || c.quotes.length === 0) && (failed.length > 0 || failAt) && (
          <ReadFailed what="venue tickers" why={failed.join(", ")} onRetry={() => setRetry((n) => n + 1)} retry={quoteRetry} />
        )}
        {(!c || c.quotes.length === 0) && failed.length === 0 && !failAt && <div className="dim">reading venue tickers...</div>}
        {c && c.quotes.length > 0 && (<>
          <table><thead><tr><th>Venue</th><th>Bid</th><th>Ask</th><th>Last</th><th>vs median</th></tr></thead><tbody>
            {[...c.quotes].sort((a, b) => a.last - b.last).map((q) => <tr key={q.venue}><td>{q.venue}{q.quote === "USD" ? " (USD)" : ""}</td><td>{q.bid.toLocaleString()}</td><td>{q.ask.toLocaleString()}</td><td>{q.last.toLocaleString()}</td><td className={dev[q.venue] >= 0 ? "up" : "down"}>{dev[q.venue].toFixed(3)}%</td></tr>)}
          </tbody></table>
          <p className="small dim">{verdict(c)}</p>
        </>)}
        {failed.length > 0 && <p className="small dim">No answer from: {failed.join(", ")}. Kraken may be blocked in the browser; Binance and Bybit are not used.</p>}
        <p className="small dim">Research only. Ignores fees, withdrawal limits, transfer time and order-book depth.</p>
      </div>
      <div className="panel">
        <h3>Exchange directory <small>top 30 by CoinGecko trust score, volume is CoinGecko's figure</small></h3>
        {err && <ReadFailed what="the CoinGecko exchange directory" why={err} onRetry={dirRetry.retryNow} retry={dirRetry} />}
        {!ex && !err && <div className="dim">reading the CoinGecko exchange directory...</div>}
        {ex && ex.length === 0 && <div className="warn">CoinGecko returned no exchange rows.</div>}
        {ex && ex.length > 0 && <table><thead><tr><th>#</th><th>Exchange</th><th>Trust</th><th>24h volume (BTC)</th><th>Est.</th><th>Country</th></tr></thead><tbody>
          {ex.map((e) => <tr key={e.id}><td>{e.rank ?? ""}</td><td>{e.url ? <a href={e.url} target="_blank" rel="noreferrer noopener">{e.name}</a> : e.name}</td><td>{e.trust ?? "n/a"}/10</td><td>{e.volume24hBtc === null ? "n/a" : Math.round(e.volume24hBtc).toLocaleString()}</td><td>{e.year ?? ""}</td><td className="dim">{e.country}</td></tr>)}
        </tbody></table>}
        <Fresh at={at} every="10 s" failedAt={failAt} />
              <p className="small dim">Reported volume can be inflated by some venues. CoinGecko's trust score is one opinion, not an audit.</p>
      </div>
    </div>
  );
}
