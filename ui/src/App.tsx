import { useEffect, useMemo, useState } from "react";
import { LiquidationsPanel } from "./LiquidationsPanel";
import { SpotPanel } from "./SpotPanel";
import { RiskPanel } from "./RiskPanel";
import { NewsPanel } from "./NewsPanel";
import { ScreenerPanel } from "./ScreenerPanel";
import { AlertContext } from "./alerts";
import { AlertsPanel } from "./AlertsPanel";
import { PaperPanel } from "./PaperPanel";
import { fetchDerivatives } from "./derivatives";
import { BacktestPanel } from "./BacktestPanel";
import { CandleChart } from "./CandleChart";
import { DerivativesPanel } from "./DerivativesPanel";
import { OrderBook, SignalPanel, TradesTape } from "./Panels";
import { evaluate } from "./signals";
import { Candle } from "./types";
import { fetchCandles, HOSTED } from "./hosted";
import { WatchlistPanel } from "./WatchlistPanel";
import { ChartControls } from "./ChartControls";
import { fetchCandles as fetchCmp } from "./hosted";
import { loadPanels, savePanels, loadWorkspaces, saveWorkspaces, DEFAULT_IND, type Indicators, type PanelState, type Workspace } from "./workspace";
import type { ChartType } from "./chartTools";
import { useTheme } from "./theme";
import { createPortal } from "react-dom";
import { bootStage, canDismiss, dismissBoot, updateBoot } from "./splash";
import { useEngine } from "./useEngine";

const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"];

