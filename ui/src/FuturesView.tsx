// F9 Futures: funding, annualised funding, next settlement, open interest and basis across the majors,
// plus the measured liquidation ladder and the forced-liquidation cascade read. Research only, no orders.
import { useEffect, useMemo, useState } from "react";
import { annualise, basisPinned, fetchFutures, fetchFuturesDirect, untilFunding, ladder, FUT_MAJORS, type FutRow } from "./futures";
import { cascade, cascadeTone, fetchLiquidationsMany, formatUsd, type Liq } from "./liquidations";
import { PerpChart } from "./PerpChart";
import { pctOf } from "./format";
import { Fresh } from "./Fresh";
import { Reading } from "./states";

const REFRESH_MS = 60_000;

const fmtOi = (v: number | null, unit: "coin" | "USD" | null) => {
  if (v === null || !Number.isFinite(v)) return "-";
  if (unit === "USD") return formatUsd(v);
  if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
  return v.toFixed(2);
};
const pct = (v: number | null, digits = 3) => (v === null || !Number.isFinite(v) ? "-" : `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`);

export function FuturesView() {
  const [rows, setRows] = useState<FutRow[] | null>(null);
  const [liqs, setLiqs] = useState<Liq[] | null>(null);
  const [liqErrors, setLiqErrors] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [coin, setCoin] = useState("BTC");
  const [seen, setSeen] = useState(0);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const [proxied, setProxied] = useState<boolean | null>(null);
  // True while the table is showing the browser-only rows and the proxy's two extra columns have not arrived yet.
  const [partial, setPartial] = useState(false);

  useEffect(() => {
    let dead = false;
    let first = true;
    const load = () => {
      // Paint the direct reads first: they take a few hundred milliseconds, where the proxy can take several seconds.
      if (first) {
        fetchFuturesDirect(FUT_MAJORS).then((r) => { if (!dead && first) { setRows(r.rows); setPartial(true); setSeen(Date.now()); } }).catch(() => {});
      }
      fetchFutures(FUT_MAJORS).then((r) => { if (!dead) { first = false; setRows(r.rows); setPartial(false); setProxied(r.proxied); setSeen(Date.now()); setErr(null); setFailAt(null); } }).catch((e) => { if (!dead) { setErr(String(e.message ?? e)); setFailAt(Date.now()); } });
      fetchLiquidationsMany(FUT_MAJORS.map((c) => c + "USDT")).then((r) => { if (!dead) { setLiqs(r.liqs); setLiqErrors(r.errors); } }).catch(() => { if (!dead) setLiqErrors(["no answer"]); });
    };
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { dead = true; clearInterval(t); };
  }, [nonce]);

  // When every visible cell in one of the proxy columns is waiting, printing the whole sentence in each of them
  // reads as a rendering fault rather than a wait. Then the note goes once under that column's header and the
  // cells carry a short marker. When only some cells wait the sentence stays on the cell, because there it is
  // local to those cells and worth saying where it is seen.
  const allVenues = rows ? rows.flatMap((r) => r.venues) : [];
  const oiAllWaiting = partial && allVenues.length > 0 && allVenues.every((v) => v.oiShiftPct == null);
  const lsAllWaiting = partial && allVenues.length > 0 && allVenues.every((v) => v.longShort == null);

  const cas = useMemo(() => (liqs ? cascade(liqs, Date.now()) : null), [liqs]);
  const spotForCoin = rows?.find((r) => r.coin === coin)?.spot ?? null;
  const lad = useMemo(() => {
    if (!liqs) return [];
    const since = Date.now() - 6 * 3600_000;
    return ladder(liqs.filter((l) => l.symbol === coin + "USDT" && l.time >= since), spotForCoin, 14, 6);
  }, [liqs, coin, spotForCoin]);
  const ladMax = Math.max(1, ...lad.map((b) => b.usd));

  return (
    <div className="panel" style={{ display: "grid", gap: 10 }}>
      <div>
        <b>F9 FUTURES</b> <span className="dim small">perpetual funding, open interest and basis. Research only, no orders, no advice.</span>
      </div>

      {cas && (
        <div className="small">
          <b className={cas.verdict === "forced" ? "down" : undefined}>Cascade:</b> <span className={cas.verdict === "forced" ? "down" : "dim"}>{cascadeTone(cas, { unavailable: liqErrors })}</span>
          <div className="dim">
            {liqs && liqs.length > 0
              ? `Measured from ${liqs.length} liquidation events across ${FUT_MAJORS.length} pairs (OKX + Gate, polled once a minute).`
              : "No liquidation events came back from the venues, so there is no measured count to report."}
            {cas.ratio === null ? "" : ` Trailing pace ${formatUsd(cas.baselinePerMin)}/min.`}
            {liqErrors.length ? ` Unavailable: ${liqErrors.join(", ")}.` : ""}
          </div>
        </div>
      )}

      {err && <div className="warn">Futures data failed: {err}</div>}
      {!rows && !err && <Reading what="funding and open interest from the venues" onRetry={() => setNonce((n) => n + 1)} />}

      {rows && (
        <div style={{ overflowX: "auto" }}>
          <table className="small" style={{ borderCollapse: "collapse", minWidth: 860 }}>
            <thead>
              <tr className="dim">
                <th style={{ textAlign: "left", padding: "2px 8px" }}>Pair</th>
                <th style={{ textAlign: "left", padding: "2px 8px" }}>Venue</th>
                <th style={{ textAlign: "right", padding: "2px 8px" }}>Funding</th>
                <th style={{ textAlign: "right", padding: "2px 8px" }}>Per year</th>
                <th style={{ textAlign: "right", padding: "2px 8px" }}>Next settlement</th>
                <th style={{ textAlign: "right", padding: "2px 8px" }}>Open interest</th>
                <th style={{ textAlign: "right", padding: "2px 8px" }}>OI change{oiAllWaiting && <div style={{ fontWeight: 400 }}>via proxy, a few seconds</div>}</th>
                <th style={{ textAlign: "right", padding: "2px 8px" }}>Long accounts{lsAllWaiting && <div style={{ fontWeight: 400 }}>via proxy, a few seconds</div>}</th>
                <th style={{ textAlign: "right", padding: "2px 8px" }}>Basis vs spot</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => r.venues.map((v, i) => {
                const a = annualise(v.funding, v.intervalHours);
                // The venue carries the basis its own two legs produced; the pinned pair is only the fallback for a
                // payload that predates it.
                const bp = v.basisPct !== undefined ? { pct: v.basisPct, gapMs: null } : basisPinned(v.mark, v.markAt, r.spot, r.spotAt);
                const b = bp.pct;
                return (
                  <tr key={r.coin + v.venue}>
                    <td style={{ padding: "2px 8px" }}>{i === 0 ? r.coin : ""}</td>
                    <td style={{ padding: "2px 8px" }}>{v.venue}</td>
                    <td style={{ padding: "2px 8px", textAlign: "right" }} className={v.funding === null ? "dim" : v.funding >= 0 ? "up" : "down"}>{v.error ? <span className="dim" title={v.error}>unavailable</span> : pct(a.perIntervalPct)}</td>
                    <td style={{ padding: "2px 8px", textAlign: "right" }} className="dim">{pct(a.perYearPct, 1)}</td>
                    <td style={{ padding: "2px 8px", textAlign: "right" }} className="dim">{v.error ? "-" : untilFunding(v.nextFunding, seen || Date.now())}</td>
                    <td style={{ padding: "2px 8px", textAlign: "right" }}>{fmtOi(v.oi, v.oiUnit)}</td>
                    <td style={{ padding: "2px 8px", textAlign: "right" }} className={v.oiShiftPct == null ? "dim" : v.oiShiftPct >= 0 ? "up" : "down"}>{v.oiShiftPct == null ? <span className="dim">{partial ? (oiAllWaiting ? "…" : "via proxy, a few seconds") : "no free history"}</span> : `${v.oiShiftPct >= 0 ? "+" : ""}${v.oiShiftPct.toFixed(1)}% / ${(v.oiShiftHours || 0).toFixed(1)}h`}</td>
                    <td style={{ padding: "2px 8px", textAlign: "right" }} className="dim">{v.longShort == null ? (partial ? (lsAllWaiting ? <span className="dim">…</span> : "via proxy, a few seconds") : "-") : pctOf(v.longShort * 100, 1)}</td>
                    <td style={{ padding: "2px 8px", textAlign: "right" }} className={b === null ? "dim" : b >= 0 ? "up" : "down"}
                      title={b === null && bp.gapMs !== null ? `the spot and the mark were read ${Math.round(bp.gapMs / 1000)}s apart, so no basis is printed` : undefined}>
                      {b === null && bp.gapMs !== null ? <span className="dim">legs apart</span> : pct(b, 3)}
                    </td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
          <p className="dim small" style={{ marginTop: 6 }}>
            Basis is each venue's mark against that venue's own spot where this browser can read it (OKX and Bitget),
            and against OKX's spot otherwise, with both legs read in the same call. The Basis page (F13) uses the same
            rule and names the spot venue on every row. A venue whose two legs could not be read together prints no
            basis rather than a pair from different moments.
          </p>
        </div>
      )}

      {partial && <p className="dim small">Open-interest change and the long/short account split are fetched through the Krypto Shesha proxy and take a few seconds, where the venues' own numbers above arrive in well under one. A cell reading "via proxy, a few seconds", or a column headed with that note and cells reading "…", is waiting on that fetch, not stuck.</p>}
      <Fresh at={seen || null} every="60 s" failedAt={failAt} waiting="futures data from the venues" onRetry={() => setNonce((n) => n + 1)} />
      <div className="small dim">
        Funding is the rate per interval as the venue publishes it, annualised as rate x (24 / interval) x 365 so a 0.01% per 8h reads as 10.95% a year.
        Basis is the venue's mark price against its own spot where this browser can read it, and against OKX spot otherwise.
        Open interest is shown in the unit the venue reports and is not converted.
        {(() => {
          const failing = [...new Set(allVenues.filter((v) => v.error).map((v) => v.venue))];
          const answering = [...new Set(allVenues.filter((v) => !v.error).map((v) => v.venue))];
          if (!allVenues.length) return null;
          if (!failing.length) return <>Every venue on this page answered from this browser, so no row here is missing a number because of the network.</>;
          return (
            <>
              Did not answer from this browser: {failing.join(", ")}{answering.length ? `; ${answering.join(", ")} did` : ""}. A browser gets one
              failure for all of these causes and cannot tell a region block from a cross-origin refusal, so this page reports that the request
              failed rather than naming a cause, and those rows say unavailable instead of showing a guess.
            </>
          );
        })()}
        Open-interest history and the long/short account split come from the venue statistics endpoints, which the browser is not allowed to call cross-origin;
        {partial ? " the table above is already the venues' own answers; those two columns arrive a few seconds later from the Krypto Shesha proxy." : proxied === false ? " the futures proxy route is not live yet, so those two columns say no free history. Everything else on this page is measured directly." : " they are fetched through the Krypto Shesha proxy."}
      </div>

      <PerpChart coin={coin} onCoin={setCoin} />

      <div>
        <div className="toolbar">
          <b className="small">Liquidation ladder</b>
          {FUT_MAJORS.map((c) => <button key={c} className={c === coin ? "active" : ""} onClick={() => setCoin(c)}>{c}</button>)}
        </div>
        <div className="small dim">
          Forced closes over the last 6 hours, bucketed by the price they happened at, within 6% of the current {coin} price.
          This is a price ladder, not a leverage map: venues do not publish the leverage behind a liquidation, so nothing here is guessed.
        </div>
        {lad.length === 0 ? <p className="dim small">No liquidation events for {coin} in the last 6 hours, or no spot price to scale the ladder.</p> : (
          <div style={{ display: "grid", gap: 2, marginTop: 6 }}>
            {lad.slice().reverse().map((b) => (
              <div key={b.price} className="small" style={{ display: "grid", gridTemplateColumns: "90px 1fr 120px", alignItems: "center", gap: 8 }}>
                <span className="dim">{b.price.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
                <span style={{ display: "flex", height: 10, gap: 1 }}>
                  <span className="down" style={{ width: `${(b.longUsd / ladMax) * 100}%`, background: "currentColor", opacity: 0.75 }} />
                  <span className="up" style={{ width: `${(b.shortUsd / ladMax) * 100}%`, background: "currentColor", opacity: 0.75 }} />
                </span>
                <span className="dim" style={{ textAlign: "right" }}>{b.count ? `${formatUsd(b.usd)} (${b.count})` : "-"}</span>
              </div>
            ))}
            <div className="small dim">Red is liquidated longs, green is liquidated shorts, bar length is notional in that price bucket.</div>
          </div>
        )}
      </div>
    </div>
  );
}
