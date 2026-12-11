import { useEffect, useMemo, useRef, useState } from "react";
import { watchScrollHints } from "./scrollHint";
import { Tour } from "./Tour";
import { LiquidationsPanel } from "./LiquidationsPanel";
import { SpotPanel } from "./SpotPanel";
import { RiskPanel } from "./RiskPanel";
import { NewsPanel } from "./NewsPanel";
import { ForwardRead } from "./ForwardRead";
import { ScreenerPanel } from "./ScreenerPanel";
import { AlertContext, BOOK_CHANGED, chartMarks as deriveMarks, oiForSymbol, PAPER_KEY, RULES_KEY, type AlertRule, type ChartMarks } from "./alerts";
import type { PaperAccount } from "./paper";
import { AlertsPanel } from "./AlertsPanel";
import { PaperPanel } from "./PaperPanel";
import { fetchDerivatives } from "./derivatives";
import { BacktestPanel } from "./BacktestPanel";
import { ChartCanvas } from "./chart/ChartCanvas";
import { ChartGrid } from "./ChartGrid";
import { CloudPanel } from "./CloudPanel";
import { AssistantPanel } from "./AssistantPanel";
import { buildContext } from "./assistant";
import { useCandleHistory } from "./useCandleHistory";
import { candleRefreshMs, useOnScreen } from "./polling";
import { ALL_INTERVALS } from "./chart/math";
import { FundingOiPanel } from "./FundingOiPanel";
import { fetchOiUsd } from "./derivdata";
import { OrderBook, SignalPanel, TradesTape } from "./Panels";
import { evaluate } from "./signals";
import { Candle } from "./types";
import { HOSTED, HISTORY_API } from "./hosted";
import { WatchlistPanel } from "./WatchlistPanel";
import { ChartControls } from "./ChartControls";
import { fetchCandles as fetchCmp } from "./hosted";
import { loadPanels, savePanels, loadWorkspaces, saveWorkspaces, DEFAULT_IND, type Indicators, type PanelState, type Workspace } from "./workspace";
import type { ChartType } from "./chartTools";
import { useTheme } from "./theme";
import { createPortal } from "react-dom";
import { bootStage, canDismiss, dismissBoot, dismissOnFirstInput, markChartVisible, updateBoot } from "./splash";
import { useEngine } from "./useEngine";
import { num0 } from "./format";

const span = (ms: number) => (ms >= 3_600_000 ? `${(ms / 3_600_000).toFixed(1)}h` : ms >= 60_000 ? `${Math.round(ms / 60_000)}m` : `${Math.round(ms / 1000)}s`);

const INTERVALS = ALL_INTERVALS;

