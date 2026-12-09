// Paper trading panel: fake money only. Nothing here can place a real order.
import { useEffect, useState } from "react";
import { equity, newAccount, PaperAccount, placeOrder, unrealizedPnl } from "./paper";
import { runBacktest, windowStartIndex } from "./backtest";
import { fetchCandles } from "./hosted";
import { Candle } from "./types";

// The same cost model the fills below use, so a comparison is like for like.
const COSTS = { feeBps: 10, slippageBps: 5 };

interface Comparison {
  paperPct: number;
  rulesPct: number;
  holdPct: number;
  trades: number;
  fromTime: number;
  bars: number;
}

const KEY = "ct-paper-v1";
const f = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function PaperPanel({ symbol, interval, prices }: { symbol: string; interval: string; prices: Record<string, number> }) {
  const [acc, setAcc] = useState<PaperAccount>(() => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? "") as PaperAccount;
    } catch {
      return newAccount();
    }
  });
  const [qty, setQty] = useState("0.01");
  const [msg, setMsg] = useState<string | null>(null);
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [cmpErr, setCmpErr] = useState<string | null>(null);
  const [cmpBusy, setCmpBusy] = useState(false);
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(acc)), [acc]);

  const trade = (side: "buy" | "sell") => {
    const r = placeOrder(acc, symbol, side, Number(qty), prices[symbol] ?? 0, COSTS, Date.now());
    if ("error" in r) setMsg(r.error);
    else {
      setAcc(r.account);
      setMsg(null);
    }
  };
  const eq = equity(acc, prices);
  const pnl = eq - acc.startCash;

  // Compare the same window: from the first paper fill to now, at the same costs.
  const firstFillMs = acc.history.length ? Math.min(...acc.history.map((h) => h.time)) : null;
  const compare = () => {
    if (firstFillMs === null) {
      setCmpErr("No paper fills yet on this book, so there is no window to compare. Place one fill and this compares the same stretch.");
      return;
    }
    setCmpBusy(true);
    setCmpErr(null);
    fetchCandles(symbol, interval, 1000)
      .then((cs: Candle[]) => {
        const idx = windowStartIndex(cs, firstFillMs);
        if (idx < 0) {
          setCmpErr(`The ${cs.length} ${interval} candles loaded here start at ${new Date(cs[0].time * 1000).toLocaleString()}, after your first paper fill (${new Date(firstFillMs).toLocaleString()}). A shorter interval reaches back further; pick one and compare again.`);
          return;
        }
        const r = runBacktest(cs, { ...COSTS, fromIndex: idx });
        setCmp({
          paperPct: (eq / acc.startCash - 1) * 100,
          rulesPct: r.metrics.totalReturnPct,
          holdPct: r.metrics.buyHoldPct,
          trades: r.metrics.trades,
          fromTime: cs[idx].time,
          bars: cs.length - idx,
        });
      })
      .catch((e) => setCmpErr(`Could not run the comparison: ${e}`))
      .finally(() => setCmpBusy(false));
  };
  return (
    <div className="panel paper">
      <h3>Paper trading <span className="dim">(FAKE money, simulated only)</span></h3>
      <div className="small">Equity {f(eq)} <span className={pnl >= 0 ? "up" : "down"}>({pnl >= 0 ? "+" : ""}{f(pnl)})</span> | cash {f(acc.cash)} | fees {f(acc.feesPaid)}</div>
      <div className="alert-form">
        <input value={qty} onChange={(e) => setQty(e.target.value)} />
        <button onClick={() => trade("buy")}>Buy {symbol.replace("USDT", "")}</button>
        <button onClick={() => trade("sell")}>Sell / short</button>
        <button className="link" onClick={() => setAcc(newAccount())}>reset</button>
      </div>
      {msg && <div className="warn">{msg}</div>}
      {acc.positions.map((p) => (
        <div key={p.symbol} className="small">{p.symbol} {p.qty > 0 ? "long" : "short"} {Math.abs(p.qty)} @ {f(p.avgPrice)}{" "}
          <span className={unrealizedPnl(p, prices[p.symbol] ?? p.avgPrice) >= 0 ? "up" : "down"}>{f(unrealizedPnl(p, prices[p.symbol] ?? p.avgPrice))}</span></div>
      ))}
      <p className="dim small">Fills at market +5 bps slippage, 10 bps fee. No leverage. Never sends real orders.</p>

      <h4>This book vs the rules <span className="dim">(same window, same costs)</span></h4>
      <button onClick={compare} disabled={cmpBusy}>{cmpBusy ? "Comparing..." : "Compare this book with the signal rules"}</button>
      {cmpErr && <div className="warn">{cmpErr}</div>}
      {cmp && (
        <>
          <table className="bt-metrics">
            <tbody>
              <tr>
                <td>Your paper book</td>
                <td className={"r " + (cmp.paperPct >= 0 ? "up" : "down")}>{f(cmp.paperPct)}%</td>
                <td>Signal rules</td>
                <td className={"r " + (cmp.rulesPct >= 0 ? "up" : "down")}>{f(cmp.rulesPct)}%</td>
              </tr>
              <tr>
                <td>Buy &amp; hold</td>
                <td className={"r " + (cmp.holdPct >= 0 ? "up" : "down")}>{f(cmp.holdPct)}%</td>
                <td>Rule trades</td>
                <td className="r">{cmp.trades}</td>
              </tr>
            </tbody>
          </table>
          <p className="dim small">
            Window: {new Date(cmp.fromTime * 1000).toLocaleString()} to now, {cmp.bars} {interval} candles on {symbol}, both sides paying 10 bps fee and 5 bps slippage.
            Your line is what you actually did, measured at the live price; the rules line is a replay that never saw your fills. A gap between them is not a verdict on either:
            one book of trades proves nothing, and the rules were chosen after the fact.
          </p>
        </>
      )}
    </div>
  );
}
