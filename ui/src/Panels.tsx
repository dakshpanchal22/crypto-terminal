// The small panels of the terminal: watchlist, order book, trades tape, signal box.

import { Depth, Ticker, Trade } from "./types";
import { SignalResult } from "./signals";

const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const priceDigits = (p: number) => (p < 1 ? 5 : p < 100 ? 3 : 2);

export function Watchlist(props: { symbols: string[]; tickers: Record<string, Ticker>; selected: string; onSelect: (s: string) => void }) {
  return (
    <div className="panel">
      <h3>Watchlist</h3>
      <table>
        <thead>
          <tr><th>Pair</th><th className="r">Last</th><th className="r">24h</th></tr>
        </thead>
        <tbody>
          {props.symbols.map((s) => {
            const t = props.tickers[s];
            const last = t ? Number(t.c) : NaN;
            const chg = t ? ((Number(t.c) - Number(t.o)) / Number(t.o)) * 100 : NaN;
            return (
              <tr key={s} className={s === props.selected ? "sel" : ""} onClick={() => props.onSelect(s)}>
                <td>{s.replace("USDT", "")}<span className="dim">/USDT</span></td>
                <td className="r">{t ? fmt(last, priceDigits(last)) : "..."}</td>
                <td className={"r " + (chg >= 0 ? "up" : "down")}>{t ? `${chg >= 0 ? "+" : ""}${fmt(chg)}%` : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function OrderBook({ depth }: { depth: Depth | null }) {
  if (!depth) return <div className="panel"><h3>Order book</h3><p className="dim">Waiting for data...</p></div>;
  const bids = depth.bids.slice(0, 12).map(([p, q]) => ({ p: Number(p), q: Number(q) }));
  const asks = depth.asks.slice(0, 12).map(([p, q]) => ({ p: Number(p), q: Number(q) }));
  const maxQ = Math.max(...bids.map((b) => b.q), ...asks.map((a) => a.q), 1e-9);
  const bidTotal = bids.reduce((s, b) => s + b.q, 0);
  const askTotal = asks.reduce((s, a) => s + a.q, 0);
  const imbalance = bidTotal / (bidTotal + askTotal || 1);
  const d = priceDigits(bids[0]?.p ?? 100);
  const row = (x: { p: number; q: number }, side: "bid" | "ask") => (
    <div className="ob-row" key={side + x.p}>
      <div className={"bar " + side} style={{ width: `${(x.q / maxQ) * 100}%` }} />
      <span className={side === "bid" ? "up" : "down"}>{fmt(x.p, d)}</span>
      <span>{x.q.toFixed(4)}</span>
    </div>
  );
  return (
    <div className="panel">
      <h3>Order book <span className="dim">(top 12 each side)</span></h3>
      <div className="ob">{[...asks].reverse().map((a) => row(a, "ask"))}</div>
      <div className="spread">spread {fmt(asks[0].p - bids[0].p, d)}</div>
      <div className="ob">{bids.map((b) => row(b, "bid"))}</div>
      <p className="dim small">Buy-side share of visible size: {(imbalance * 100).toFixed(0)}% (above 50% = more buy orders waiting)</p>
    </div>
  );
}

export function TradesTape({ trades }: { trades: Trade[] }) {
  return (
    <div className="panel">
      <h3>Trades <span className="dim">(green = buyer was aggressive)</span></h3>
      <div className="tape">
        {trades.slice(0, 20).map((t) => (
          <div key={t.id} className="tape-row">
            <span className="dim">{new Date(t.time).toLocaleTimeString()}</span>
            <span className={t.isSell ? "down" : "up"}>{fmt(t.price, priceDigits(t.price))}</span>
            <span>{t.qty.toFixed(4)}</span>
          </div>
        ))}
        {trades.length === 0 && <p className="dim">Waiting for trades...</p>}
      </div>
    </div>
  );
}

export function SignalPanel({ signal, price }: { signal: SignalResult | null; price: number | null }) {
  if (!signal) return <div className="panel"><h3>Signal</h3><p className="dim">Need at least 60 candles.</p></div>;
  const cls = signal.verdict === "LEAN LONG" ? "up" : signal.verdict === "LEAN SHORT" ? "down" : "dim";
  return (
    <div className="panel">
      <h3>Signal <span className="dim">(rule-based, not advice)</span></h3>
      <div className={"verdict " + cls}>{signal.verdict}</div>
      <div className="dim">Score {signal.score > 0 ? "+" : ""}{signal.score} of 4 {price ? `| price ${fmt(price, priceDigits(price))}` : ""}</div>
      <ul className="rules">
        {signal.rules.map((r) => (
          <li key={r.name}>
            <b className={r.vote > 0 ? "up" : r.vote < 0 ? "down" : "dim"}>{r.name} {r.vote > 0 ? "+1" : r.vote < 0 ? "-1" : "0"}</b>
            <div className="small">{r.reason}</div>
          </li>
        ))}
      </ul>
      <div className="warn">
        Textbook rules, not proven to make money. They ignore fees, news and slippage. Crypto is high risk. This tool never trades.
      </div>
    </div>
  );
}
