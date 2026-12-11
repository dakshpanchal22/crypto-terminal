// Funding rate and open interest panel. Every number here is reported by an exchange; nothing is modelled.
// Rows marked "live" are fetched from that exchange in your browser right now.
// Rows marked "agg" come from CoinGecko's public derivatives list, which republishes several venues and can lag a few minutes.
// The stored tables at the bottom are what Krypto Shesha's own collector saved every 5 minutes, which is the only reason there is a change-over-time figure here.

import { useEffect, useState } from "react";
import { Fresh } from "./Fresh";
import { Reading } from "./states";
import { annualizeFunding, countdown, fetchFundingOi, fetchStoredDeriv, fundingSpread, STORED_UNAVAILABLE, storedHistoryNote, type Change, type FundingVenue, type StoredDeriv } from "./derivdata";
import { HISTORY_API } from "./hosted";
import { dirClass } from "./format";
import { useOnScreen } from "./polling";

const pct = (x: number | null, d = 4) => (x === null || !Number.isFinite(x) ? "-" : (x * 100).toFixed(d) + "%");
const num = (x: number | null, d = 0) => (x === null || !Number.isFinite(x) ? "-" : x.toLocaleString("en-US", { maximumFractionDigits: d }));
const usd = (x: number | null) => (x === null || !Number.isFinite(x) ? "-" : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : `$${num(x)}`);
const signedPct = (c: Change | null) => (c === null ? "-" : (c.pct >= 0 ? "+" : "") + c.pct.toFixed(2) + "%");
const signedBp = (c: Change | null) => (c === null ? "-" : ((c.to - c.from) * 10000 >= 0 ? "+" : "") + ((c.to - c.from) * 10000).toFixed(2) + "bp");