export default function App() {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setIntervalValue] = useState("5m");
  const [history, setHistory] = useState<Candle[]>([]);
  const [error, setError] = useState<string | null>(null);
  const live = useEngine(symbol);
  const theme = useTheme();
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [ind, setInd] = useState<Indicators>(DEFAULT_IND);
  const [compare, setCompare] = useState<string | null>(null);
  const [cmpCandles, setCmpCandles] = useState<Candle[] | null>(null);
  const [cmpErr, setCmpErr] = useState<string | null>(null);
  const [panels, setPanelsState] = useState<PanelState>(loadPanels);
  const setPanels = (p: PanelState) => { setPanelsState(p); savePanels(p); };
  const [workspaces, setWorkspacesState] = useState<Workspace[]>(loadWorkspaces);
  const setWorkspaces = (w: Workspace[]) => { setWorkspacesState(w); saveWorkspaces(w); };
  const currentWs = (): Workspace => ({ name: "", symbol, interval, chartType, ind, compare, panels });
  const applyWs = (w: Workspace) => { setSymbol(w.symbol); setIntervalValue(w.interval); setChartType(w.chartType); setInd(w.ind); setCompare(w.compare); setPanels(w.panels); };
  useEffect(() => {
    if (!compare) { setCmpCandles(null); setCmpErr(null); return; }
    let dead = false;
    const go = () => fetchCmp(compare, interval, 300).then((c) => { if (!dead) { setCmpCandles(c); setCmpErr(null); } }).catch(() => { if (!dead) { setCmpCandles(null); setCmpErr(`Could not load ${compare} (is it a Binance spot pair?)`); } });
    go();
    const t = setInterval(go, 30000);
    return () => { dead = true; clearInterval(t); };
  }, [compare, interval]);
  const [tab, setTab] = useState<"chart" | "backtest">("chart");
  const [funding, setFunding] = useState<number | null>(null);
  useEffect(() => {
    let c = false;
    const load = () => fetchDerivatives(symbol).then((r) => { if (!c) setFunding(r.find((x) => x.fundingRate !== null)?.fundingRate ?? null); });
    setFunding(null);
    load();
    const t = setInterval(load, 60000);
    return () => { c = true; clearInterval(t); };
  }, [symbol]);

  // Load candle history from the engine whenever the symbol or interval changes.
  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchCandles(symbol, interval, 300)
      .then((c: Candle[]) => !cancelled && setHistory(c))
      .catch((e) => !cancelled && setError(String(e)));
    // Refresh every 20 seconds so new candles appear.
    const t = setInterval(() => {
      fetchCandles(symbol, interval, 300)
        .then((c: Candle[]) => !cancelled && setHistory(c))
        .catch(() => {});
    }, 20000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [symbol, interval]);

  // Make the newest candle "live" by using the latest trade price as its close.
  const candles = useMemo(() => {
    if (history.length === 0 || live.lastPrice === null) return history;
    const last = history[history.length - 1];
    const p = live.lastPrice;
    return [...history.slice(0, -1), { ...last, close: p, high: Math.max(last.high, p), low: Math.min(last.low, p) }];
  }, [history, live.lastPrice]);

  // Splash screen: follow real readiness, then fade out.
  const ready = live.connected && history.length > 0;
  useEffect(() => {
    updateBoot(bootStage(live.connected, history.length > 0));
  }, [live.connected, history.length]);
  useEffect(() => {
    const tick = () => {
      if (canDismiss(performance.now(), ready)) {
        dismissBoot();
        return true;
      }
      return false;
    };
    if (tick()) return;
    const t = setInterval(() => tick() && clearInterval(t), 100);
    return () => clearInterval(t);
  }, [ready]);

  const signal = useMemo(() => evaluate(candles.map((c) => c.close)), [candles]);

  const alertCtx: AlertContext = useMemo(() => {
    const t = live.tickers[symbol];
    const chg = t ? ((Number(t.c) - Number(t.o)) / Number(t.o)) * 100 : null;
    return {
      symbol,
      price: live.lastPrice ?? (t ? Number(t.c) : null),
      change24hPct: chg,
      fundingRate: funding,
      verdict: signal?.verdict ?? null,
    };
  }, [live.tickers, live.lastPrice, signal, symbol, funding]);

  const [statusEl, setStatusEl] = useState<HTMLElement | null>(null);
  useEffect(() => setStatusEl(document.getElementById("nav-status")), []);
  const statusNode = <span className={"status " + (live.connected ? "up" : "down")}>{live.connected ? (HOSTED ? "live: Binance public data" : "engine connected") : HOSTED ? "connecting to Binance public data..." : "engine offline: start it with cargo run"}</span>;
  return (
    <div className="app">
      {statusEl && createPortal(statusNode, statusEl)}
      <div className="grid">
        <div className="col-left">
          {panels.watchlist && <WatchlistPanel selected={symbol} onSelect={setSymbol} />}
          {panels.signal && <SignalPanel signal={signal} price={live.lastPrice ?? candles[candles.length - 1]?.close ?? null} />}
          {panels.alerts && <AlertsPanel ctx={alertCtx} />}
          {panels.paper && <PaperPanel symbol={symbol} prices={Object.fromEntries([...Object.entries(live.tickers).map(([k, t]) => [k, Number(t.c)]), ...(live.lastPrice ? [[symbol, live.lastPrice]] : [])])} />}
        </div>
        <div className="col-main">
          <div className="toolbar">
            <b>{symbol}</b>
            {INTERVALS.map((i) => (
              <button key={i} className={i === interval ? "active" : ""} onClick={() => setIntervalValue(i)}>{i}</button>
            ))}
            
          </div>
          <ChartControls chartType={chartType} setChartType={setChartType} ind={ind} setInd={setInd} compare={compare} setCompare={setCompare} panels={panels} setPanels={setPanels} workspaces={workspaces} setWorkspaces={setWorkspaces} current={currentWs} apply={applyWs} />
          {cmpErr && <div className="warn">{cmpErr}</div>}
          {error && <div className="warn">Could not load candles: {error}</div>}
          <div className="tabs">
            <button className={tab === "chart" ? "active" : ""} onClick={() => setTab("chart")}>Chart</button>
            <button className={tab === "backtest" ? "active" : ""} onClick={() => setTab("backtest")}>Backtest</button>
          </div>
          {tab === "chart" && (candles.length === 0 && !error ? <div className="panel dim">Loading candles from the engine...</div> : <CandleChart candles={candles} chartType={chartType} ind={ind} theme={theme} compare={cmpCandles} symbol={symbol} compareSymbol={compare} />)}
          {tab === "backtest" && <BacktestPanel symbol={symbol} interval={interval} />}
        </div>
        <div className="col-right">
          {panels.orderbook && <OrderBook depth={live.depth} />}
          {panels.trades && <TradesTape trades={live.trades} />}
          {panels.derivatives && <DerivativesPanel symbol={symbol} />}
          {panels.liquidations && <LiquidationsPanel symbol={symbol} />}
          {panels.spot && <SpotPanel symbol={symbol} />}
          {panels.news && <NewsPanel symbol={symbol} />}
          {panels.screener && <ScreenerPanel />}
          {panels.risk && <RiskPanel symbol={symbol} price={live.lastPrice ?? 0} prices={Object.fromEntries([...Object.entries(live.tickers).map(([k, t]) => [k, Number(t.c)]), ...(live.lastPrice ? [[symbol, live.lastPrice]] : [])])} />}
        </div>
      </div>
      <footer className="dim small">Krypto Shesha, co-powered by Shesha Fintech and AI. Research tool. Public market data only. No real orders, ever. Paper trading uses fake money.</footer>
    </div>
  );
}
