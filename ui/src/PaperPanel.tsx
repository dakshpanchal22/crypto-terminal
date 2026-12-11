// Paper trading panel: fake money only. Nothing here can place a real order.
import { useEffect, useState } from "react";
import { equity, newAccount, PaperAccount, placeOrder, staleQuoteError, unrealizedPnl } from "./paper";
import { BOOK_CHANGED } from "./alerts";
import { BookCompare } from "./BookCompare";

// The same cost model the fills below use, so a comparison is like for like.
const COSTS = { feeBps: 10, slippageBps: 5 };

const KEY = "ct-paper-v1";
const f = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function PaperPanel({ symbol, interval, prices, quoteAt }: { symbol: string; interval: string; prices: Record<string, number>; quoteAt: number | null }) {
  const [acc, setAcc] = useState<PaperAccount>(() => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? "") as PaperAccount;
    } catch {
      return newAccount();
    }
  });
  const [qty, setQty] = useState("0.01");
  const [msg, setMsg] = useState<string | null>(null);
  // Persist, then tell the chart: it reads the same storage, so there is one book, not a copy.
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(acc));
    window.dispatchEvent(new Event(BOOK_CHANGED));
  }, [acc]);

  const trade = (side: "buy" | "sell") => {
    // A stopped feed leaves the last price in place. Filling against it would book a trade at a price nobody is
    // quoting, so the panel refuses and says how old the print is.
    const stale = staleQuoteError(quoteAt === null ? null : Date.now() - quoteAt);
    if (stale) { setMsg(stale); return; }
    const r = placeOrder(acc, symbol, side, Number(qty), prices[symbol] ?? 0, COSTS, Date.now());
    if ("error" in r) setMsg(r.error);
    else {
      setAcc(r.account);
      setMsg(null);
    }
  };
  const eq = equity(acc, prices);
  const pnl = eq - acc.startCash;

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

      <BookCompare symbol={symbol} interval={interval} prices={prices} />
    </div>
  );
}