export default function App() {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setIntervalValue] = useState("5m");
  // Declared before the candle read: what is on screen decides how often the candles may be read.
  const onScreen = useOnScreen();
  const [panels, setPanelsState] = useState<PanelState>(loadPanels);
  const setPanels = (p: PanelState) => { setPanelsState(p); savePanels(p); };
  const [tab, setTab] = useState<"chart" | "backtest" | "cloud" | "ai">(/ws=[A-Za-z0-9_-]{16,64}/.test(location.hash) ? "cloud" : "chart");
  const live = useEngine(symbol);
  // The candles are read for the chart, but the signal panel and the alert rules read them too, and both stay
  // on screen on the Backtest tab and keep working behind a section page. So the cadence follows the fastest
  // reader that is actually on, and stops when there is none (polling.ts). A hidden chart never polls.
  const barsReaderOn = panels.signal || panels.alerts;
  const { candles: history, error, refreshError, refreshFailedSince, loadingOlder, reachedStart, loadOlder } = useCandleHistory(symbol, interval, candleRefreshMs(tab, barsReaderOn, onScreen));
  const theme = useTheme();
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [ind, setInd] = useState<Indicators>(DEFAULT_IND);
  const [compare, setCompare] = useState<string[]>([]);
  const [cmpList, setCmpList] = useState<{ symbol: string; candles: Candle[] }[]>([]);
  const [cmpErr, setCmpErr] = useState<string | null>(null);
  const [workspaces, setWorkspacesState] = useState<Workspace[]>(loadWorkspaces);
  const setWorkspaces = (w: Workspace[]) => { setWorkspacesState(w); saveWorkspaces(w); };
  const currentWs = (): Workspace => ({ name: "", symbol, interval, chartType, ind, compare, panels });
  const applyWs = (w: Workspace) => { setSymbol(w.symbol); setIntervalValue(w.interval); setChartType(w.chartType); setInd(w.ind); setCompare(w.compare); setPanels(w.panels); };
  const cmpKey = compare.join(",");
  // A sideways-scrollable panel has to say so, on every panel, not only the wide tables.
  useEffect(() => watchScrollHints(), []);

  useEffect(() => {
    const syms = cmpKey ? cmpKey.split(",") : [];
    if (syms.length === 0) { setCmpList([]); setCmpErr(null); return; }
    // Comparison lines are drawn on the chart and nowhere else, so they are not read while the chart is away.
    if (!onScreen || tab !== "chart") return;
    let dead = false;
    const go = () => Promise.all(syms.map((s) => fetchCmp(s, interval, 1000).then((c) => ({ symbol: s, candles: c })).catch(() => null)))
      .then((r) => { if (dead) return; const ok = r.filter((x): x is { symbol: string; candles: Candle[] } => !!x); setCmpList(ok); setCmpErr(ok.length === syms.length ? null : `Could not load ${syms.filter((s) => !ok.some((o) => o.symbol === s)).join(", ")} (Binance spot pairs only)`); });
    go();
    const t = setInterval(go, 30000);
    return () => { dead = true; clearInterval(t); };
  }, [cmpKey, interval, onScreen, tab]);
  // Keeps the stored 5-minute history fresh while the terminal is open (the Worker refreshes when older than 5 min).
  useEffect(() => {
    const ping = () => { fetch(`${HISTORY_API}/api/health`).catch(() => {}); };
    ping();
    const t = setInterval(ping, 300000);
    return () => clearInterval(t);
  }, []);
  const [layout, setLayout] = useState<1 | 2 | 3 | 4 | 6>(1);
  const [funding, setFunding] = useState<number | null>(null);
  const prevFunding = useRef<number | null>(null);
  const [oi, setOi] = useState<{ symbol: string; venue: string; usd: number } | null>(null);
  useEffect(() => {
    let c = false;
    // A read for the previous symbol must not survive the switch: open interest is per coin, and a stale number here
    // feeds both the signal and any open-interest alert rule.
    setOi(null);
    const loadOi = () => fetchOiUsd(symbol.replace(/(USDT|USDC|USD)$/i, "")).then((r) => { if (!c && r) setOi({ symbol, venue: r.venue, usd: r.usd }); }).catch(() => {});
    loadOi();
    const to = setInterval(loadOi, 60000);
    return () => { c = true; clearInterval(to); };
  }, [symbol]);
  useEffect(() => {
    let c = false;
    const load = () => fetchDerivatives(symbol).then((r) => { if (!c) setFunding((cur) => { prevFunding.current = cur; return r.find((x) => x.fundingRate !== null)?.fundingRate ?? null; }); });
    setFunding(null);
    load();
    const t = setInterval(load, 60000);
    return () => { c = true; clearInterval(t); };
  }, [symbol]);

  // Make the newest candle "live" by using the latest trade price as its close.
  const candles = useMemo(() => {
    if (history.length === 0 || live.lastPrice === null) return history;
    const last = history[history.length - 1];
    const p = live.lastPrice;
    return [...history.slice(0, -1), { ...last, close: p, high: Math.max(last.high, p), low: Math.min(last.low, p) }];
  }, [history, live.lastPrice]);

  // Fills, the open position and live alert levels, read from the same storage the Paper and Alerts panels write.
  // The panels fire BOOK_CHANGED after every save, so this is one book seen twice, not two copies of it.
  const [marks, setMarks] = useState<ChartMarks>({ fills: [], levels: [], notes: [] });
  useEffect(() => {
    const read = () => {
      let acc: PaperAccount | null = null;
      let rules: AlertRule[] = [];
      try { const raw = localStorage.getItem(PAPER_KEY); if (raw) acc = JSON.parse(raw) as PaperAccount; } catch { acc = null; }
      try { const raw = localStorage.getItem(RULES_KEY); const parsed = raw ? JSON.parse(raw) : []; if (Array.isArray(parsed)) rules = parsed as AlertRule[]; } catch { rules = []; }
      setMarks(deriveMarks(acc, rules, symbol));
    };
    read();
    window.addEventListener(BOOK_CHANGED, read);
    window.addEventListener("storage", read);
    return () => { window.removeEventListener(BOOK_CHANGED, read); window.removeEventListener("storage", read); };
  }, [symbol]);
  const chartMarks = marks;

  // Splash screen: follow real readiness, then fade out.
  const ready = live.connected && history.length > 0;
  // A click, a tap or a key press leaves the intro at once, so nobody waits on an animation.
  useEffect(() => dismissOnFirstInput(), []);
  useEffect(() => {
    updateBoot(bootStage(live.connected, history.length > 0));
    if (ready) markChartVisible();
  }, [live.connected, history.length, ready]);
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

  // What the live spot tape actually holds: the chart states this instead of implying a longer window.
  const spotTape = useMemo(() => {
    const tr = live.trades;
    if (!tr.length) return { n: 0, windowMs: 0 };
    let lo = Infinity, hi = -Infinity;
    for (const t of tr) { if (t.time < lo) lo = t.time; if (t.time > hi) hi = t.time; }
    return { n: tr.length, windowMs: hi - lo };
  }, [live.trades]);
  const signal = useMemo(() => evaluate(candles.map((c) => c.close)), [candles]);

  const alertCtx: AlertContext = useMemo(() => {
    const t = live.tickers[symbol];
    const chg = t ? ((Number(t.c) - Number(t.o)) / Number(t.o)) * 100 : null;
    return {
      symbol,
      price: live.lastPrice ?? (t ? Number(t.c) : null),
      change24hPct: chg,
      fundingRate: funding,
      fundingPrev: prevFunding.current,
      openInterestUsd: oiForSymbol(oi, symbol)?.usd ?? null,
      oiVenue: oiForSymbol(oi, symbol)?.venue ?? null,
      verdict: signal?.verdict ?? null,
    };
  }, [live.tickers, live.lastPrice, signal, symbol, funding, oi]);

  const [statusEl, setStatusEl] = useState<HTMLElement | null>(null);
  useEffect(() => setStatusEl(document.getElementById("nav-status")), []);
  const statusNode = <span className={"status " + (live.connected ? "up" : "down")}>{live.connected ? (HOSTED ? "live: Binance spot stream" : "engine connected") : HOSTED ? "connecting to Binance spot..." : "engine offline: start it with cargo run"}</span>;
  // Six jumps into things that already work, checked one by one. The Assistant tab is deliberately absent: it is
  // parked, and pointing a stranger at a parked feature is worse than leaving it out.
  // Alerts, news and funding are already on by default, so "showing" them would be a jump that goes nowhere.
  // These three take the reader to the panel instead, and mark it briefly so the eye lands on it.
  const jumpTo = (re: RegExp) => {
    const h = Array.from(document.querySelectorAll("h3")).find((el) => re.test(el.textContent || ""));
    if (!h) return;
    h.scrollIntoView({ block: "start", behavior: "smooth" });
    const panel = h.closest(".panel");
    if (panel) { panel.classList.add("jump-hit"); window.setTimeout(() => panel.classList.remove("jump-hit"), 1600); }
  };
  const tour = [
    { label: "Backtester", hint: "run a rule over past candles", go: () => setTab("backtest") },
    { label: "Multi-chart layouts", hint: "two to six charts side by side", go: () => { setLayout(4); setTab("chart"); } },
    { label: "Alerts", hint: "fire once per price or funding crossing", go: () => { setTab("chart"); jumpTo(/alerts/i); } },
    { label: "News and the AI brief", hint: "headlines and a written read of them", go: () => { setTab("chart"); jumpTo(/^news/i); } },
    { label: "Funding and open interest", hint: "per venue, for this pair", go: () => { setTab("chart"); jumpTo(/funding/i); } },
    { label: "Order Flow footprint", hint: "buy x sell per price band, full screen", go: () => { window.location.hash = "#/orderflow"; } },
  ];
  return (
    <div className="app">
      <Tour entries={tour} />
      {statusEl && createPortal(statusNode, statusEl)}
      <div className={"grid" + (layout !== 1 ? " wide" : "")}>
        <div className="col-left">
          {panels.watchlist && <WatchlistPanel selected={symbol} onSelect={setSymbol} />}
          {panels.signal && <SignalPanel signal={signal} price={live.lastPrice ?? candles[candles.length - 1]?.close ?? null} />}
          {panels.alerts && <AlertsPanel ctx={alertCtx} />}
          {panels.paper && <PaperPanel symbol={symbol} interval={interval} quoteAt={live.lastTradeAt} prices={Object.fromEntries([...Object.entries(live.tickers).map(([k, t]) => [k, Number(t.c)]), ...(live.lastPrice ? [[symbol, live.lastPrice]] : [])])} />}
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
          {refreshFailedSince !== null && (
            <div className="warn">
              The 20-second candle refresh stopped answering at {new Date(refreshFailedSince).toLocaleTimeString()}
              {refreshError ? ` (${refreshError})` : ""}, so the newest candle here is older than the clock while the price keeps updating.
            </div>
          )}
          <div className="tabs">
            <button className={tab === "chart" ? "active" : ""} onClick={() => setTab("chart")}>Chart</button>
            <button className={tab === "backtest" ? "active" : ""} onClick={() => setTab("backtest")}>Backtest</button>
            <button className={tab === "cloud" ? "active" : ""} onClick={() => setTab("cloud")}>Cloud</button>
            <button className={tab === "ai" ? "active" : ""} onClick={() => setTab("ai")}>Assistant</button>
            <span className="dim small">Layout</span>
            {([1, 2, 3, 4, 6] as const).map((n) => <button key={n} className={layout === n ? "active" : ""} onClick={() => { setLayout(n); setTab("chart"); }} title={n === 1 ? "Single chart" : `${n} synced charts`}>{n === 1 ? "1 chart" : `${n} charts`}</button>)}
          </div>
          {tab === "chart" && layout !== 1 && <ChartGrid count={layout} intervals={INTERVALS} chartType={chartType} ind={ind} theme={theme} />}
          {tab === "chart" && layout === 1 && (candles.length === 0 && !error ? <div className="panel dim">Loading candles from the engine...</div> : <ChartCanvas marks={chartMarks} trades={live.trades} candles={candles} chartType={chartType} ind={ind} theme={theme} interval={interval} compare={cmpList[0]?.candles ?? null} symbol={symbol} compareSymbol={cmpList[0]?.symbol ?? null} extraCompare={cmpList.slice(1)} reachedStart={reachedStart} loadingOlder={loadingOlder} onNeedOlder={loadOlder} sourceNote={`Candles: Binance public spot klines for ${symbol} at ${interval}, fetched by this browser from the exchange's own API. The newest candle refreshes every 20 seconds and scrolling left loads older pages. Footprint, cumulative delta and big prints are built from the live Binance spot trade stream this page holds: ${num0(spotTape.n)} prints${spotTape.windowMs ? ` covering the last ${span(spotTape.windowMs)}` : ""}. Bars outside that window are drawn from candle volume and say so. Volume profile is measured where the tape reaches and modelled from candle volume elsewhere.`} />)}
          {tab === "cloud" && <CloudPanel />}
          {tab === "ai" && <AssistantPanel symbol={symbol} context={buildContext({ symbol, interval, candles, signal, lastPrice: live.lastPrice ?? null })} />}
          {tab === "backtest" && <BacktestPanel symbol={symbol} interval={interval} depth={live.depth} venueName={HOSTED ? "Binance spot" : "the local engine"} />}
        </div>
        <div className="col-right">
          {panels.orderbook && <OrderBook depth={live.depth} symbol={symbol} />}
          {panels.trades && <TradesTape trades={live.trades} symbol={symbol} />}
          {panels.derivatives && <FundingOiPanel symbol={symbol} />}
          {panels.liquidations && <LiquidationsPanel symbol={symbol} />}
          {panels.spot && <SpotPanel symbol={symbol} />}
          {panels.news && <NewsPanel symbol={symbol} />}
          {panels.forward && <ForwardRead />}
          {panels.screener && <ScreenerPanel />}
          {panels.risk && <RiskPanel symbol={symbol} price={live.lastPrice ?? 0} prices={Object.fromEntries([...Object.entries(live.tickers).map(([k, t]) => [k, Number(t.c)]), ...(live.lastPrice ? [[symbol, live.lastPrice]] : [])])} />}
        </div>
      </div>
      <footer className="dim small">Krypto Shesha, co-powered by Shesha Fintech and AI. Research tool. Public market data only. No real orders, ever. Paper trading uses fake money.</footer>
    </div>
  );
}
