// Liquidations panel: forced closes on OKX and Gate (public data).
//
// Two facts decide what this panel may print. A row is one FILL, not one order, and an order filled in pieces
// arrives as several rows. And the record cap is per request, so the window each venue's answer covers is different:
// on OKX a hundred records is about two and a half minutes of BTC, on Gate it is closer to an hour. So there is no
// combined total here. Each venue is shown with the count it reported, the span those records cover, and the rate
// that implies, because a rate is the only figure that survives being put next to another venue's rate.
import { Fragment, useEffect, useRef, useState } from "react";
import { Fresh, ReadFailed } from "./Fresh";
import { Reading } from "./states";
import { liqVerdict } from "./liquidations";
import {
  absorb, cascade, cascadeTone, fetchLiquidationSamples, fetchLiquidationsMany, fillsPerMinute, formatUsd,
  readBuffer, sampleSpan, spanText, type VenueBuffer, type VenueSample,
} from "./liquidations";
import { useOnScreen } from "./polling";

const MAJORS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const POLL_MS = 60000;

const rate = (n: number | null) => (n === null ? "-" : n >= 10 ? n.toFixed(0) : n.toFixed(1));

export function LiquidationsPanel({ symbol }: { symbol: string }) {
  const [samples, setSamples] = useState<VenueSample[] | null>(null);
  const [buffers, setBuffers] = useState<Record<string, VenueBuffer>>({});
  const [majors, setMajors] = useState<{ liqs: Awaited<ReturnType<typeof fetchLiquidationsMany>>["liqs"]; errors: string[] } | null>(null);
  const [seenAt, setSeenAt] = useState(0);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const onScreen = useOnScreen();
  // The buffer is per pair: switching symbol starts a new "since this page opened" for the pair now on screen.
  const symbolRef = useRef(symbol);

  useEffect(() => {
    let cancelled = false;
    if (symbolRef.current !== symbol) {
      symbolRef.current = symbol;
      setBuffers({});
      setSamples(null);
      setSeenAt(0);
    }
    if (!onScreen) return;
    const load = () => {
      const now = Date.now();
      fetchLiquidationSamples(symbol)
        .then((r) => {
          if (cancelled) return;
          setSamples(r);
          setSeenAt(now);
          setFailAt(null);
          setBuffers((prev) => {
            const next: Record<string, VenueBuffer> = { ...prev };
            for (const s of r) {
              // A venue that did not answer adds nothing and keeps its buffer, so a failed poll is a gap rather than
              // a reset that would quietly restart the accumulation.
              if (s.error) continue;
              next[s.venue] = absorb(prev[s.venue], s.venue, s.fills, now, POLL_MS);
            }
            return next;
          });
        })
        .catch(() => {
          // A rejected read used to leave the panel saying "reading liquidations" forever.
          if (cancelled) return;
          setSamples([]);
          setFailAt(Date.now());
        });
    };
    load();
    const loadMajors = () =>
      fetchLiquidationsMany(MAJORS)
        .then((r) => { if (!cancelled) setMajors({ liqs: r.liqs, errors: r.errors }); })
        .catch(() => { if (!cancelled) setMajors({ liqs: [], errors: ["all three majors"] }); });
    loadMajors();
    const t = setInterval(load, POLL_MS);
    const t2 = setInterval(loadMajors, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
      clearInterval(t2);
    };
  }, [symbol, retry, onScreen]);

  const now = Date.now();
  const answered = samples ? samples.filter((s) => !s.error) : [];
  const failed = samples ? samples.filter((s) => s.error) : [];
  const partials = answered.reduce((n, s) => n + s.partials, 0);
  const unvalued = answered.reduce((n, s) => n + s.unvalued, 0);

  return (
    <div className="panel liq">
      <h3>Liquidations <span className="dim">(fills, per venue)</span></h3>
      {majors && (() => {
        const c = cascade(majors.liqs, now);
        const fresh = majors.liqs.length ? Math.round((now - Math.max(...majors.liqs.map((l) => l.time))) / 1000) : null;
        return (
          <div className="small" style={{ marginBottom: 6 }}>
            <b className={c.verdict === "forced" ? "down" : c.verdict === "elevated" ? undefined : "dim"}>Cascade read:</b>{" "}
            <span className={c.verdict === "forced" ? "down" : "dim"}>{cascadeTone(c, { unavailable: majors.errors, pairs: "BTC, ETH and SOL" })}</span>
            <div className="dim">
              Built from {majors.liqs.length} venue records across those three pairs{seenAt ? `, newest ${fresh === null ? "none" : `${fresh}s`} old when last polled` : ""}.
              The table below is the one pair on screen, which is why its counts are smaller.
              OKX and Gate publish liquidations over REST, polled once a minute, so a cascade inside the last few seconds may not be in this count yet. Nothing is smoothed or filled in.
              {majors.errors.length ? ` Unavailable: ${majors.errors.join(", ")}.` : ""}
            </div>
          </div>
        );
      })()}

      {!samples && !failAt && <Reading what="liquidations from the venues" onRetry={() => setRetry((n) => n + 1)} />}
      {!samples && failAt && <ReadFailed what="liquidations from the venues" why="both venues did not answer" onRetry={() => setRetry((n) => n + 1)} />}

      {samples && !failAt && liqVerdict(samples) === "all-failed" && (
        <p className="small warn">
          No venue answered, so nothing here is current and nothing is a zero.{" "}
          <button onClick={() => setRetry((n) => n + 1)}>Try again</button>
        </p>
      )}
      {samples && !failAt && liqVerdict(samples) === "empty" && (
        <p className="small dim">
          The venues answered and reported no liquidations in this window. That is an empty result, not a failure.
        </p>
      )}

      {samples && (
        <>
          {/* Two lines per venue, because the two numbers this panel exists for are long and short and they were
              being clipped: at 1440 the six-column table was 351px inside a 291px panel and the short figure rendered
              as "$96". The venue line carries the count and the window it covers; the figures sit on the line beneath,
              right-aligned, with the units in the header. Nothing scrolls sideways. */}
          <table className="deriv-table liq-table">
            <thead>
              <tr><th>{symbol.replace("USDT", "-USDT")}: venue, fills, window</th><th className="r">Longs ($)</th><th className="r">Shorts ($)</th></tr>
            </thead>
            <tbody>
              {samples.map((s) => {
                // No raw error string: what the browser said is not a fact about the venue, and the useful part is that its fills
                // are missing from the count above.
                if (s.error) return <tr key={s.venue}><td colSpan={3} className="dim small">{s.venue}: no answer, so its fills are missing from this count.</td></tr>;
                const span = sampleSpan(s.fills);
                const perMin = fillsPerMinute(s.fills.length, span.ms);
                let longUsd = 0, shortUsd = 0;
                for (const f of s.fills) { if (f.side === "long") longUsd += f.usd; else shortUsd += f.usd; }
                return (
                  <Fragment key={s.venue}>
                    <tr className="liq-venue">
                      <td colSpan={3}>
                        <b>{s.venue}</b>{s.capped ? <span className="dim" title="the venue returned as many records as the request asked for, so the window ends at the cap"> *</span> : null}{" "}
                        {s.fills.length === 0 ? "nothing reported" : `${s.fills.length} fills in ${spanText(span.ms)}${s.capped ? " (capped)" : ""}`}
                        {perMin === null ? "" : `, ${rate(perMin)}/min`}
                      </td>
                    </tr>
                    <tr>
                      <td />
                      <td className="r down">{formatUsd(longUsd)}</td>
                      <td className="r up">{formatUsd(shortUsd)}</td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="small dim">
            Reported in this window: each venue's own last answer, with the span those records cover. The two windows are not
            the same length, so the counts are not comparable and are not added together: OKX's {samples[0]?.limit ?? 100} records
            cover minutes, Gate's {samples[0]?.limit ?? 100} can cover an hour. A venue marked * had its window cut by that cap
            rather than by a quiet market. This panel reads OKX and Gate only, so it is not the whole market.
            {partials > 0 ? ` One order can appear as more than one row when it fills in pieces: ${partials} of the ${answered.reduce((n, s) => n + s.fills.length, 0)} rows here are partial fills of a larger order.` : ""}
            {unvalued > 0 ? ` ${unvalued} rows could not be priced and are left out of the totals.` : ""}
            {failed.length ? ` Unavailable: ${failed.map((s) => s.venue).join(", ")}.` : ""}
          </p>
        </>
      )}

      {samples && Object.keys(buffers).length > 0 && (
        <div className="small" style={{ marginTop: 6 }}>
          <b>Since this page opened:</b>
          <ul style={{ margin: "2px 0 0 16px", padding: 0 }}>
            {Object.values(buffers).map((b) => {
              const r = readBuffer(b, now);
              const dur = r.minutes < 1 ? "under a minute" : `${Math.round(r.minutes)} min`;
              // The seed and what this tab added never share a sentence's arithmetic. The first poll carries the
              // venue's own capped window, which has nothing to do with how long this tab has been open, so it is
              // named as that and the added fills get the tab's own elapsed time and their own rate.
              const gaps = r.gaps > 0 ? `, and polling stopped ${r.gaps === 1 ? "once" : `${r.gaps} times`} so that time is missing` : "";
              // Whether the seed was cut by the record cap is the venue's own fact, the same one the table marks with
              // an asterisk. Saying "capped" for a venue that returned seven records tells the reader a number was cut
              // when it was not, on the panel whose job is to say which numbers were cut.
              const capped = samples?.find((x) => x.venue === b.venue)?.capped === true;
              const from = capped ? "the venue's capped window" : "the venue's window";
              if (r.added === 0) {
                return (
                  <li key={b.venue}>
                    {b.venue}: {r.seeded} fills from {from}, nothing added yet since this tab opened{gaps}.
                  </li>
                );
              }
              return (
                <li key={b.venue}>
                  {b.venue}: {r.fills} fills, {r.added} of them while this tab was open over {dur}
                  {r.perMin === null ? "" : ` (${r.perMin >= 10 ? r.perMin.toFixed(0) : r.perMin.toFixed(1)}/min observed)`}
                  {gaps}; {formatUsd(r.longUsd)} long / {formatUsd(r.shortUsd)} short across the total.
                </li>
              );
            })}
          </ul>
          <div className="dim">
            The first poll brings the venue's own last answer, capped at {samples?.[0]?.limit ?? 100} records; everything after
            that is what this tab watched arrive. Neither is a market total: the venues publish none, so the only longer window
            is one built by watching, and a closed tab starts again from zero.
          </div>
        </div>
      )}

      {/* Age of the last good read only: the failure is said once, above, so the footer does not repeat it. */}
      <Fresh at={seenAt || null} every="1 min" onRetry={() => setRetry((n) => n + 1)} />
      <p className="small dim">Venues return only their latest records, so a busy minute can be cut by the record cap. A row is a fill: one order filled in pieces counts once per piece.</p>
    </div>
  );
}
