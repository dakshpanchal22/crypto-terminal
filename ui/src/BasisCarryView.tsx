// Basis and carry, one coin at a time: each perp venue's mark against a spot
// quote, the gap in basis points, and the annualised funding you would collect
// holding long spot against a short perp, net of a stated fee assumption.
//
// Everything here is research arithmetic over public data. It is not advice and
// it is not an order: nothing in this panel can place one.
import { useEffect, useMemo, useState } from "react";
import { fetchDerivatives } from "./derivatives";
import { PERP_COINS } from "./perp";
import { VENUES as SPOT_VENUES, parseBitgetSpot, parseCoinbaseSpot, parseGateSpot, parseKrakenSpot, parseOkxSpot, type SpotQuote } from "./spotVenues";
import { carryRows, oldestLegAge, rankCarry, FEE_PER_LEG, HOLD_DAYS, ROUND_TRIP_FEE, type PerpLeg, type SpotLeg } from "./basis";
import { price } from "./format";

const PARSERS: Record<string, (j: any, symbol: string, at: number) => SpotQuote> = {
  okx: parseOkxSpot,
  bitget: parseBitgetSpot,
  gate: parseGateSpot,
  kraken: parseKrakenSpot,
  coinbase: parseCoinbaseSpot,
};

const px = price;
const bps = (v: number | null) => (v === null ? "-" : `${v >= 0 ? "+" : ""}${v.toFixed(2)} bps`);
const apr = (f: number | null) => (f === null ? "-" : `${f >= 0 ? "+" : ""}${(f * 100).toFixed(2)}%/yr`);
const perInterval = (r: number | null) => (r === null ? "-" : `${(r * 100).toFixed(4)}%`);
const age = (ms: number | null) => (ms === null ? "-" : ms < 1000 ? "now" : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

async function fetchSpotLeg(id: string, base: string, at: number): Promise<SpotLeg> {
  const def = SPOT_VENUES.find((v) => v.id === id)!;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(def.url(base), { signal: ctrl.signal });
    if (!r.ok) throw new Error(`http ${r.status}`);
    const q = PARSERS[id](await r.json(), base, at);
    return { venue: def.name, last: q.last, at, quoteCcy: q.quoteCcy };
  } catch {
    return { venue: def.name, last: null, at, quoteCcy: def.quoteCcy };
  } finally {
    clearTimeout(t);
  }
}

