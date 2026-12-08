import { useEffect, useMemo, useState } from "react";
import { cachedJson } from "./profile";
import { OPT_CCYS, atmIv, chainFor, dvolUrl, expiries, fundingHistUrl, futuresUrl, maxPain, optionsUrl, parseDvol, parseFundingHist, parseFutures, parseOptions, putCallRatio, skew10, bsGreeks, smilePoints, spotOf, termStructure, type OptCcy, type Opt, type Fut } from "./options";
import { usdShort } from "./format";

const f1 = (x: number | null, d = 1) => (x === null ? "n/a" : x.toFixed(d));
const usd0 = (x: number | null) => (x === null ? "n/a" : "$" + x.toLocaleString("en-US", { maximumFractionDigits: 0 }));

function Spark({ pts, label }: { pts: number[]; label: string }) {
  if (pts.length < 2) return <div className="dim small">{label}: not enough data</div>;
  const lo = Math.min(...pts), hi = Math.max(...pts), w = 320, h = 60;
  const d = pts.map((v, i) => `${(i / (pts.length - 1)) * w},${h - ((v - lo) / (hi - lo || 1)) * (h - 4) - 2}`).join(" ");
  return <div><svg width={w} height={h} role="img" aria-label={label}><polyline fill="none" stroke="var(--accent, #ffb000)" strokeWidth="1.5" points={d} /></svg><div className="dim small">{label} (low {lo.toPrecision(4)}, high {hi.toPrecision(4)})</div></div>;
}

function Smile({ pts, spot }: { pts: { strike: number; iv: number }[]; spot: number | null }) {
  if (pts.length < 3 || spot === null) return <div className="dim small">Smile: not enough strikes with IV for this expiry.</div>;
  const w = 640, h = 180, pad = 34;
  const xs = pts.map((p) => p.strike), ys = pts.map((p) => p.iv);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = (v: number) => pad + ((v - x0) / (x1 - x0 || 1)) * (w - pad - 8);
  const Y = (v: number) => h - 22 - ((v - y0) / (y1 - y0 || 1)) * (h - 40);
  return <svg width={w} height={h} role="img" aria-label="Implied volatility smile">
    <polyline fill="none" stroke="var(--accent, #ffb000)" strokeWidth="1.5" points={pts.map((p) => `${X(p.strike)},${Y(p.iv)}`).join(" ")} />
    {pts.map((p) => <circle key={p.strike} cx={X(p.strike)} cy={Y(p.iv)} r="2" fill="var(--accent, #ffb000)" />)}
    {spot >= x0 && spot <= x1 && <line x1={X(spot)} x2={X(spot)} y1={6} y2={h - 22} stroke="#888" strokeDasharray="3 3" />}
    <text x={pad} y={h - 6} fontSize="10" fill="#999">strike {x0.toLocaleString("en-US")} to {x1.toLocaleString("en-US")} (dashed line = index)</text>
    <text x={2} y={14} fontSize="10" fill="#999">{y1.toFixed(0)}%</text><text x={2} y={h - 24} fontSize="10" fill="#999">{y0.toFixed(0)}%</text>
  </svg>;
}

