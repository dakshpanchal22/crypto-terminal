// Compare the paper book with the signal rules over the same window.
//
// The paper book is what a person actually did. The rules line is a replay that
// never saw those fills. Both pay the same fee and slippage, and both start at
// the book's first fill, so the only difference left is the decisions.

import { useState } from "react";
import { equity, markPrice, newAccount, PaperAccount } from "./paper";
import { runBacktest, windowStartIndex } from "./backtest";
import { fetchCandles } from "./hosted";
import { Candle } from "./types";

const KEY = "ct-paper-v1";
const COSTS = { feeBps: 10, slippageBps: 5 }; // same cost model the paper fills use
const f = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

interface Comparison {
  paperPct: number;
  rulesPct: number;
  holdPct: number;
  trades: number;
  fromTime: number;
  bars: number;
  mark: "live price" | "last candle close";
}

function readAccount(): PaperAccount {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "") as PaperAccount;
  } catch {
    return newAccount();
  }
}

export function BookCompare({ symbol, interval, prices }: { symbol: string; interval: string; prices?: Record<string, number> }) {
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = () => {
    const acc = readAccount();
    const firstFillMs = acc.history.length ? Math.min(...acc.history.map((h) => h.time)) : null;
    if (firstFillMs === null) {
      setCmp(null);
      setErr("This paper book has no fills yet, so there is no window to compare. Place one fill and this compares the same stretch.");
      return;
    }
    setBusy(true);
    setErr(null);
    fetchCandles(symbol, interval, 1000)
      .then((cs: Candle[]) => {
        const idx = windowStartIndex(cs, firstFillMs);
        if (idx < 0) {
          setCmp(null);
          setErr(`The ${cs.length} ${interval} candles loaded here begin at ${new Date(cs[0].time * 1000).toLocaleString()}, after your first paper fill (${new Date(firstFillMs).toLocaleString()}). A shorter interval reaches further back; pick one and compare again.`);
          return;
        }
        const lastClose = cs[cs.length - 1].close;
        const live = prices?.[symbol];
        const marked = Number.isFinite(live) && (live ?? 0) > 0;
        const eq = equity(acc, { [symbol]: markPrice(prices, symbol, lastClose) });
        const r = runBacktest(cs, { ...COSTS, fromIndex: idx });
        setCmp({
          paperPct: (eq / acc.startCash - 1) * 100,
          rulesPct: r.metrics.totalReturnPct,
          holdPct: r.metrics.buyHoldPct,
          trades: r.metrics.trades,
          fromTime: cs[idx].time,
          bars: cs.length - idx,
          mark: marked ? "live price" : "last candle close",
        });
      })
      .catch((e) => setErr(`Could not run the comparison: ${e}`))
      .finally(() => setBusy(false));
  };

  const cls = (n: number) => "r " + (n >= 0 ? "up" : "down");

  return (
    <div className="book-compare">
      <h4>Your paper book vs the rules <span className="dim">(same window, same costs)</span></h4>
      <button onClick={run} disabled={busy}>{busy ? "Comparing..." : "Compare the paper book with the signal rules"}</button>
      {err && <div className="warn">{err}</div>}
      {cmp && (
        <>
          <table className="bt-metrics">
            <tbody>
              <tr>
                <td>Your paper book</td><td className={cls(cmp.paperPct)}>{f(cmp.paperPct)}%</td>
                <td>Signal rules</td><td className={cls(cmp.rulesPct)}>{f(cmp.rulesPct)}%</td>
              </tr>
              <tr>
                <td>Buy &amp; hold</td><td className={cls(cmp.holdPct)}>{f(cmp.holdPct)}%</td>
                <td>Rule trades</td><td className="r">{cmp.trades}</td>
              </tr>
            </tbody>
          </table>
          <p className="dim small">
            {new Date(cmp.fromTime * 1000).toLocaleString()} to now, {cmp.bars} {interval} candles on {symbol}, both sides paying 10 bps fee and 5 bps slippage.
            Your line is what you actually did, marked at the {cmp.mark}; the rules line is a replay that never saw your fills. A gap between them is not a verdict on either:
            one book of trades proves nothing, and the rules were picked after the fact.
          </p>
        </>
      )}
    </div>
  );
}
