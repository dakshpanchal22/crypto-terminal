// The small panels of the terminal: watchlist, order book, trades tape, signal box.

import { Depth, Ticker, Trade } from "./types";
import { SignalResult } from "./signals";
import { baseOf } from "./format";
import { bigPrintThreshold, cumulativeDepth, pressure, sharePct, type DepthCurve } from "./orderflow";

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


/** Resting-size curve: bids on the left, asks on the right, height is cumulative size from the mid. */
function DepthChart({ curve, digits }: { curve: DepthCurve; digits: number }) {
  const W = 268, H = 66;
  if (curve.bids.length < 2 || curve.asks.length < 2 || curve.maxCum <= 0) {
    return <p className="dim small">Depth chart needs at least two levels on each side.</p>;
  }
  const lo = curve.bids[curve.bids.length - 1].price, hi = curve.asks[curve.asks.length - 1].price;
  const span = hi - lo || 1;
  const x = (p: number) => ((p - lo) / span) * W;
  const y = (c: number) => H - (c / curve.maxCum) * H;
  const line = (pts: { price: number; cum: number }[]) => pts.map((p) => `${x(p.price).toFixed(1)},${y(p.cum).toFixed(1)}`).join(" ");
  const bidLine = line(curve.bids), askLine = line(curve.asks);
  const bidArea = `${x(curve.bids[0].price).toFixed(1)},${H} ${bidLine} ${x(curve.bids[curve.bids.length - 1].price).toFixed(1)},${H}`;
  const askArea = `${x(curve.asks[0].price).toFixed(1)},${H} ${askLine} ${x(curve.asks[curve.asks.length - 1].price).toFixed(1)},${H}`;
  return (
    /* Drawn at 268x78 but sized to its column: a fixed-width svg inside a 257px content box was 15px of scrollable
       overflow in the order book panel at 1200 and 1240, where panels are scroll containers. */
    <svg viewBox={`0 0 ${W} ${H + 12}`} role="img" style={{ width: "100%", height: "auto" }} aria-label={`Cumulative depth from ${fmt(lo, digits)} to ${fmt(hi, digits)}`} className="depth-chart">
      <polygon points={bidArea} fill="#26a69a" opacity="0.22" />
      <polygon points={askArea} fill="#ef5350" opacity="0.22" />
      <polyline points={bidLine} fill="none" stroke="#26a69a" strokeWidth="1.3" />
      <polyline points={askLine} fill="none" stroke="#ef5350" strokeWidth="1.3" />
      {curve.mid !== null && <line x1={x(curve.mid)} x2={x(curve.mid)} y1={0} y2={H} stroke="#666" strokeDasharray="2 2" strokeWidth="1" />}
      <text x={2} y={H + 10} fill="#7a8794" fontSize="9">{fmt(lo, digits)}</text>
      <text x={W - 2} y={H + 10} fill="#7a8794" fontSize="9" textAnchor="end">{fmt(hi, digits)}</text>
    </svg>
  );
}

export function OrderBook({ depth, symbol }: { depth: Depth | null; symbol: string }) {
  const base = baseOf(symbol);
  const quote = symbol.endsWith("USDT") ? "USDT" : "quote";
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
      <h3>Order book <span className="dim">(top 12 each side, price in {quote}, size in {base})</span></h3>
      <div className="ob">{[...asks].reverse().map((a) => row(a, "ask"))}</div>
      <div className="spread">spread {fmt(asks[0].p - bids[0].p, d)} {quote}</div>
      <div className="ob">{bids.map((b) => row(b, "bid"))}</div>
      <DepthChart curve={cumulativeDepth(depth)} digits={d} />
      <p className="dim small">Buy-side share of visible size: {sharePct(imbalance)} (above 50% = more buy orders waiting)</p>
      <p className="dim small">Curve height is cumulative size from the mid, so a fat right shoulder means more asks stacked above than bids below.</p>
    </div>
  );
}

export function TradesTape({ trades, symbol }: { trades: Trade[]; symbol: string }) {
  const base = baseOf(symbol);
  const seen = trades.slice(0, 200);
  const p = pressure(seen);
  const big = bigPrintThreshold(seen);
  return (
    <div className="panel">
      <h3>Trades <span className="dim">(green = buyer was aggressive, size in {base})</span></h3>
      <div className="tape">
        {trades.slice(0, 20).map((t) => (
          <div key={t.id} className="tape-row">
            <span className="dim">{new Date(t.time).toLocaleTimeString()}</span>
            <span className={t.isSell ? "down" : "up"}>{fmt(t.price, priceDigits(t.price))}</span>
            <span className={big !== null && t.qty >= big ? "big-print" : undefined}>{t.qty.toFixed(4)}</span>
          </div>
        ))}
        {trades.length === 0 && <p className="dim">Waiting for trades...</p>}
      </div>
      {seen.length > 0 && (
        <p className="dim small">
          Aggressive buy share of the last {seen.length} prints: {sharePct(p.buyShare)}
          {big !== null ? ` · prints of ${big.toFixed(4)} ${base} or more are marked (top 10% of this tape, not a fixed size)` : " · too few prints yet to call any of them big"}
        </p>
      )}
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
