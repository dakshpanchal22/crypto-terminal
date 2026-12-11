import { ReadFailed } from "./Fresh";
import { Reading } from "./states";
import { useEffect, useMemo, useState } from "react";
import { cachedJson } from "./profile";
import { OPT_CCYS, atmIv, chainFor, dvolStats, dvolYearUrl, itmSide, expiries, fundingHistUrl, futuresUrl, maxPain, optionsUrl, parseDvol, parseFundingHist, parseFutures, parseOptions, putCallRatio, skew25, bsGreeks, smilePoints, spotOf, termStructure, type OptCcy, type Opt, type Fut } from "./options";
import { num0, usdShort } from "./format";

const f1 = (x: number | null, d = 1) => (x === null ? "n/a" : x.toFixed(d));
const usd0 = (x: number | null) => (x === null ? "n/a" : "$" + num0(x));
const ord = (n: number) => { const r = n % 100; const s = n % 10; return n + (r >= 11 && r <= 13 ? "th" : s === 1 ? "st" : s === 2 ? "nd" : s === 3 ? "rd" : "th"); };
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Spark({ pts, label }: { pts: number[]; label: string }) {
  if (pts.length < 2) return <div className="dim small">{label}: not enough data</div>;
  const lo = Math.min(...pts), hi = Math.max(...pts), w = 320, h = 60;
  const d = pts.map((v, i) => `${(i / (pts.length - 1)) * w},${h - ((v - lo) / (hi - lo || 1)) * (h - 4) - 2}`).join(" ");
  return <div><svg width={w} height={h} role="img" aria-label={label}><polyline fill="none" stroke="var(--accent, #ffb000)" strokeWidth="1.5" points={d} /></svg><div className="dim small">{label} (low {lo.toPrecision(4)}, high {hi.toPrecision(4)})</div></div>;
}

function Smile({ pts, spot }: { pts: { strike: number; iv: number }[]; spot: number | null }) {
  if (pts.length < 3 || spot === null) return <div className="dim small">Smile: not enough strikes with a two-sided quote for this expiry.</div>;
  const w = 640, h = 180, pad = 34;
  const xs = pts.map((p) => p.strike);
  const ivs = pts.map((p) => p.iv).sort((a, b) => a - b);
  const q = (f: number) => ivs[Math.min(ivs.length - 1, Math.max(0, Math.round((ivs.length - 1) * f)))];
  // The y axis runs over the 5th to 95th percentile of the smile, so one thin quote cannot flatten it.
  const y0 = q(0.05), y1 = q(0.95) > q(0.05) ? q(0.95) : q(0.05) + 1;
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const outside = pts.filter((p) => p.iv < y0 || p.iv > y1).length;
  const X = (v: number) => pad + ((v - x0) / (x1 - x0 || 1)) * (w - pad - 8);
  const Y = (v: number) => h - 22 - ((Math.min(Math.max(v, y0), y1) - y0) / (y1 - y0 || 1)) * (h - 40);
  return <svg width={w} height={h} role="img" aria-label="Implied volatility smile">
    <polyline fill="none" stroke="var(--accent, #ffb000)" strokeWidth="1.5" points={pts.map((p) => `${X(p.strike)},${Y(p.iv)}`).join(" ")} />
    {pts.map((p) => <circle key={p.strike} cx={X(p.strike)} cy={Y(p.iv)} r="2" fill="var(--accent, #ffb000)" />)}
    {spot >= x0 && spot <= x1 && <line x1={X(spot)} x2={X(spot)} y1={6} y2={h - 22} stroke="#888" strokeDasharray="3 3" />}
    <text x={pad} y={h - 6} fontSize="10" fill="#999">strike {num0(x0)} to {num0(x1)} (dashed line = index)</text>
    <text x={2} y={14} fontSize="10" fill="#999">{y1.toFixed(0)}%</text><text x={2} y={h - 24} fontSize="10" fill="#999">{y0.toFixed(0)}%</text>
    {outside > 0 && <text x={pad} y={12} fontSize="10" fill="#999">{outside} point{outside === 1 ? "" : "s"} outside the axis range, pinned to the edge</text>}
  </svg>;
}

