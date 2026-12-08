// Risk panel: position-size calculator and exposure of the paper account (fake money).
import { useEffect, useState } from "react";
import { exposure, positionSize } from "./risk";
import { equity as paperEquity, PaperAccount } from "./paper";

const f = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function RiskPanel({ symbol, price, prices }: { symbol: string; price: number; prices: Record<string, number> }) {
  const [eq, setEq] = useState("10000");
  const [risk, setRisk] = useState("1");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [acc, setAcc] = useState<PaperAccount | null>(null);

  useEffect(() => {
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
  }, []);

  const entryN = Number(entry || price);
  const r = positionSize({ equity: Number(eq), riskPct: Number(risk), entry: entryN, stop: Number(stop) });
  const e = acc ? exposure(acc.positions, prices, paperEquity(acc, prices)) : null;
  return (
    <div className="panel risk">
      <h3>Risk tools</h3>
      <div className="small dim">Position size: how much to buy so a stop-out costs only your chosen risk, fees included.</div>
      <div className="toolbar risk-form">
        <label>Equity <input value={eq} onChange={(x) => setEq(x.target.value)} /></label>
        <label>Risk % <input value={risk} onChange={(x) => setRisk(x.target.value)} /></label>
        <label>Entry <input placeholder={price ? f(price) : ""} value={entry} onChange={(x) => setEntry(x.target.value)} /></label>
        <label>Stop <input value={stop} onChange={(x) => setStop(x.target.value)} /></label>
      </div>
      {stop === "" ? <p className="small dim">Enter a stop price for {symbol}.</p> : "error" in r ? <p className="small warn">{r.error}</p> : (
        <div className="small">
          <div>{r.side.toUpperCase()} {f(r.qty, 6)} (about ${f(r.notional)}), leverage needed {f(r.leverageNeeded)}x</div>
          <div className="dim">Risk ${f(r.riskUsd)}, stop {f(r.stopDistancePct)}% away, fees ${f(r.feesRoundTrip)}, 2R target {f(r.target)}</div>
          {r.leverageNeeded > 1 && <div className="warn">Needs leverage. A wider stop or smaller risk avoids it.</div>}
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
      <p className="small dim">Research tool. Fake-money exposure only. Not advice.</p>
    </div>
  );
}
