import { localZoneLabel } from "./format";
import { useState } from "react";
import { ChartCanvas } from "./chart/ChartCanvas";
import { useCandleHistory } from "./useCandleHistory";
import type { ChartType } from "./chartTools";
import { IND_LABELS, sanitizeInd, type Indicators } from "./workspace";
import { indLabel, useParams } from "./chart/params";
import type { Theme } from "./theme";

type CellProps = { idx: number; symbol: string; interval: string; onSymbol: (s: string) => void; onInterval: (i: string) => void; intervals: string[]; chartType: ChartType; ind: Indicators; theme: Theme };

const IND_KEY = "ks.grid.ind.v1";
function loadOwn(i: number): Indicators | null { try { const v = JSON.parse(localStorage.getItem(IND_KEY) || "[]"); return v && v[i] ? sanitizeInd(v[i]) : null; } catch { return null; } }
function saveOwn(i: number, v: Indicators | null) { try { const a = JSON.parse(localStorage.getItem(IND_KEY) || "[]"); const arr = Array.isArray(a) ? a : []; arr[i] = v; localStorage.setItem(IND_KEY, JSON.stringify(arr)); } catch { /* blocked */ } }

function Cell(p: CellProps) {
  const prm = useParams();
  const [own, setOwn] = useState<Indicators | null>(() => loadOwn(p.idx));
  const setOwnSaved = (v: Indicators | null) => { setOwn(v); saveOwn(p.idx, v); };
  const ind = own ?? p.ind;
  const { candles, error, refreshError, refreshFailedSince, loadingOlder, reachedStart, loadOlder } = useCandleHistory(p.symbol, p.interval);
  const [draft, setDraft] = useState(p.symbol);
  return (
    <div className="panel" style={{ minWidth: 0 }}>
      <div className="row" style={{ gap: 6, marginBottom: 4 }}>
        <input aria-label="Symbol" value={draft} onChange={(e) => setDraft(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter" && /^[A-Z0-9]{5,15}$/.test(draft)) p.onSymbol(draft); }} style={{ width: 110 }} />
        <select aria-label="Interval" value={p.interval} onChange={(e) => p.onInterval(e.target.value)}>{p.intervals.map((i) => <option key={i} value={i}>{i}</option>)}</select>
        <span className="dim small">Enter applies the pair (Binance spot)</span>
      </div>
      <details className="params"><summary title="Indicators for this pane">Indicators{own ? " (own set)" : " (shared)"}</summary>
        <label className="small"><input type="checkbox" checked={!!own} onChange={(e) => setOwnSaved(e.target.checked ? { ...p.ind } : null)} /> own set for this pane</label>
        {own && <span className="paramrow">{(Object.keys(IND_LABELS) as (keyof Indicators)[]).map((k) => <label key={k} className="chip"><input type="checkbox" checked={own[k]} onChange={(e) => setOwnSaved({ ...own, [k]: e.target.checked })} />{indLabel(k, IND_LABELS[k], prm)}</label>)}</span>}
      </details>
      <div className="dim small" title="Every pane's time axis is in this zone.">times in {localZoneLabel()}</div>
      {error && <div className="warn">Could not load {p.symbol}: {error}</div>}
      {refreshFailedSince !== null && (
        <div className="warn small">
          Refresh stopped answering at {new Date(refreshFailedSince).toLocaleTimeString()}
          {refreshError ? ` (${refreshError})` : ""}: this pane's newest candle is stale.
        </div>
      )}
      {candles.length === 0 && !error ? <div className="dim">Loading candles...</div> :
        <ChartCanvas candles={candles} chartType={p.chartType} ind={ind} theme={p.theme} interval={p.interval} compare={null} symbol={p.symbol} compareSymbol={null} reachedStart={reachedStart} loadingOlder={loadingOlder} onNeedOlder={loadOlder} compact syncId="grid" />}
    </div>
  );
}

const DEFAULTS = [["BTCUSDT", "1h"], ["ETHUSDT", "1h"], ["SOLUSDT", "1h"], ["BNBUSDT", "1h"], ["XRPUSDT", "1h"], ["DOGEUSDT", "1h"]];
const GRID_KEY = "ks.grid.v1";
function loadCells(): { symbol: string; interval: string }[] {
  const base = DEFAULTS.map(([symbol, interval]) => ({ symbol, interval }));
  try { const v = JSON.parse(localStorage.getItem(GRID_KEY) || "null"); if (Array.isArray(v)) return base.map((b, i) => (v[i] && /^[A-Z0-9]{5,15}$/.test(v[i].symbol) && typeof v[i].interval === "string" ? { symbol: v[i].symbol, interval: v[i].interval } : b)); } catch { /* ignore */ }
  return base;
}

export function ChartGrid({ count, intervals, chartType, ind, theme }: { count: 2 | 3 | 4 | 6; intervals: string[]; chartType: ChartType; ind: Indicators; theme: Theme }) {
  const [cells, setCells] = useState(loadCells);
  const set = (i: number, patch: Partial<{ symbol: string; interval: string }>) => setCells((c) => { const n = c.map((x, j) => (j === i ? { ...x, ...patch } : x)); try { localStorage.setItem(GRID_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  return (
    <div>
      <div className="dim small" style={{ marginBottom: 4 }}>Each pane has its own pair and timeframe. The crosshair time is synced across panes. Drawings are saved per pair and timeframe.</div>
      <div className="chartgrid" style={{ display: "grid", gridTemplateColumns: `repeat(${count === 3 || count === 6 ? 3 : 2}, minmax(0, 1fr))`, gap: 8 }}>
        {cells.slice(0, count).map((c, i) => <Cell key={i} idx={i} symbol={c.symbol} interval={c.interval} intervals={intervals} onSymbol={(s) => set(i, { symbol: s })} onInterval={(v) => set(i, { interval: v })} chartType={chartType} ind={ind} theme={theme} />)}
      </div>
    </div>
  );
}
