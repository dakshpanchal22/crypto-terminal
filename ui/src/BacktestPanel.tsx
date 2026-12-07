// The backtest panel: run the signal rules on past candles and see the truth,
// including fees, slippage and a walk-forward consistency check.

import { useState } from "react";
import { runBacktest, walkForward, BacktestResult, FoldResult } from "./backtest";
import { Candle, ENGINE_HTTP } from "./types";

const fmt = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "-");

function EquityCurve({ equity }: { equity: number[] }) {
  const w = 260;
  const h = 60;
  const min = Math.min(...equity);
  const max = Math.max(...equity);
  const span = max - min || 1e-9;
  const points = equity
    .map((e, i) => `${((i / (equity.length - 1)) * w).toFixed(1)},${(h - 3 - ((e - min) / span) * (h - 6)).toFixed(1)}`)
    .join(" ");
  const up = equity[equity.length - 1] >= equity[0];
  return (
    <svg width={w} height={h} className="equity">
      <polyline points={points} fill="none" stroke={up ? "#26a69a" : "#ef5350"} strokeWidth="1.5" />
      <line x1="0" x2={w} y1={h - 3 - ((1 - min) / span) * (h - 6)} y2={h - 3 - ((1 - min) / span) * (h - 6)} stroke="#555" strokeDasharray="3 3" strokeWidth="0.7" />
    </svg>
  );
}

export function BacktestPanel({ symbol, interval }: { symbol: string; interval: string }) {
  const [feeBps, setFeeBps] = useState(10);
  const [slippageBps, setSlippageBps] = useState(5);
  const [folds, setFolds] = useState(4);
  const [longOnly, setLongOnly] = useState(false);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [foldResults, setFoldResults] = useState<FoldResult[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = () => {
    setBusy(true);
    setStatus("Loading candles...");
    setResult(null);
    fetch(`${ENGINE_HTTP}/api/candles?symbol=${symbol}&interval=${interval}&limit=1000`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`engine answered ${r.status}`))))
      .then((c: Candle[]) => {
        const opts = { feeBps, slippageBps, longOnly };
        setResult(runBacktest(c, opts));
        setFoldResults(walkForward(c, folds, opts));
        setStatus(null);
      })
      .catch((e) => setStatus(`Could not run: ${e}`))
      .finally(() => setBusy(false));
  };

  const m = result?.metrics;
  const cls = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "dim");

  return (
    <div className="panel backtest">
      <h3>Backtest <span className="dim">(replays the rules on the past, costs included)</span></h3>
      <div className="bt-controls">
        <label>fee (bps)<input type="number" value={feeBps} min={0} onChange={(e) => setFeeBps(Number(e.target.value))} /></label>
        <label>slippage (bps)<input type="number" value={slippageBps} min={0} onChange={(e) => setSlippageBps(Number(e.target.value))} /></label>
        <label>folds<input type="number" value={folds} min={2} max={10} onChange={(e) => setFolds(Number(e.target.value))} /></label>
        <label className="chk"><input type="checkbox" checked={longOnly} onChange={(e) => setLongOnly(e.target.checked)} /> long only</label>
        <button onClick={run} disabled={busy}>{busy ? "Running..." : "Run backtest"}</button>
      </div>
      {status && <p className="dim">{status}</p>}
      {m && (
        <>
          <table className="bt-metrics">
            <tbody>
              <tr><td>Strategy return</td><td className={"r " + cls(m.totalReturnPct)}>{fmt(m.totalReturnPct)}%</td>
                  <td>Buy &amp; hold</td><td className={"r " + cls(m.buyHoldPct)}>{fmt(m.buyHoldPct)}%</td></tr>
              <tr><td>Max drawdown</td><td className="r down">{fmt(m.maxDrawdownPct)}%</td>
                  <td>Win rate</td><td className="r">{fmt(m.winRatePct, 0)}%</td></tr>
              <tr><td>Profit factor</td><td className="r">{fmt(m.profitFactor)}</td>
                  <td>Sharpe (ann.)</td><td className="r">{fmt(m.sharpe)}</td></tr>
              <tr><td>Trades</td><td className="r">{m.trades}</td>
                  <td>Equity curve</td><td className="r"><EquityCurve equity={result!.equity} /></td></tr>
            </tbody>
          </table>
          {foldResults.length > 0 && (
            <>
              <h4>Walk-forward <span className="dim">(same test on {foldResults.length} sequential slices)</span></h4>
              <table className="bt-folds">
                <thead><tr><th>Slice</th><th>From</th><th>To</th><th className="r">Return</th><th className="r">Max DD</th><th className="r">Trades</th></tr></thead>
                <tbody>
                  {foldResults.map((f) => (
                    <tr key={f.fold}>
                      <td>{f.fold}</td>
                      <td className="dim">{new Date(f.fromTime * 1000).toLocaleDateString()}</td>
                      <td className="dim">{new Date(f.toTime * 1000).toLocaleDateString()}</td>
                      <td className={"r " + cls(f.metrics.totalReturnPct)}>{fmt(f.metrics.totalReturnPct)}%</td>
                      <td className="r down">{fmt(f.metrics.maxDrawdownPct)}%</td>
                      <td className="r">{f.metrics.trades}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <div className="warn">
            Past results do not promise future results. This assumes we always got filled at close minus
            slippage, ignores funding and news, and the rules are unproven textbook ideas. Research only.
          </div>
        </>
      )}
    </div>
  );
}
