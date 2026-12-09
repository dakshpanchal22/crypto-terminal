import { useState } from "react";
import { ChartCanvas } from "./chart/ChartCanvas";
import { useCandleHistory } from "./useCandleHistory";
import type { ChartType } from "./chartTools";
import type { Indicators } from "./workspace";
import type { Theme } from "./theme";

type CellProps = { symbol: string; interval: string; onSymbol: (s: string) => void; onInterval: (i: string) => void; intervals: string[]; chartType: ChartType; ind: Indicators; theme: Theme };

function Cell(p: CellProps) {
  const { candles, error, loadingOlder, reachedStart, loadOlder } = useCandleHistory(p.symbol, p.interval);
  const [draft, setDraft] = useState(p.symbol);
  return (
    <div className="panel" style={{ minWidth: 0 }}>
      <div className="row" style={{ gap: 6, marginBottom: 4 }}>
        <input aria-label="Symbol" value={draft} onChange={(e) => setDraft(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter" && /^[A-Z0-9]{5,15}$/.test(draft)) p.onSymbol(draft); }} style={{ width: 110 }} />
        <select aria-label="Interval" value={p.interval} onChange={(e) => p.onInterval(e.target.value)}>{p.intervals.map((i) => <option key={i} value={i}>{i}</option>)}</select>
        <span className="dim small">Enter applies the pair (Binance spot)</span>
      </div>
      {error && <div className="warn">Could not load {p.symbol}: {error}</div>}
      {candles.length === 0 && !error ? <div className="dim">Loading candles...</div> :
        <ChartCanvas candles={candles} chartType={p.chartType} ind={p.ind} theme={p.theme} interval={p.interval} compare={null} symbol={p.symbol} compareSymbol={null} reachedStart={reachedStart} loadingOlder={loadingOlder} onNeedOlder={loadOlder} compact syncId="grid" />}
    </div>
  );
}

const DEFAULTS = [["BTCUSDT", "1h"], ["ETHUSDT", "1h"], ["SOLUSDT", "1h"], ["BNBUSDT", "1h"]];

export function ChartGrid({ count, intervals, chartType, ind, theme }: { count: 2 | 4; intervals: string[]; chartType: ChartType; ind: Indicators; theme: Theme }) {
  const [cells, setCells] = useState(DEFAULTS.map(([symbol, interval]) => ({ symbol, interval })));
  const set = (i: number, patch: Partial<{ symbol: string; interval: string }>) => setCells((c) => c.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div>
      <div className="dim small" style={{ marginBottom: 4 }}>Each pane has its own pair and timeframe. The crosshair time is synced across panes. Drawings are saved per pair and timeframe.</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        {cells.slice(0, count).map((c, i) => <Cell key={i} symbol={c.symbol} interval={c.interval} intervals={intervals} onSymbol={(s) => set(i, { symbol: s })} onInterval={(v) => set(i, { interval: v })} chartType={chartType} ind={ind} theme={theme} />)}
      </div>
    </div>
  );
}