export function OptionsView() {
  const [ccy, setCcy] = useState<OptCcy>("BTC");
  const [opts, setOpts] = useState<Opt[] | null>(null);
  const [futs, setFuts] = useState<Fut[] | null>(null);
  const [dvol, setDvol] = useState<{ t: number; v: number }[]>([]);
  const [fund, setFund] = useState<{ t: number; rate8h: number }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);

  useEffect(() => {
    let dead = false; const now = Date.now();
    setOpts(null); setFuts(null); setDvol([]); setFund([]); setErr(null); setTag(null);
    cachedJson<unknown>(optionsUrl(ccy), 60_000).then(({ data }) => { if (!dead) setOpts(parseOptions(data)); }).catch((e) => { if (!dead) setErr(String(e.message ?? e)); });
    cachedJson<unknown>(futuresUrl(ccy), 60_000).then(({ data }) => { if (!dead) setFuts(parseFutures(data, Date.now())); }).catch(() => { if (!dead) setFuts([]); });
    cachedJson<unknown>(dvolUrl(ccy, now), 300_000).then(({ data }) => { if (!dead) setDvol(parseDvol(data)); }).catch(() => {});
    cachedJson<unknown>(fundingHistUrl(ccy, now), 300_000).then(({ data }) => { if (!dead) setFund(parseFundingHist(data)); }).catch(() => {});
    return () => { dead = true; };
  }, [ccy]);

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
        {err && <div className="warn">Options unavailable: {err}</div>}
        {!opts && !err && <div className="dim">Loading...</div>}
        {opts && opts.length === 0 && <div className="warn">Deribit returned no options for {ccy}.</div>}
        {opts && opts.length > 0 && <>
          <div className="stats">
            <span>Index <b>{usd0(spot)}</b></span>
            <span>All-expiry put/call OI <b>{f1(putCallRatio(opts), 2)}</b></span>
            <span>{cur} put/call OI <b>{f1(putCallRatio(sel), 2)}</b></span>
            <span>{cur} ATM IV <b>{f1(atmIv(chain, spot))}%</b></span>
            <span>{cur} max pain <b>{usd0(mp)}</b></span>
            <span>{cur} skew (10% put IV minus 10% call IV) <b>{f1(skew10(chain, spot))} pts</b></span>
          </div>
          <h4>IV term structure</h4>
          <table><thead><tr><th>Expiry</th><th>Days</th><th>ATM IV %</th><th>Put/call OI</th><th>Max pain</th><th>OI ({ccy})</th></tr></thead><tbody>
            {term.map((t) => <tr key={t.tag}><td>{t.tag}</td><td>{t.days.toFixed(1)}</td><td>{f1(t.atmIv)}</td><td>{f1(t.putCall, 2)}</td><td>{usd0(t.maxPain)}</td><td>{t.oi.toLocaleString("en-US", { maximumFractionDigits: 0 })}</td></tr>)}
          </tbody></table>
          <h4>IV smile {cur} <small>out-of-the-money options only: puts below the index, calls above</small></h4>
          <Smile pts={smile} spot={spot} />
          <h4>Chain {cur} <label className="small"><input type="checkbox" checked={greeks} onChange={(e) => setGreeks(e.target.checked)} /> show Greeks</label> <small>strikes within 25% of the index. Prices are mark values in USD, OI in {ccy}.{greeks ? ` Greeks are Black-Scholes at zero interest, computed here from mark IV (not Deribit's own), per 1 ${ccy}, vega per vol point. Hidden under 6 hours to expiry.` : ""}</small></h4>
          <table className="chain"><thead><tr><th>Call OI</th><th>Call IV</th><th>Call bid / ask</th><th>Strike</th>{greeks && <th>C delta</th>}{greeks && <th>P delta</th>}{greeks && <th>Gamma</th>}{greeks && <th>Vega</th>}{greeks && <th>Theta/d</th>}<th>Put bid / ask</th><th>Put IV</th><th>Put OI</th></tr></thead><tbody>
            {band.map((s) => <tr key={s.strike} className={mp === s.strike ? "sel" : ""}>
              <td className="up">{s.call ? s.call.oi.toFixed(1) : "-"}<i style={{ display: "block", height: 3, width: `${((s.call?.oi ?? 0) / maxOi) * 100}%`, background: "currentColor" }} /></td>
              <td>{f1(s.call?.markIv ?? null)}</td><td className="dim">{s.call ? `${f1(s.call.bid, 0)} / ${f1(s.call.ask, 0)}` : "-"}</td>
              <td><b>{s.strike.toLocaleString("en-US")}</b>{mp === s.strike ? " (max pain)" : ""}</td>
              {greeks && (() => { const gc = spot && s.call?.markIv ? bsGreeks(spot, s.strike, days, s.call.markIv, "C") : null; const gp = spot && s.put?.markIv ? bsGreeks(spot, s.strike, days, s.put.markIv, "P") : null; const g = gc ?? gp; return <><td>{gc ? gc.delta.toFixed(2) : "n/a"}</td><td>{gp ? gp.delta.toFixed(2) : "n/a"}</td><td>{g ? g.gamma.toExponential(1) : "n/a"}</td><td>{g ? g.vegaPer1.toFixed(1) : "n/a"}</td><td>{g ? g.thetaPerDay.toFixed(1) : "n/a"}</td></>; })()}
              <td className="dim">{s.put ? `${f1(s.put.bid, 0)} / ${f1(s.put.ask, 0)}` : "-"}</td><td>{f1(s.put?.markIv ?? null)}</td>
              <td className="down">{s.put ? s.put.oi.toFixed(1) : "-"}<i style={{ display: "block", height: 3, width: `${((s.put?.oi ?? 0) / maxOi) * 100}%`, background: "currentColor" }} /></td></tr>)}
          </tbody></table>
        </>}
      </div>
      <div className="panel">
        <h3>Futures curve and basis <small>Deribit {ccy} futures. Basis is annualised from mark vs index.</small></h3>
        {!futs && <div className="dim">Loading...</div>}
        {futs && futs.length === 0 && <div className="warn">Futures unavailable.</div>}
        {futs && futs.length > 0 && <table><thead><tr><th>Contract</th><th>Days</th><th>Mark</th><th>Index</th><th>Basis</th><th>Basis annualised</th><th>OI</th><th>24h volume</th></tr></thead><tbody>
          {futs.map((x) => <tr key={x.name}><td>{x.name}</td><td>{x.days === null ? "perp" : x.days.toFixed(1)}</td><td>{usd0(x.mark)}</td><td>{usd0(x.index)}</td><td>{f1(x.basisPct, 3)}%</td><td>{x.basisApr === null ? "n/a" : f1(x.basisApr, 1) + "%"}</td><td>{usdShort(x.oiUsd)}</td><td>{usdShort(x.volUsd)}</td></tr>)}
        </tbody></table>}
      </div>
      <div className="panel">
        <h3>Volatility index and funding history <small>last 7 days, hourly</small></h3>
        <div className="toolbar" style={{ gap: 24, flexWrap: "wrap" }}>
          <Spark pts={dvol.map((d) => d.v)} label={`Deribit ${ccy} volatility index (DVOL)`} />
          <Spark pts={fund.map((d) => d.rate8h * 100)} label={`${ccy}-PERPETUAL funding, % per 8h (Deribit)`} />
        </div>
      </div>
    </div>
  );
}