function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return <span className="dim small">no history</span>;
  const w = 74, h = 18, min = Math.min(...data, 0), max = Math.max(...data, 0), span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / span) * h}`).join(" ");
  const zero = h - ((0 - min) / span) * h;
  return (
    <svg width={w} height={h} role="img" aria-label="Recent funding readings">
      <line x1={0} x2={w} y1={zero} y2={zero} stroke="#555" strokeWidth="1" strokeDasharray="2 2" />
      <polyline points={pts} fill="none" stroke="#ffa21f" strokeWidth="1.4" />
    </svg>
  );
}

const WINDOWS: Array<keyof { h1: 0; h4: 0; h24: 0 }> = ["h1", "h4", "h24"];
const WINDOW_LABEL = { h1: "1h", h4: "4h", h24: "24h" };

export function FundingOiPanel({ symbol }: { symbol: string }) {
  const base = symbol.replace(/(USDT|USDC|USD)$/i, "");
  const [rows, setRows] = useState<FundingVenue[]>([]);
  const [when, setWhen] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [failures, setFailures] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [stored, setStored] = useState<StoredDeriv | null>(null);
  const [storedErr, setStoredErr] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const onScreen = useOnScreen();

  useEffect(() => {
    let dead = false;
    if (!onScreen) return;
    // Funding and open interest belong to one coin. Drop the last coin's rows and its stored snapshot on a switch,
    // so a slow or failed read can never leave them on screen under the new symbol.
    setRows([]); setWhen(null); setFailAt(null); setFailures([]); setBusy(true); setStored(null); setStoredErr(null);
    const loadStored = () => fetchStoredDeriv(HISTORY_API, base)
      .then((d) => { if (!dead) { setStored(d); setStoredErr(d.error); } })
      .catch((e) => { if (!dead) setStoredErr(String((e as Error)?.message ?? e).slice(0, 80)); });
    const load = () => {
      fetchFundingOi(base)
        .then((r) => { if (!dead) { setRows(r.rows); setFailures(r.failures); setWhen(Date.now()); setBusy(false); setFailAt(null); } })
        .catch(() => { if (!dead) { setBusy(false); setFailAt(Date.now()); } });
      loadStored();
    };
    load();
    const t = setInterval(load, 60000);
    return () => { dead = true; clearInterval(t); };
  }, [base, onScreen, nonce]);

  const spread = fundingSpread(rows);
  const totalOi = rows.reduce((a, r) => a + (r.oiUsd ?? 0), 0);
  const missing = rows.filter((r) => r.funding === null && r.oiUsd === null && r.oiCcy === null);
  const storedVenues = stored?.venues ?? [];
  // One sentence, not two. When the collector has saved nothing there is no error to quote, but the visitor still
  // needs to know why the change-over-time tables are missing, so the same note covers both cases.
  const storedNote = storedErr ? storedHistoryNote(storedErr) : storedVenues.length === 0 ? STORED_UNAVAILABLE : null;

  return (
    <div className="panel deriv">
      <h3>Funding &amp; open interest <span className="dim">({base} perpetuals)</span></h3>
      {busy && rows.length === 0 && <Reading what="funding and open interest from the venues" onRetry={() => setNonce((n) => n + 1)} />}
      <table className="deriv-table fit-table stack-table">
        <thead>
          <tr><th>Venue</th><th className="r">Funding</th><th className="r">Ann.</th><th className="r">Next</th><th className="r">Open interest</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.venue + r.source}>
              <td title={`${r.venue}: ${r.source === "direct" ? "fetched from the exchange just now" : "CoinGecko's public derivatives list, cached upstream"}${r.mark !== null ? `, last ${num(r.mark, 1)}` : ""}`}>{r.venue}<span className="dim small">{r.source === "direct" ? " ·live" : " ·agg"}</span></td>
              <td className={"r " + dirClass(r.funding)} data-label="funding">{pct(r.funding)}</td>
              <td className="r" data-label="ann">{r.funding === null ? "-" : pct(annualizeFunding(r.funding, r.intervalHours), 1)}</td>
              <td className="r" data-label="next">{countdown(r.nextFunding, when ?? Date.now())}</td>
              <td className="r" data-label="OI">{r.oiUsd !== null ? usd(r.oiUsd) : r.oiCcy !== null ? num(r.oiCcy, 0) + " " + base : "-"}{r.oiUsd !== null && r.oiCcy !== null && <span className="dim small oi-ccy">{num(r.oiCcy, 0)} {base}</span>}</td>
            </tr>
          ))}
          {!busy && rows.length === 0 && (failAt !== null || failures.length > 0) && (
            <tr><td colSpan={5} className="warn">No venue answered, so nothing here is current and nothing is a zero.{" "}
              <button onClick={() => setNonce((n) => n + 1)}>Try again</button></td></tr>
          )}
          {!busy && rows.length === 0 && failAt === null && failures.length === 0 && (
            <tr><td colSpan={5} className="dim">The venues answered, and none of them reported a usable funding or open-interest figure just now. That is an empty result, not a failure.{" "}
              <button onClick={() => setNonce((n) => n + 1)}>Try again</button></td></tr>
          )}
        </tbody>
      </table>
      <div className="small" style={{ display: "grid", gap: 2, marginTop: 4 }}>
        <b>Funding history (last 24 readings, oldest left)</b>
        {rows.filter((r) => r.source === "direct").map((r) => {
          const h = r.history, lo = h.length ? Math.min(...h) : null, hi = h.length ? Math.max(...h) : null, avg = h.length ? h.reduce((a, b) => a + b, 0) / h.length : null;
          return (<div key={r.venue} style={{ display: "flex", gap: 6, alignItems: "center" }}><span style={{ width: 46 }}>{r.venue}</span><Spark data={h} /><span className="dim">{h.length ? `${pct(lo)} to ${pct(hi)}, mean ${pct(avg)}` : "not reported"}</span></div>);
        })}
      </div>
      {spread && <p className="small dim">Funding spread {pct(spread.spread)}: {spread.high.venue} pays the most ({pct(spread.high.funding)}), {spread.low.venue} the least ({pct(spread.low.funding)}). A wide spread is a positioning difference, not a trade signal.</p>}
      {totalOi > 0 && <p className="small dim">Open interest across the {rows.filter((r) => r.oiUsd !== null).length} rows that report it: {usd(totalOi)}. Sum of the venues shown, not the whole market.</p>}
      {missing.length > 0 && <p className="small dim">No data from {missing.map((m) => m.venue).join(", ")} right now. A venue that did not report is left blank, not filled with a zero.</p>}

      <div className="small" style={{ display: "grid", gap: 4, marginTop: 8 }}>
        <b>Stored history · change over 1h, 4h, 24h</b>
        {storedVenues.length > 0 ? (
          <>
            <table className="deriv-table fit-table stack-table">
              <thead>
                <tr><th>Open interest</th><th className="r">Now</th>{WINDOWS.map((w) => <th key={w} className="r">{WINDOW_LABEL[w]}</th>)}</tr>
              </thead>
              <tbody>
                {storedVenues.map((v) => (
                  <tr key={"oi-" + v.venue}>
                    <td>{v.venue}<span className="dim small"> ·{v.samples} sample{v.samples === 1 ? "" : "s"}</span></td>
                    <td className="r" data-label="now">{usd(v.oiUsd)}</td>
                    {WINDOWS.map((w) => {
                      const c = v.oiUsdChange[w];
                      return <td key={w} className={"r " + (c === null ? "dim" : c.pct >= 0 ? "up" : "down")} data-label={WINDOW_LABEL[w]}>{signedPct(c)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="deriv-table fit-table stack-table">
              <thead>
                <tr><th>Funding</th><th className="r">Now</th>{WINDOWS.map((w) => <th key={w} className="r">{WINDOW_LABEL[w]}</th>)}</tr>
              </thead>
              <tbody>
                {storedVenues.map((v) => (
                  <tr key={"f-" + v.venue}>
                    <td>{v.venue}</td>
                    <td className="r" data-label="now">{pct(v.funding)}</td>
                    {WINDOWS.map((w) => {
                      const c = v.fundingChange[w];
                      return <td key={w} className={"r " + (c === null ? "dim" : c.to >= c.from ? "up" : "down")} data-label={WINDOW_LABEL[w]}>{signedBp(c)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}
        {storedNote && <span className="dim">{storedNote}</span>}
        <span className="dim">Sampled every 5 minutes by Krypto Shesha's collector into its own database. Open interest change is a percent move in USD terms. Funding change is the shift in the rate itself, in basis points of the rate (1bp = 0.01%), because a percent change of a rate near zero is mostly noise. A window shows "-" until that much history exists, so soon after the collector starts only the newest reading is real.</span>
        <span className="dim">A venue missing here did not answer the collector on its last run. The live table above is read from your browser instead, so the two lists can differ.</span>
      </div>

      <p className="small dim">Live rows are read straight from that exchange in your browser. Agg rows are CoinGecko's republished figures and can lag. Funding is per interval as the venue reports it; annualised just repeats that rate, so it is an assumption, not a forecast. The live table carries the current snapshot only; the stored tables below are the only change-over-time figures here.</p>
      <Fresh at={when} every="every minute" failedAt={failAt} />
    </div>
  );
}