export function OptionsView() {
  const [ccy, setCcy] = useState<OptCcy>("BTC");
  const [opts, setOpts] = useState<Opt[] | null>(null);
  const [futs, setFuts] = useState<Fut[] | null>(null);
  const [futsErr, setFutsErr] = useState<string | null>(null);
  const [futsStamp, setFutsStamp] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const [dvolYear, setDvolYear] = useState<{ t: number; v: number }[]>([]);
  const [optStamp, setOptStamp] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [dvolStamp, setDvolStamp] = useState<number | null>(null);
  const [fund, setFund] = useState<{ t: number; rate8h: number }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  // A blank sparkline with no reason is the worst outcome: name the feed that did not answer.
  const [dvolErr, setDvolErr] = useState<string | null>(null);
  const [fundErr, setFundErr] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);

  useEffect(() => {
    let dead = false; const now = Date.now();
    setOpts(null); setFuts(null); setDvolYear([]); setFund([]); setErr(null); setTag(null); setOptStamp(null); setDvolStamp(null); setDvolErr(null); setFundErr(null); setFutsErr(null);
    cachedJson<unknown>(optionsUrl(ccy), 60_000).then(({ data, fetchedAt }) => { if (!dead) { setOpts(parseOptions(data)); setOptStamp(fetchedAt); setFailAt(null); } }).catch((e) => { if (!dead) { setErr(String(e.message ?? e)); setFailAt(Date.now()); } });
    cachedJson<unknown>(futuresUrl(ccy), 60_000)
      .then(({ data, fetchedAt }) => { if (!dead) { setFuts(parseFutures(data, Date.now())); setFutsStamp(fetchedAt); setFutsErr(null); } })
      .catch((e) => { if (!dead) setFutsErr(String((e as Error)?.message ?? e).slice(0, 60)); });
    cachedJson<unknown>(dvolYearUrl(ccy, now), 1_800_000).then(({ data, fetchedAt }) => { if (!dead) { setDvolYear(parseDvol(data)); setDvolStamp(fetchedAt); setDvolErr(null); } }).catch((e) => { if (!dead) setDvolErr(String(e?.message ?? e)); });
    cachedJson<unknown>(fundingHistUrl(ccy, now), 300_000).then(({ data }) => { if (!dead) { setFund(parseFundingHist(data)); setFundErr(null); } }).catch((e) => { if (!dead) setFundErr(String(e?.message ?? e)); });
    return () => { dead = true; };
  }, [ccy, retry]);

  const now = Date.now();
  const exps = useMemo(() => (opts ? expiries(opts).filter((e) => e.ms > now) : []), [opts]);
  const cur = tag ?? exps[0]?.tag ?? null;
  const spot = opts ? spotOf(opts) : null;
  const chain = useMemo(() => (opts && cur ? chainFor(opts, cur) : []), [opts, cur]);
  const term = useMemo(() => (opts ? termStructure(opts, now) : []), [opts]);
  const mp = maxPain(chain);
  const band = spot ? chain.filter((s) => Math.abs(s.strike / spot - 1) <= 0.25) : chain;
  const maxOi = Math.max(1, ...band.map((s) => Math.max(s.call?.oi ?? 0, s.put?.oi ?? 0)));
  const days = exps.find((e) => e.tag === cur) ? (exps.find((e) => e.tag === cur)!.ms - now) / 86400000 : 0;
  const smile = useMemo(() => smilePoints(chain, spot), [chain, spot]);
  const rr = useMemo(() => skew25(chain, spot, days), [chain, spot, days]);
  const ds = useMemo(() => dvolStats(dvolYear), [dvolYear]);
  const [greeks, setGreeks] = useState(false);
  const sel = opts && cur ? opts.filter((x) => x.expiryTag === cur) : [];

  return (
    <div className="page">
      <div className="panel">
        <h3>Options and futures curve <small>Deribit public data, cached 1 min</small></h3>
        <div className="warn">Research view only, no trading. Deribit is one venue, so this is not the whole options market. Only BTC and ETH options were available. Max pain and skew are rough heuristics, not forecasts.</div>
        <div className="toolbar">
          {OPT_CCYS.map((c) => <button key={c} className={ccy === c ? "active" : ""} onClick={() => setCcy(c)}>{c}</button>)}
          {exps.length > 0 && <select aria-label="Expiry" value={cur ?? ""} onChange={(e) => setTag(e.target.value)}>{exps.map((e) => <option key={e.tag} value={e.tag}>{e.tag} ({((e.ms - now) / 86400000).toFixed(1)}d)</option>)}</select>}
        </div>
        <div className="dim small">{optStamp === null
          ? (err ? <ReadFailed what="Deribit option quotes" why={err} onRetry={() => setRetry((n) => n + 1)} /> : "reading Deribit quotes...")
          : `quotes read at ${hhmm(optStamp)} local, cached 60s`}
          {ds.points > 0 && dvolStamp !== null ? ` · volatility index read at ${hhmm(dvolStamp)} local, ${ds.points} daily closes` : ""}
          {failAt && optStamp && failAt > optStamp ? ` · the read at ${hhmm(failAt)} local did not land, so this is the last good read` : ""}
          {rr.putStrike !== null && rr.callStrike !== null ? ` · 25-delta legs: put ${num0(rr.putStrike)}, call ${num0(rr.callStrike)}` : ""}
        </div>
        {/* The failure is said once: ReadFailed above when there is nothing held, and the stamp line's own note when a
            later read misses. Printing the request's error text here as well was a second voice and a raw string. */}
        {!opts && !err && <Reading what="Deribit option quotes" onRetry={() => setRetry((n) => n + 1)} />}
        {opts && opts.length === 0 && <div className="warn">Deribit returned no options for {ccy}.</div>}
        {opts && opts.length > 0 && <>
          <div className="stats">
            <span>Index <b>{usd0(spot)}</b> <span className="dim small">Deribit, options book{optStamp !== null ? ` read ${hhmm(optStamp)}` : ""}</span></span>
            <span>All-expiry put/call OI <b>{f1(putCallRatio(opts), 2)}</b></span>
            <span>{cur} put/call OI <b>{f1(putCallRatio(sel), 2)}</b></span>
            <span>{cur} ATM IV <b>{f1(atmIv(chain, spot))}%</b></span>
            <span>{cur} max pain <b>{mp === null ? (sel.length > 0 && sel.every((x) => x.oi === 0) ? "none: this expiry has no open interest" : "n/a") : usd0(mp)}</b></span>
            <span>{cur} 25-delta risk reversal (call IV minus put IV) <b>{rr.rr === null ? "n/a" : (rr.rr > 0 ? "+" : "") + f1(rr.rr)} pts</b></span>
            <span>{cur} 25-delta butterfly <b>{rr.butterfly === null ? "n/a" : (rr.butterfly > 0 ? "+" : "") + f1(rr.butterfly)} pts</b></span>
          </div>
          <h4>IV term structure</h4>
          <table><thead><tr><th>Expiry</th><th>Days</th><th>ATM IV %</th><th>Put/call OI</th><th>Max pain</th><th>OI ({ccy})</th></tr></thead><tbody>
            {term.map((t) => <tr key={t.tag}><td>{t.tag}</td><td>{t.days.toFixed(1)}</td><td>{f1(t.atmIv)}</td><td>{f1(t.putCall, 2)}</td><td>{t.maxPain === null ? (t.oi === 0 ? "none: no open interest" : "n/a") : usd0(t.maxPain)}</td><td>{num0(t.oi)}</td></tr>)}
          </tbody></table>
          <h4>IV smile {cur} <small>out-of-the-money options only (puts below the index, calls above), and only strikes with both a bid and an ask, so an ask-only quote cannot flatten the curve</small></h4>
          <Smile pts={smile} spot={spot} />
          <h4>Chain {cur} <label className="small"><input type="checkbox" checked={greeks} onChange={(e) => setGreeks(e.target.checked)} /> show Greeks</label> <small>strikes within 25% of the index. In-the-money IVs are dimmed: Deribit reports a model mark IV there, not a tradeable quote. Prices are mark values in USD, OI in {ccy} and 24h volume in {ccy} contracts.{greeks ? ` Greeks are Black-Scholes at zero interest, computed here from mark IV (not Deribit's own), per 1 ${ccy}, vega per vol point. Hidden under 6 hours to expiry.` : ""}</small></h4>
          <table className="chain"><thead><tr><th>Call OI / 24h vol</th><th>Call IV</th><th>Call bid / ask</th><th>Strike</th>{greeks && <th>C delta</th>}{greeks && <th>P delta</th>}{greeks && <th>Gamma</th>}{greeks && <th>Vega</th>}{greeks && <th>Theta/d</th>}<th>Put bid / ask</th><th>Put IV</th><th>Put OI / 24h vol</th></tr></thead><tbody>
            {band.map((s) => <tr key={s.strike} className={mp === s.strike ? "sel" : ""}>
              <td className="up">{s.call ? `${s.call.oi.toFixed(1)} / ${s.call.volume.toFixed(1)}` : "-"}<i style={{ display: "block", height: 3, width: `${((s.call?.oi ?? 0) / maxOi) * 100}%`, background: "currentColor" }} /></td>
              <td className={itmSide(s.strike, spot) === "call" ? "dim" : ""} title={itmSide(s.strike, spot) === "call" ? "In the money: this is Deribit's model mark IV, not a market quote" : undefined}>{f1(s.call?.markIv ?? null)}</td><td className="dim">{s.call ? `${f1(s.call.bid, 0)} / ${f1(s.call.ask, 0)}` : "-"}</td>
              <td><b>{num0(s.strike)}</b>{mp === s.strike ? " (max pain)" : ""}</td>
              {greeks && (() => { const gc = spot && s.call?.markIv ? bsGreeks(spot, s.strike, days, s.call.markIv, "C") : null; const gp = spot && s.put?.markIv ? bsGreeks(spot, s.strike, days, s.put.markIv, "P") : null; const g = gc ?? gp; return <><td>{gc ? gc.delta.toFixed(2) : "n/a"}</td><td>{gp ? gp.delta.toFixed(2) : "n/a"}</td><td>{g ? g.gamma.toExponential(1) : "n/a"}</td><td>{g ? g.vegaPer1.toFixed(1) : "n/a"}</td><td>{g ? g.thetaPerDay.toFixed(1) : "n/a"}</td></>; })()}
              <td className="dim">{s.put ? `${f1(s.put.bid, 0)} / ${f1(s.put.ask, 0)}` : "-"}</td><td className={itmSide(s.strike, spot) === "put" ? "dim" : ""} title={itmSide(s.strike, spot) === "put" ? "In the money: this is Deribit's model mark IV, not a market quote" : undefined}>{f1(s.put?.markIv ?? null)}</td>
              <td className="down">{s.put ? `${s.put.oi.toFixed(1)} / ${s.put.volume.toFixed(1)}` : "-"}<i style={{ display: "block", height: 3, width: `${((s.put?.oi ?? 0) / maxOi) * 100}%`, background: "currentColor" }} /></td></tr>)}
          </tbody></table>
        </>}
      </div>
      <div className="panel">
        <h3>Futures curve and basis <small>Deribit {ccy} futures. Basis is annualised from mark vs index.</small></h3>
        <div className="dim small">The Index column here and the Index figure above the chain are both Deribit's index price, but they come from two different Deribit books read a moment apart{futsStamp !== null && optStamp !== null ? ` (futures book read ${hhmm(futsStamp)}, options book read ${hhmm(optStamp)})` : ""}, so they can differ by a few tens of dollars. Neither is stale; each belongs to the read it came with.</div>
        {!futs && futsErr && <ReadFailed what="the Deribit futures curve" why={futsErr} onRetry={() => setRetry((n) => n + 1)} />}
        {!futs && !futsErr && <Reading what="the Deribit futures curve" onRetry={() => setRetry((n) => n + 1)} />}
        {futs && futs.length === 0 && <div className="warn">Futures unavailable.</div>}
        {futs && futs.length > 0 && <table><thead><tr><th>Contract</th><th>Days</th><th>Mark</th><th>Index (futures read)</th><th>Basis</th><th>Basis annualised</th><th>OI</th><th>24h volume</th></tr></thead><tbody>
          {futs.map((x) => <tr key={x.name}><td>{x.name}</td><td>{x.days === null ? "perp" : x.days.toFixed(1)}</td><td>{usd0(x.mark)}</td><td>{usd0(x.index)}</td><td>{f1(x.basisPct, 3)}%</td><td>{x.basisApr === null ? "n/a" : f1(x.basisApr, 1) + "%"}</td><td>{usdShort(x.oiUsd)}</td><td>{usdShort(x.volUsd)}</td></tr>)}
        </tbody></table>}
      </div>
      <div className="panel">
        <h3>Volatility index and funding history <small>volatility index: daily closes for the past year. funding: hourly, last 7 days</small></h3>
        <div className="stats">
          <span>DVOL <b>{f1(ds.last, 1)}</b></span>
          <span>Past-year percentile <b>{ds.percentile === null ? "n/a" : ord(ds.percentile)}</b></span>
          <span>Past-year range <b>{ds.low === null ? "n/a" : `${f1(ds.low, 1)} to ${f1(ds.high, 1)}`}</b></span>
          {/* Zero is a claim. With the volatility index unread there are no closes to count, and printing 0 would say
              the index has no history rather than that the read did not land. */}
          <span>Daily closes used <b>{dvolErr ? "unknown, the read did not land" : ds.points}</b></span>
        </div>
        <div className="toolbar" style={{ gap: 24, flexWrap: "wrap" }}>
          {dvolYear.length > 0 && <Spark pts={dvolYear.map((d) => d.v)} label={`Deribit ${ccy} volatility index (DVOL), daily close, past year`} />}
          {fund.length > 0 && <Spark pts={fund.map((d) => d.rate8h * 100)} label={`${ccy}-PERPETUAL funding, % per 8h (Deribit)`} />}
        </div>
        {dvolYear.length === 0 && (
          <p className={dvolErr ? "small warn" : "small dim"}>
            {dvolErr
              ? <>Deribit&rsquo;s volatility index did not answer, so there is no DVOL line rather than a filled-in one.{" "}<button onClick={() => setRetry((n) => n + 1)}>Try again</button></>
              : <Reading what="Deribit's volatility index" onRetry={() => setRetry((n) => n + 1)} />}
          </p>
        )}
        {fund.length === 0 && (
          <p className={fundErr ? "small warn" : "small dim"}>
            {fundErr
              ? <>Deribit&rsquo;s funding history did not answer, so there is no funding line rather than a guessed one.{" "}<button onClick={() => setRetry((n) => n + 1)}>Try again</button></>
              : <Reading what="Deribit's funding history" onRetry={() => setRetry((n) => n + 1)} />}
          </p>
        )}
      </div>
    </div>
  );
        }