export function BasisCarryView() {
  const [base, setBase] = useState("BTC");
  const [perp, setPerp] = useState<PerpLeg[]>([]);
  const [spot, setSpot] = useState<SpotLeg[]>([]);
  const [now, setNow] = useState(Date.now());
  const [readAt, setReadAt] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let dead = false;
    // Basis is one coin's perp against that coin's spot. Clear the last coin's legs on a switch so a slow or failed
    // read cannot present them as this coin's basis.
    setPerp([]); setSpot([]); setReadAt(null); setFailAt(null);
    const load = () => {
      const at = Date.now();
      const symbol = `${base}USDT`;
      Promise.all([
        fetchDerivatives(symbol).then((rows) =>
          rows.map((r) => ({ venue: r.venue, mark: r.markPrice, fundingRate: r.fundingRate, intervalHours: r.intervalHours, at, error: r.error }) as PerpLeg),
        ),
        Promise.all(SPOT_VENUES.map((v) => fetchSpotLeg(v.id, base, at))),
      ])
        .then(([p, s]) => {
          if (dead) return;
          setPerp(p);
          setSpot(s);
          setReadAt(at);
          setNow(Date.now());
          setFailAt(null);
          setBusy(false);
        })
        .catch(() => { if (!dead) { setBusy(false); setFailAt(Date.now()); } });
    };
    setBusy(true);
    load();
    const t = window.setInterval(load, 20_000);
    return () => { dead = true; window.clearInterval(t); };
  }, [base]);

  const rows = useMemo(() => rankCarry(carryRows(perp, spot)), [perp, spot]);
  const usable = rows.filter((r) => r.carryApr !== null);
  // A venue that returned funding but no mark price did answer, so the warning
  // above the table must not claim otherwise; the per-row note carries the gap.
  const perpAnswering = perp.filter((p) => p.mark !== null || p.fundingRate !== null).length;
  const noMarks = perp.length > 0 && perp.every((p) => p.mark === null);

  return (
    <div className="page">
      <div className="panel">
        <h3>Basis and carry <small>perp against spot, one coin, {perp.length || 4} perp venues</small></h3>
        <div className="toolbar">
          {PERP_COINS.map((c) => <button key={c} className={c === base ? "active" : ""} onClick={() => setBase(c)}>{c}</button>)}
          <span className="dim small">
            refreshed every 20 s{readAt ? `, read ${new Date(readAt).toLocaleTimeString()}` : ""}
            {failAt && readAt && failAt > readAt ? ` · the read at ${new Date(failAt).toLocaleTimeString()} did not land, so this is the last good read` : ""}
          </span>
        </div>
        <p className="dim small">
          Basis is the perp mark over the spot quote in basis points. Carry is the annualised funding a short perp collects,
          minus a fee assumption, and nothing else. Measured: every price and funding rate here, with the time it was read.
          Assumed: {perInterval(FEE_PER_LEG)} taker fee per leg, four legs to open and close both sides, {(ROUND_TRIP_FEE * 100).toFixed(2)}% round trip,
          spread over a {HOLD_DAYS}-day hold. Not modelled: execution, the basis moving while you fill two legs, the cost of borrowing
          the spot leg, and the fact that funding flips. Research only: this panel cannot place an order and nothing in it is a recommendation.
        </p>
        <p className="dim small">
          This is the same spot rule the Futures table (F9) uses: the venue's own spot where this browser can read it,
          OKX's otherwise, both legs read in the same call. Spot legs are matched in USDT, because a USD quote is a different asset: a USD leg is used only when no USDT quote exists,
          and that row says so instead of mixing the two. Ranking: highest carry first, ties to the larger basis, and any row that could not be computed sorts last rather than as zero.
          Rows marked <span className="tag-cross">cross-venue</span> price a perp against another exchange's spot quote, which carries an
          extra assumption a same-venue row does not: two venues can diverge without either being wrong.
        </p>
        {busy && perp.length === 0 && <div className="dim">Reading funding and spot quotes...</div>}
        {!busy && perpAnswering === 0 && <div className="warn">No perp venue answered. That is a network result, not a market result.</div>}
        {!busy && noMarks && perpAnswering > 0 && <div className="warn">These venues returned funding but no mark price, so no basis can be computed from this read. That is a data gap here, not a zero basis.</div>}
        {rows.length > 0 && (
          <table className="basis">
            <thead>
              <tr>
                <th>perp venue</th><th>funding</th><th>interval</th><th>funding APR</th>
                <th>spot venue</th><th>spot</th><th>perp mark</th><th>basis</th><th>oldest leg</th><th>carry APR</th><th>note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.perpVenue} className={r.perp === null ? "unpriced" : r.sameVenue ? "" : "cross"}>
                  <td>{r.perpVenue}</td>
                  <td>{perInterval(r.fundingRate)}</td>
                  <td className="dim">{r.fundingRate === null ? "-" : `${r.intervalHours}h`}</td>
                  <td className={r.fundingApr === null ? "dim" : r.fundingApr >= 0 ? "up" : "down"}>{apr(r.fundingApr)}</td>
                  {/* A row with no perp price has nothing to price against, so it does not name a
                      spot leg or wear a cross-venue tag: that would describe a comparison that
                      was never made. */}
                  <td>
                    {r.perp === null ? <span className="dim">-</span> : (
                      <>
                        {r.spotVenue} <span className="dim small">{r.spotCcy}</span>
                        {!r.sameVenue && r.spotVenue !== "-" && <span className="tag-cross small">cross-venue</span>}
                      </>
                    )}
                  </td>
                  <td>{r.perp === null ? <span className="dim">-</span> : px(r.spot)}</td>
                  <td>{px(r.perp)}</td>
                  <td className={r.basisBps === null ? "dim" : r.basisBps >= 0 ? "up" : "down"}>{bps(r.basisBps)}</td>
                  {/* A row with no perp price has no basis, so it has no oldest leg either: the spot quote is fresh,
                      but "now" next to an empty basis reads as if this row were priced. */}
                  <td className="dim">{r.perp === null ? "-" : age(oldestLegAge(r, now))}</td>
                  <td className={r.carryApr === null ? "dim" : r.carryApr >= 0 ? "up" : "down"}>{apr(r.carryApr)}</td>
                  <td className="dim small" title={r.rawError ?? undefined}>{r.error ?? r.carryNote}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!busy && rows.length > 0 && usable.length === 0 && (
          <p className="warn small">No row could be computed, so there is no ranking to show. The notes column says why for each venue.</p>
        )}
        <p className="dim small">
          The basis column is an entry effect, not a return: a perp has no settlement date, so its basis does not converge on a
          schedule and folding it into the annual figure would invent something nothing delivers. Fees are assumed, not measured;
          check your own venue's fee schedule before believing the carry column.
        </p>
      </div>
    </div>
  );
}
