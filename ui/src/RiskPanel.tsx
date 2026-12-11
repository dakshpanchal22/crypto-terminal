// Risk panel: position-size calculator and exposure of the paper account (fake money).
import { useEffect, useRef, useState } from "react";
import { appendSample, bookRisk, DEFAULT_MMR_PCT, exposure, liquidationPrice, maxDrawdown, mmrFromInput, positionSize, riskReward, type EquitySample } from "./risk";
import { equity as paperEquity, PaperAccount } from "./paper";
import { useOnScreen } from "./polling";

const SAMPLE_KEY = "ct-paper-equity-v1";
const f = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function RiskPanel({ symbol, price, prices }: { symbol: string; price: number; prices: Record<string, number> }) {
  const [eq, setEq] = useState("10000");
  const [risk, setRisk] = useState("1");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  // Per side, percent. The venues' taker rates differ (0.02% to 0.10%), and the size depends on it, so the
  // rate is an input with a visible default rather than a number buried in the maths.
  const [fee, setFee] = useState("0.10");
  const [side, setSide] = useState<"long" | "short">("long");
  const [target, setTarget] = useState("");
  const [lev, setLev] = useState("10");
  // The maintenance margin is the one number in the liquidation estimate that differs by venue and by size, so it is
  // an input with a visible default rather than a constant buried in the maths.
  const [mmr, setMmr] = useState("0.5");
  const [acc, setAcc] = useState<PaperAccount | null>(null);
  const onScreen = useOnScreen();

  useEffect(() => {
    if (!onScreen) return;
    const read = () => {
      try {
        setAcc(JSON.parse(localStorage.getItem("ct-paper-v1") ?? "") as PaperAccount);
      } catch {
        setAcc(null);
      }
    };
    read();
    const t = setInterval(read, 3000);
    return () => clearInterval(t);
  }, [onScreen]);

  const [samples, setSamples] = useState<EquitySample[]>(() => {
    try {
      const j = JSON.parse(localStorage.getItem(SAMPLE_KEY) ?? "[]");
      return Array.isArray(j) ? j.filter((x: any) => x && Number.isFinite(x.t) && Number.isFinite(x.equity)) : [];
    } catch { return []; }
  });
  // One equity sample a minute while this panel is open. That is the only track record it has: it is not a full
  // history of the account, and the panel says so where the drawdown is printed.
  const live = useRef({ acc, prices });
  live.current = { acc, prices };
  useEffect(() => {
    // "One sample a minute while this panel is open" is what the panel promises, so a hidden panel stops
    // writing samples rather than filling the series with hours it was not showing.
    if (!onScreen) return;
    const tick = () => {
      const a = live.current.acc;
      if (!a) return;
      const eqNow = paperEquity(a, live.current.prices);
      setSamples((cur) => {
        const next = appendSample(cur, { t: Date.now(), equity: eqNow });
        try { localStorage.setItem(SAMPLE_KEY, JSON.stringify(next)); } catch { /* full or blocked: keep the in-memory series */ }
        return next;
      });
    };
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [onScreen]);

  const base = symbol.replace(/(USDT|USDC|USD)$/i, "");
  const entryN = Number(entry || price);
  const feePct = Number(fee);
  const feeBps = Number.isFinite(feePct) && feePct >= 0 && feePct < 5 ? feePct * 100 : 10;
  // When a target is typed, the sizing uses it as its reward multiple so the "target" printed by the sizing line is
  // the trader's own target rather than an assumed 2R.
  const targetN = Number(target);
  const stopN = Number(stop);
  const targetR = Number.isFinite(targetN) && targetN > 0 && Number.isFinite(stopN) && stopN > 0 && stopN !== entryN
    ? Math.abs(targetN - entryN) / Math.abs(entryN - stopN)
    : undefined;
  const r = positionSize({ equity: Number(eq), riskPct: Number(risk), entry: entryN, stop: stopN, feeBps, targetR });
  const sized = !("error" in r);
  // The stop decides the side in the sizing maths, so a direction that contradicts it is reported rather than
  // silently sizing one way and printing a liquidation the other way.
  const sideConflict = sized && r.side !== side;
  // A blank field is not a 0% maintenance margin: Number("") is 0, which moved the liquidation price while the
  // panel claimed the visitor had set 0.00%. An empty field means the documented default.
  const mmrBlank = mmr.trim() === "";
  const mmrPct = mmrFromInput(mmr);
  const liq = liquidationPrice({ entry: entryN, leverage: Number(lev), side, mmrPct });
  const rr = sized && Number.isFinite(targetN) && targetN > 0 && !sideConflict
    ? riskReward({ entry: entryN, stop: stopN, target: targetN, qty: r.qty, side })
    : null;
  const e = acc ? exposure(acc.positions, prices, paperEquity(acc, prices)) : null;
  const book = acc ? bookRisk(acc, prices) : null;
  const dd = maxDrawdown(samples);
  return (
    <div className="panel risk">
      <h3>Risk tools</h3>
      <div className="small dim">Position size: how much to buy so a stop-out costs only your chosen risk, fees included.</div>
      <div className="toolbar risk-form">
        <label>Equity <input value={eq} onChange={(x) => setEq(x.target.value)} /></label>
        <label>Risk % <input value={risk} onChange={(x) => setRisk(x.target.value)} /></label>
        <label>Entry <input placeholder={price ? f(price) : ""} value={entry} onChange={(x) => setEntry(x.target.value)} /></label>
        <label>Stop <input value={stop} onChange={(x) => setStop(x.target.value)} /></label>
        <label>Direction
          <select value={side} onChange={(x) => setSide(x.target.value as "long" | "short")}>
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
        </label>
        <label>Target <input value={target} onChange={(x) => setTarget(x.target.value)} /></label>
        <label>Fee % a side <input value={fee} onChange={(x) => setFee(x.target.value)} /></label>
        <label>Leverage <input value={lev} onChange={(x) => setLev(x.target.value)} /></label>
        <label>Maint. margin % <input value={mmr} onChange={(x) => setMmr(x.target.value)} /></label>
      </div>
      {stop === "" ? <p className="small dim">Enter a stop price for {symbol}.</p> : "error" in r ? <p className="small warn">{r.error}</p> : (
        <div className="small">
          <div>{r.side.toUpperCase()} {f(r.qty, 6)} {base} (about ${f(r.notional)}), leverage needed {f(r.leverageNeeded)}x</div>
          <div className="dim">Risk ${f(r.riskUsd)}, stop {f(r.stopDistancePct)}% away, fees ${f(r.feesRoundTrip)} at {f(feeBps / 100, 2)}% a side, target {f(r.target)} ({f(targetR ?? 2, 2)}R)</div>
          {r.leverageNeeded > 1 && <div className="warn">Needs leverage. A wider stop or smaller risk avoids it.</div>}
          {r.feesOverMove > 1 && <div className="warn">Fees on the round trip are {f(r.feesOverMove, 1)}x the stop distance: ${f(r.feesRoundTrip)} of the ${f(r.riskUsd)} you risk is fees, not the move, so the trade has to travel well past its stop before it is even.</div>}
        </div>
      )}
      {sideConflict && <p className="small warn">A {r.side} is implied by the stop: {r.side === "long" ? "below" : "above"} entry. The sizing uses that side.</p>}
      {price > 0 && <p className="small dim">Live book {symbol} {f(price)}. An empty entry uses it.</p>}
      <h4>Liquidation</h4>
      {"error" in liq ? <p className="small warn">{liq.error}</p> : (
        <div className="small">
          <div>{side === "long" ? "Long" : "Short"} at {f(Number(lev), 1)}x from {f(entryN)} liquidates near <b>{f(liq.liqPrice)}</b>, {f(liq.distancePct, 2)}% against you.</div>
          <div className="dim">Estimate, not a venue's figure: isolated margin, a {f(mmrPct, 2)}% maintenance margin {mmrBlank ? `(the ${DEFAULT_MMR_PCT}% default: you left the field empty)` : "that you set"}, fees and funding ignored. Each venue applies its own tiers and margin mode, so its own number will differ.</div>
        </div>
      )}
      <h4>Risk to reward</h4>
      {!rr ? <p className="small dim">Enter a target price above entry for a long, or below it for a short.</p>
        : "error" in rr ? <p className="small warn">{rr.error}</p> : (
        <div className="small">
          <div>Reward to risk <b>{f(rr.rewardToRisk, 2)}</b> (risk to reward 1:{f(rr.riskToReward, 2)}): ${f(rr.rewardPerUnit)} of reward per {base} against ${f(rr.riskPerUnit)} risked per {base}.</div>
          <div className="dim">At {f(sized ? r.qty : 0, 6)} {base}: risk ${f(rr.riskUsd)}, reward ${f(rr.rewardUsd)}. Stop {f(rr.stopPct, 2)}% away, target {f(rr.targetPct, 2)}%.</div>
        </div>
      )}
      <h4>Paper exposure</h4>
      {!e || e.rows.length === 0 ? <p className="small dim">No open paper positions.</p> : (
        <>
          <table className="small">
            <tbody>
              {e.rows.map((x) => (
                <tr key={x.symbol}><td>{x.symbol}</td><td>{x.side}</td><td>${f(x.notional)}</td><td>{f(x.pctOfEquity, 1)}%</td><td className={x.pnl >= 0 ? "up" : "down"}>{f(x.pnl)}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="small dim">Gross {f(e.grossPct, 0)}% | Net {f(e.netPct, 0)}% of equity</div>
          {e.warnings.map((w) => <div key={w} className="small warn">{w}</div>)}
        </>
      )}
      {book && book.rows.length > 0 && (
        <>
          <h4>Paper book risk</h4>
          <div className="small dim">
            Equity {f(book.equity)} (cash {f(book.cash)}, unrealized {f(book.unrealized)}, realized {f(book.realized)}, fees {f(book.fees)}).
            Gross {f(book.grossUsd)} of which long {f(book.longUsd)} and short {f(book.shortUsd)}, net {f(book.netUsd)}.
            {book.feeDragPct !== null ? ` Fees are ${f(book.feeDragPct, 1)}% of gross profit.` : ""}
          </div>
          <table className="small">
            <thead><tr><th>pair</th><th>side</th><th>notional</th><th>% equity</th><th>pnl</th></tr></thead>
            <tbody>
              {book.rows.map((r) => (
                <tr key={r.symbol}>
                  <td>{r.symbol}</td>
                  <td>{r.side}</td>
                  <td>${f(r.notional)}{r.missingPrice ? " (entry)" : ""}</td>
                  <td className={r.sharePct > 50 ? "warn" : ""}>{f(r.sharePct, 1)}%</td>
                  <td className={r.pnl >= 0 ? "up" : "down"}>{f(r.pnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="small dim">Stress: every held pair moving together, which assumes perfect correlation and is the pessimistic case, not a forecast.</div>
          <table className="small">
            <thead><tr><th>shared move</th><th>book pnl</th><th>equity after</th></tr></thead>
            <tbody>
              {book.stress.map((s) => (
                <tr key={s.movePct}>
                  <td className={s.movePct < 0 ? "down" : "up"}>{s.movePct > 0 ? "+" : ""}{f(s.movePct, 0)}%</td>
                  <td className={s.pnl >= 0 ? "up" : "down"}>{f(s.pnl)}</td>
                  <td>{f(s.equityAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {book.warnings.map((w) => <div key={w} className="small warn">{w}</div>)}
          <div className="small dim">
            {dd
              ? `Max drawdown ${f(dd.pct, 2)}% (peak ${f(dd.peak)} to ${f(dd.trough)}), measured from ${samples.length} equity samples taken while this page was open, over ${f((samples[samples.length - 1].t - samples[0].t) / 3_600_000, 1)}h. Not a full track record.`
              : `Drawdown needs at least two equity samples; ${samples.length} so far, taken once a minute while this page is open.`}
          </div>
        </>
      )}
      <p className="small dim">Research tool. Fake-money exposure only. Not advice.</p>
    </div>
  );
}
