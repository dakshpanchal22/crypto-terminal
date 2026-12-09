import type { Trade, VpLevels, Stats, SetupKind } from "./vpstrategy";
import { KIND_LABEL, pendingTriggers } from "./vpstrategy";
import { fmtPrice } from "./math";

export type VpData = { levels: Map<number, VpLevels>; ranges: Map<number, [number, number]>; trades: Trade[]; all: Stats; byKind: Record<SetupKind, Stats>; days: number };
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "inf");
const fmtT = (ts: number) => new Date(ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const STATUS: Record<Trade["outcome"], string> = { open: "open", t1: "hit T1", stop: "stopped", time: "expired" };

export function VpPanel({ data, candlesN, lastClose, lastTime, intraday, interval, atrVal }: { data: VpData; candlesN: number; lastClose: number; lastTime: number; intraday: boolean; interval: string; atrVal: number }) {
  if (!intraday) return <div className="panel dim small">Volume profile setups need an intraday timeframe (under 1d). Current: {interval}.</div>;
  const day = Math.floor(lastTime / 86400), L = data.levels.get(day);
  const live = data.trades.filter((t) => t.outcome === "open" || t.i >= candlesN - 12).slice(-8).reverse();
  const where = !L ? "" : lastClose > L.vah ? "above the prior-day value area" : lastClose < L.val ? "below the prior-day value area" : "inside the prior-day value area";
  const kinds = Object.keys(KIND_LABEL) as SetupKind[];
  return (
    <div className="panel" style={{ display: "grid", gap: 8 }}>
      <div><b>VOLUME PROFILE INTRADAY SETUPS</b> <span className="dim small">research levels, not orders, not advice</span></div>
      <div className="dim small">Built from candle volume: each candle's volume is spread evenly over its low to high range, so the profile is an approximation, not tick or order flow data. Levels for each UTC day come from the previous day's profile (no look-ahead). A setup is judged on a closed candle and its entry is that close.</div>
      <div>
        <b className="small">Levels for today (from the previous UTC day)</b>
        {L ? (<div className="small">POC {fmtPrice(L.poc)} | VAH {fmtPrice(L.vah)} | VAL {fmtPrice(L.val)} | prior range {fmtPrice(L.lo)} to {fmtPrice(L.hi)}. HVN: {L.hvn.length ? L.hvn.map(fmtPrice).join(", ") : "none"}. LVN zones: {L.lvn.length ? L.lvn.map((z) => `${fmtPrice(z.lo)} to ${fmtPrice(z.hi)}`).join(", ") : "none"}. Last price {fmtPrice(lastClose)} is {where}, {(((lastClose - L.poc) / L.poc) * 100).toFixed(2)}% from POC.</div>) : <div className="dim small">No levels yet: the loaded candles do not include a full previous UTC day before today. Scroll left to load more history.</div>}
      </div>
      <div>
        <b className="small">Next triggers (prices where a rule would fire, within 3% of the last price)</b>
        {!L ? <div className="dim small">Waiting for levels.</div> : (() => {
          const trg = pendingTriggers(L, lastClose, atrVal, 3);
          if (!trg.length) return <div className="dim small">No level is within 3% of the last price right now.</div>;
          return (<div style={{ overflowX: "auto" }}><table className="small" style={{ borderCollapse: "collapse", minWidth: 620 }}>
            <thead><tr className="dim"><th align="left">Setup</th><th>Side</th><th>Fires at</th><th>Distance</th><th>Stop</th><th>T1 (R:R)</th><th>T2 (R:R)</th><th align="left">Condition</th></tr></thead>
            <tbody>{trg.slice(0, 8).map((t, k) => (<tr key={k}><td>{KIND_LABEL[t.kind]}</td><td align="center" style={{ color: t.side === "long" ? "var(--up, #19e3a1)" : "var(--down, #ff5c5c)" }}>{t.side}</td><td align="right">{fmtPrice(t.trigger)}</td><td align="right">{t.distPct.toFixed(2)}%</td><td align="right">{fmtPrice(t.stop)}</td><td align="right">{fmtPrice(t.t1)} ({f2(t.rr1)})</td><td align="right">{fmtPrice(t.t2)} ({f2(t.rr2)})</td><td>{t.note}</td></tr>))}</tbody>
          </table></div>);
        })()}
        <div className="dim small">These are plans, not signals: the stop buffer uses the current ATR ({fmtPrice(atrVal)}), and the rule still has to see a closed candle do it. Distances are from the last price.</div>
      </div>
      <div>
        <b className="small">Current setups (last 12 candles, plus any still open)</b>
        {live.length === 0 ? <div className="dim small">None right now. Nothing is forced.</div> : (
          <div style={{ overflowX: "auto" }}><table className="small" style={{ borderCollapse: "collapse", minWidth: 560 }}>
            <thead><tr className="dim"><th align="left">Signal candle</th><th align="left">Setup</th><th>Side</th><th>Entry</th><th>Stop</th><th>T1 (R:R)</th><th>T2 (R:R)</th><th>Status</th></tr></thead>
            <tbody>{live.map((t) => (<tr key={t.i + t.kind} title={t.note}><td>{fmtT(t.time)}</td><td>{KIND_LABEL[t.kind]}</td><td align="center" style={{ color: t.side === "long" ? "var(--up, #19e3a1)" : "var(--down, #ff5c5c)" }}>{t.side}</td><td align="right">{fmtPrice(t.entry)}</td><td align="right">{fmtPrice(t.stop)}</td><td align="right">{fmtPrice(t.t1)} ({f2(t.rr1)})</td><td align="right">{fmtPrice(t.t2)} ({f2(t.rr2)})</td><td align="center">{STATUS[t.outcome]}</td></tr>))}</tbody>
          </table></div>)}
      </div>
      <div>
        <b className="small">Rule backtest on the loaded history</b>
        <div className="dim small">{candlesN.toLocaleString()} candles, {data.days} usable days (a day needs a full previous day). Exit at the first target (T1), at the stop (checked first when one candle touches both), or after 24 candles at the close. 0.1% round-trip cost charged in R. Results are in R, where 1R is the distance from entry to stop.</div>
        {data.all.n === 0 ? <div className="dim small">No closed setups in the loaded history.</div> : (
          <div style={{ overflowX: "auto" }}><table className="small" style={{ borderCollapse: "collapse", minWidth: 520 }}>
            <thead><tr className="dim"><th align="left">Setup</th><th>Trades</th><th>Win rate</th><th>Avg R</th><th>Total R</th><th>Profit factor</th><th>Max drawdown (R)</th></tr></thead>
            <tbody>{kinds.map((k) => { const s = data.byKind[k]; return (<tr key={k}><td>{KIND_LABEL[k]}</td><td align="center">{s.n}</td><td align="center">{s.n ? pct(s.winRate) : "-"}</td><td align="center">{s.n ? f2(s.avgR) : "-"}</td><td align="center">{s.n ? f2(s.totalR) : "-"}</td><td align="center">{s.n ? f2(s.profitFactor) : "-"}</td><td align="center">{s.n ? f2(s.maxDD) : "-"}</td></tr>); })}
              <tr><td><b>All</b></td><td align="center">{data.all.n}</td><td align="center">{pct(data.all.winRate)}</td><td align="center">{f2(data.all.avgR)}</td><td align="center">{f2(data.all.totalR)}</td><td align="center">{f2(data.all.profitFactor)}</td><td align="center">{f2(data.all.maxDD)}</td></tr></tbody>
          </table></div>)}
        {data.all.n > 0 && data.all.n < 30 && <div className="warn small">Only {data.all.n} closed trades. That is too few to say anything about an edge. Treat these numbers as an example of how the rules behaved, not a result.</div>}
        <div className="dim small">Past behaviour on this one symbol and timeframe does not predict the future. No slippage model, no partial fills, fixed rules, nothing tuned to look good.</div>
      </div>
    </div>
  );
}
