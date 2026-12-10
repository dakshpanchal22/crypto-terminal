// Spot venues side by side: one coin, every venue that answers this browser, quoted at the same moment. Each row
// is that venue's own public ticker. The cross-venue gap is computed inside one quote currency only, and the panel
// says what it left out and why.
import { useEffect, useMemo, useState } from "react";
import { PERP_COINS } from "./perp";
import { VENUES, compareQuotes, parseBinanceSpot, parseBitgetSpot, parseBybitSpot, parseCoinbaseSpot, parseGateSpot, parseKrakenSpot, parseMexcSpot, parseOkxSpot, type SpotQuote } from "./spotVenues";
import { price } from "./format";

const PARSERS: Record<string, (j: any, symbol: string, at: number) => SpotQuote> = {
  binance: parseBinanceSpot,
  okx: parseOkxSpot,
  bitget: parseBitgetSpot,
  gate: parseGateSpot,
  kraken: parseKrakenSpot,
  coinbase: parseCoinbaseSpot,
  bybit: parseBybitSpot,
  mexc: parseMexcSpot,
};

const px = price;
const usd = (v: number | null) => (v === null ? "-" : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${(v / 1e3).toFixed(0)}K`);
const age = (ms: number) => (ms < 1000 ? "now" : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

async function fetchVenue(id: string, base: string, at: number): Promise<SpotQuote> {
  const def = VENUES.find((v) => v.id === id)!;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(def.url(base), { signal: ctrl.signal });
    if (!r.ok) throw new Error(`http ${r.status}`);
    return PARSERS[id](await r.json(), base, at);
  } catch (e) {
    return { venue: def.name, symbol: base, quoteCcy: def.quoteCcy, bid: null, ask: null, last: null, volumeUsd: null, at, error: String((e as Error)?.message ?? e).slice(0, 60) };
  } finally {
    clearTimeout(t);
  }
}

export function SpotVenuesView() {
  const [base, setBase] = useState("BTC");
  const [quotes, setQuotes] = useState<SpotQuote[]>([]);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let dead = false;
    const load = () => {
      const at = Date.now();
      Promise.all(VENUES.map((v) => fetchVenue(v.id, base, at)))
        .then((qs) => { if (!dead) { setQuotes(qs); setNow(Date.now()); setBusy(false); } })
        .catch(() => { if (!dead) setBusy(false); });
    };
    setQuotes([]); setBusy(true);
    load();
    const t = window.setInterval(load, 15_000);
    return () => { dead = true; window.clearInterval(t); };
  }, [base]);

  const cmp = useMemo(() => compareQuotes(quotes, now), [quotes, now]);
  const answering = cmp.rows.filter((r) => !r.error);
  const binanceRow = cmp.rows.find((r) => r.venue === "Binance");

  return (
    <div className="page">
      <div className="panel">
        {/* Until every probe has returned there is no answer to report, so the header says what is happening rather
            than counting zero. "0 answering" while the table still reads "Reading tickers..." is a confident false
            statement on a slow connection. */}
        <h3>Spot venues <small>one coin, {VENUES.length} venues {busy ? "probing" : `probed, ${cmp.answered.length} answering`}, read by this browser</small></h3>
        <div className="toolbar">
          {PERP_COINS.map((c) => <button key={c} className={c === base ? "active" : ""} onClick={() => setBase(c)}>{c}</button>)}
          <span className="dim small">refreshed every 15s</span>
        </div>
        <p className="dim small">
          Each row is that venue's own public ticker for {base}, fetched by this browser from the exchange. The gap below compares
          venues quoting {cmp.ccy} only: USD and USDT are different assets, so mixing them would invent a spread that does not exist.
        </p>
        {!busy && <p className="small">
          <span className="up">Answered just now ({cmp.answered.length} of {VENUES.length}):</span>{" "}
          <span className="dim">{cmp.answered.length ? cmp.answered.join(", ") : "nothing answered, so this page has no market reading at all"}</span>
          {cmp.refused.length > 0 && (
            <>
              {" "}<span className="warn">Did not answer ({cmp.refused.length}):</span>{" "}
              <span className="dim">
                {cmp.refused.map((r) => `${r.venue} (${r.reason})`).join(", ")}. That is what this browser got back, not a statement about the venue's status.
              </span>
            </>
          )}
        </p>}
        {binanceRow && !binanceRow.error && (
          <p className="dim small">
            Binance is read here through data-api.binance.vision, its public data mirror, which is the endpoint that answered.
            Binance's futures host fapi.binance.com did not answer from this browser when probed on 2026-12-10, so a live Binance
            row here and an empty Derivatives or Futures panel are two different endpoints, not a contradiction.
          </p>
        )}
        {busy && quotes.length === 0 && <div className="dim">Reading tickers...</div>}
        {!busy && answering.length === 0 && <div className="warn">No venue answered. That is a network result, not a market result.</div>}
        {answering.length > 0 && (
          <>
            <div className="small">
              Best bid <b>{px(cmp.bestBid?.price ?? null)}</b> on {cmp.bestBid?.venue ?? "-"}, best ask <b>{px(cmp.bestAsk?.price ?? null)}</b> on {cmp.bestAsk?.venue ?? "-"}.
              {" "}
              {cmp.gapBps !== null && cmp.gapBps > 0
                ? <span className="up">Cross-venue gap {cmp.gapBps.toFixed(2)} bps before fees.</span>
                : <span className="dim">No cross-venue gap.</span>}
              {cmp.tightestBps !== null && <span className="dim"> Tightest single-venue spread {cmp.tightestBps.toFixed(2)} bps.</span>}
              {cmp.median !== null && <span className="dim"> Median mid {px(cmp.median)}.</span>}
            </div>
            <table>
              <thead><tr><th>venue</th><th>quote</th><th>last</th><th>bid</th><th>ask</th><th>spread</th><th>vs median</th><th>24h volume</th><th>age</th></tr></thead>
              <tbody>
                {cmp.rows.map((r) => (
                  <tr key={r.venue}>
                    <td>{r.venue}</td>
                    <td className="dim">{r.quoteCcy}</td>
                    <td>{r.error ? <span className="warn small">{r.error}</span> : px(r.last)}</td>
                    <td className={cmp.bestBid?.venue === r.venue ? "up" : ""}>{px(r.bid)}</td>
                    <td className={cmp.bestAsk?.venue === r.venue ? "up" : ""}>{px(r.ask)}</td>
                    <td className="dim">{r.spreadBps === null ? "-" : `${r.spreadBps.toFixed(2)} bps`}</td>
                    <td className={r.devBps === null ? "dim" : Math.abs(r.devBps) > 50 ? "warn" : r.devBps >= 0 ? "up" : "down"}>
                      {r.devBps === null ? "-" : `${r.devBps >= 0 ? "+" : ""}${r.devBps.toFixed(1)} bps`}
                    </td>
                    <td>{usd(r.volumeUsd)}</td>
                    <td className="dim">{age(r.ageMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {cmp.notes.map((note) => <p key={note} className="small dim">{note}</p>)}
          </>
        )}
      </div>
    </div>
  );
}
