// Krypto Shesha chart engine: our own canvas renderer. No third-party chart library.
// Pan (drag), zoom (wheel, +/-), crosshair, log/linear, candles / hollow / Heikin-Ashi / Renko / bars / line / area,
// overlays, volume, volume profile, RSI and MACD panes, drawing tools, and older history loaded on scroll-back.

import { fmtDateTime, localZoneLabel } from "../format";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Candle, Trade } from "../types";
import { bollinger, ema, macd, rsi, sma } from "../indicators";
import { wrapIndicator, wrapLegend } from "./legend";
import { heikinAshi, rebasePct, vwap, type ChartType } from "../chartTools";
import type { Indicators } from "../workspace";
import { CHART_COLORS, type Theme } from "../theme";
import type { ChartMarks } from "../alerts";
import { VpPanel, type VpData } from "./VpPanel";
import { backtest, dayOf, priorDayLevels } from "./vpstrategy";
import { atr, footprintBins, fmtFull, fmtPrice, fmtTimeLabel, fmtVol, indexToTime, INTERVAL_SECONDS, makeScale, kagi, kagiThick, profileStats, spreadLabels, lineBreak, niceTicks, pointFigure, priceRange, renko, timeToIndex, volumeProfile, pinMarkX } from "./math";
import { DEFAULT_PARAMS, resetParams, setParams, useParams } from "./params";
import { htfEma } from "./indicators2";
import { adx as adxFn, cci as cciFn, cmf as cmfFn, hma as hmaFn, mfi as mfiFn, psar as psarFn, roc as rocFn, stochRsi, williamsR, anchoredVwap, atrSeries, donchian, ichimoku, keltner, obv as obvFn, pivots as pivotsFn, sessionLevels, candlePatterns, stochastic, supertrend } from "./indicators2";
import { bigPrints, cumulativeDelta, realFootprint, tapeCoverage, tapeProfile } from "./realfootprint";
import { EVENT_CODE, chartEvents } from "./events";
import { fetchNewsFeed, type NewsItem } from "../news";
import { HISTORY_API } from "../hosted";
import { DRAW_COLORS, POINTS, crossedLine, distToSegment, extendTo, fibExtPrices, fibPrices, loadDrawings, measure, positionStats, saveDrawings, type Drawing, type DrawKind, type Pt } from "./drawings";

type Tool = DrawKind | "measure" | null;
type Props = {
  candles: Candle[]; chartType: ChartType; ind: Indicators; theme: Theme; interval: string; symbol: string;
  compare: Candle[] | null; compareSymbol: string | null;
  extraCompare?: { symbol: string; candles: Candle[] }[];
  reachedStart: boolean; loadingOlder: boolean; onNeedOlder: () => void;
  compact?: boolean; syncId?: string; trades?: Trade[];
  /** Where these candles came from. The spot terminal keeps its Binance wording; the perp chart says its own. */
  sourceNote?: string;
  /** Fills, the open paper position and live alert levels, read from the same book the panels keep. */
  marks?: ChartMarks;
};
const syncBus = new EventTarget();
type SyncMsg = { src: string; t: number | null; group: string };
const AXIS_W = 70, TIME_H = 22, SUB_H = 100, MIN_SP = 1.2, MAX_SP = 60;
const LOG_KEY = "ks.chart.log.v1";
const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: null, label: "Cursor", key: "Esc" }, { id: "trend", label: "Trend", key: "T" }, { id: "ray", label: "Ray", key: "Y" }, { id: "arrow", label: "Arrow", key: "A" }, { id: "hline", label: "H-line", key: "H" },
  { id: "channel", label: "Channel", key: "C" }, { id: "pitchfork", label: "Pitchfork", key: "P" }, { id: "fib", label: "Fib", key: "F" }, { id: "fibext", label: "Fib ext", key: "E" },
  { id: "rect", label: "Box", key: "B" }, { id: "range", label: "Range", key: "R" }, { id: "text", label: "Text", key: "X" }, { id: "avwap", label: "Anchored VWAP", key: "W" }, { id: "alert", label: "Alert line", key: "L" }, { id: "measure", label: "Measure", key: "M" },
  { id: "vline", label: "V-line", key: "V" }, { id: "ellipse", label: "Ellipse", key: "O" }, { id: "long", label: "Long pos", key: "G" }, { id: "short", label: "Short pos", key: "S" }, { id: "vpr", label: "Vol range", key: "I" },
];

export function ChartCanvas(p: Props) {
  const { candles: allCandles, chartType, ind, theme, interval, symbol, compare, reachedStart, loadingOlder, onNeedOlder, marks } = p;
  const [replayT, setReplayT] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const candles = useMemo(() => {
    if (replayT === null) return allCandles;
    let lo = 0, hi = allCandles.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (allCandles[m].time <= replayT) lo = m + 1; else hi = m; }
    return allCandles.slice(0, lo);
  }, [allCandles, replayT]);
  const step = INTERVAL_SECONDS[interval] ?? 60;
  // Real trade prints for the bars the tape actually reaches. Empty unless the footprint view is on.
  const real = useMemo(() => realFootprint(p.trades, allCandles, step, 8), [p.trades, allCandles, step]);
  const realCoverage = tapeCoverage(real);
  // Headlines for the pinned-event layer. One fetch per pair, cached for the session; a failure leaves the
  // layer empty rather than inventing markers.
  const [feed, setFeed] = useState<NewsItem[] | null>(null);
  useEffect(() => {
    let dead = false;
    fetchNewsFeed(HISTORY_API).then((p) => { if (!dead) setFeed(p.items); }).catch(() => { /* no headlines: no news markers */ });
    return () => { dead = true; };
  }, [symbol]);
  const evs = useMemo(() => {
    if (!ind.events || allCandles.length === 0) return [];
    const from = allCandles[0].time, to = allCandles[allCandles.length - 1].time + step;
    return chartEvents(feed, symbol, from, to);
  }, [ind.events, feed, symbol, allCandles, step]);
  const comparing = !!(compare && compare.length > 0);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const ext = useRef<number | null>(null);
  const me = useRef(Math.random().toString(36).slice(2));
  const pz = useRef({ zoom: 1, shift: 0 });
  const [manualPx, setManualPx] = useState(false);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; sp0: number; mx: number; my: number; shift0: number } | null>(null);
  const axisDrag = useRef<{ y: number; zoom: number } | null>(null);
  const view = useRef({ right: 0, spacing: 8, init: false, firstTime: 0 });
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  const [size, setSize] = useState({ w: 800 });
  const [tool, setTool] = useState<Tool>(null);
  const [log, setLog] = useState(() => { try { return localStorage.getItem(LOG_KEY) === "1"; } catch { return false; } });
  const [drawings, setDrawings] = useState<Drawing[]>(() => loadDrawings(symbol));
  const [firedMsgs, setFiredMsgs] = useState<string[]>([]);
  const prevPt = useRef<Pt | null>(null), drawingsRef = useRef<Drawing[]>([]);
  drawingsRef.current = drawings;
  useEffect(() => { // alerts on drawings: fire once when the last price crosses a line that has alerts on
    const lastK = allCandles[allCandles.length - 1]; if (!lastK) return;
    const cur: Pt = { t: lastK.time, p: lastK.close }, prev = prevPt.current; prevPt.current = cur;
    if (!prev || (prev.t === cur.t && prev.p === cur.p)) return;
    let fired: Record<string, number> = {}; try { fired = JSON.parse(localStorage.getItem("ks.draw.fired.v1") ?? "{}") ?? {}; } catch { /* none */ }
    const msgs: string[] = [];
    for (const d of drawingsRef.current) {
      if (!(d.al || d.kind === "alert") || fired[d.id] || !crossedLine(d, prev, cur)) continue;
      fired[d.id] = Date.now(); msgs.push(`${symbol} ${interval}: price crossed your ${d.kind === "alert" ? "alert line" : d.kind === "hline" ? "horizontal line" : d.kind + " line"} (last ${fmtPrice(cur.p)})`);
    }
    if (msgs.length) {
      try { localStorage.setItem("ks.draw.fired.v1", JSON.stringify(fired)); } catch { /* blocked */ }
      setFiredMsgs((m) => [...msgs, ...m].slice(0, 3));
      if (typeof Notification !== "undefined" && Notification.permission === "granted") msgs.forEach((b) => new Notification("Krypto Shesha alert", { body: b }));
    }
  }, [allCandles, symbol, interval]);
  const prm = useParams();
  const [tbOpen, setTbOpen] = useState(false);
  const [narrow, setNarrow] = useState(typeof window !== "undefined" && window.innerWidth < 700);
  useEffect(() => { const f = () => setNarrow(window.innerWidth < 700); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const slim = !!p.compact || narrow;
  const [mtf, setMtf] = useState<string>("");
  useEffect(() => { setMtf(""); }, [interval]);
  const [selected, setSelected] = useState<string | null>(null);
  const pending = useRef<Pt | null>(null);
  const mid = useRef<Pt | null>(null);
  const [label, setLabel] = useState("Note");
  const measureRef = useRef<{ a: Pt; b: Pt } | null>(null);
  const drag = useRef<{ x: number; right: number; moved: boolean } | null>(null);
  const undoSt = useRef<Drawing[][]>([]); const redoSt = useRef<Drawing[][]>([]);
  const [magnet, setMagnet] = useState(() => { try { return localStorage.getItem("ks.magnet") === "1"; } catch { return false; } });
  const edit = useRef<{ id: string; mode: "a" | "b" | "c" | "move"; x: number; y: number; orig: Drawing; changed: boolean } | null>(null);

  const [vh, setVh] = useState(typeof window === "undefined" ? 900 : window.innerHeight);
  useEffect(() => { const f = () => setVh(window.innerHeight); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const MAIN_H = p.compact ? 300 : Math.max(440, Math.min(900, vh - 300));
  const showRsi = ind.rsi && !comparing, showMacd = ind.macd && !comparing;
  const nPanes = comparing ? 0 : [ind.rsi, ind.macd, ind.atr, ind.stoch, ind.obv, ind.adx, ind.cci, ind.willr, ind.mfi, ind.roc, ind.srsi, ind.cmf].filter(Boolean).length;
  const height = MAIN_H + TIME_H + nPanes * SUB_H;
  const intraday = (INTERVAL_SECONDS[interval] ?? 0) > 0 && (INTERVAL_SECONDS[interval] ?? 0) < 86400;
  const vpData = useMemo<VpData | null>(() => {
    if (!ind.vpsetups || !intraday || candles.length < 10) return null;
    const ranges = new Map<number, [number, number]>(); candles.forEach((k, i) => { const d = dayOf(k.time), r = ranges.get(d); if (r) r[1] = i; else ranges.set(d, [i, i]); });
    const levels = priorDayLevels(candles), bt = backtest(candles);
    return { levels, ranges, trades: bt.trades, all: bt.all, byKind: bt.byKind, days: levels.size };
  }, [candles, ind.vpsetups, intraday]);
  const col = CHART_COLORS[theme];

  // What we draw: transformed price series, indicators computed on it.
  const model = useMemo(() => {
    const series: Candle[] = chartType === "heikin" ? heikinAshi(candles) : chartType === "renko" ? renko(candles, Math.max(atr(candles, 14), 1e-12)) : chartType === "linebreak" ? lineBreak(candles, 3) : chartType === "kagi" ? kagi(candles, Math.max(atr(candles, 14) * prm.kagiK, 1e-12)) : chartType === "pnf" ? pointFigure(candles, Math.max(atr(candles, 14) * prm.pnfK, 1e-12), prm.pnfR) : candles;
    const base = chartType === "heikin" ? candles : series;
    const closes = base.map((k) => k.close);
    const cmp = comparing ? rebasePct(candles, compare ?? []) : null;
    const extra = comparing ? (p.extraCompare ?? []).filter((e) => e.candles.length > 1).map((e) => ({ symbol: e.symbol, pts: rebasePct(candles, e.candles).b })) : [];
    const bb = ind.bb ? bollinger(closes, prm.bbN, prm.bbK) : null;
    return {
      series, closes,
      e20: ind.ema20 ? ema(closes, prm.emaA) : null, e50: ind.ema50 ? ema(closes, prm.emaB) : null, s200: ind.sma200 ? sma(closes, prm.sma) : null,
      bbU: bb?.upper ?? null, bbL: bb?.lower ?? null, vw: ind.vwap ? vwap(base) : null,
      rsi: showRsi ? rsi(closes, prm.rsi) : null, macd: showMacd ? macd(closes, prm.macdF, prm.macdS, prm.macdG) : null, cmp, extra,
      st: ind.supertrend ? supertrend(base, prm.stN, prm.stK) : null, dc: ind.donchian ? donchian(base, prm.donN) : null, kc: ind.keltner ? keltner(base, prm.kcN, 10, prm.kcM) : null, ichi: ind.ichimoku ? ichimoku(base) : null,
      atr: ind.atr ? atrSeries(base, prm.atrN) : null, stoch: ind.stoch ? stochastic(base, prm.stochN) : null, obv: ind.obv ? obvFn(base) : null, adx: ind.adx ? adxFn(base, prm.adxN) : null,
      cci: ind.cci ? cciFn(base, prm.cciN) : null, willr: ind.willr ? williamsR(base, prm.wrN) : null, mfi: ind.mfi ? mfiFn(base, prm.mfiN) : null, roc: ind.roc ? rocFn(base, prm.rocN) : null, srsi: ind.srsi ? stochRsi(base) : null, cmf: ind.cmf ? cmfFn(base, prm.cmfN) : null, ps: ind.psar ? psarFn(base) : null, hm: ind.hma ? hmaFn(base) : null, mt: mtf && INTERVAL_SECONDS[mtf] && INTERVAL_SECONDS[mtf] > (INTERVAL_SECONDS[interval] ?? 0) && chartType !== "renko" && chartType !== "linebreak" ? htfEma(base, INTERVAL_SECONDS[mtf], 20) : null,
    };
  }, [candles, chartType, ind, comparing, compare, p.extraCompare, showRsi, showMacd, prm, mtf, interval]);
  const times = useMemo(() => model.series.map((k) => k.time), [model.series]);

  const request = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => { raf.current = 0; draw(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const drawRef = useRef<() => void>(() => {});
  const draw = () => drawRef.current();

  // Keep the view stable when older candles are prepended, start at the newest candles otherwise.
  useEffect(() => {
    const v = view.current, n = model.series.length;
    if (n === 0) return;
    const w = Math.max(100, size.w - AXIS_W);
    if (!v.init || v.firstTime === 0) { v.spacing = Math.min(14, Math.max(5, w / 140)); v.right = n - 1 + 6; v.init = true; }
    else if (times[0] < v.firstTime) { const shift = times.findIndex((t) => t >= v.firstTime); if (shift > 0) v.right += shift; }
    v.firstTime = times[0];
    request();
  }, [model.series, times, size.w, request]);
  useEffect(() => { if (!p.syncId) return; const f = (e: Event) => { const d = (e as CustomEvent<SyncMsg>).detail; if (d.group !== p.syncId || d.src === me.current) return; ext.current = d.t; request(); }; syncBus.addEventListener("sync", f); return () => syncBus.removeEventListener("sync", f); }, [p.syncId, request]);
  useEffect(() => { pz.current = { zoom: 1, shift: 0 }; setManualPx(false); view.current.init = false; view.current.firstTime = 0; pending.current = null; mid.current = null; measureRef.current = null; setSelected(null); undoSt.current = []; redoSt.current = []; setDrawings(loadDrawings(symbol)); }, [symbol, interval]);
  useEffect(() => { try { localStorage.setItem(LOG_KEY, log ? "1" : "0"); } catch { /* ignore */ } request(); }, [log, request]);
  useEffect(() => { request(); }, [theme, chartType, ind, drawings, selected, tool, compare, vpData, request, marks]);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setSize({ w: el.clientWidth })); ro.observe(el); setSize({ w: el.clientWidth }); return () => ro.disconnect(); }, []);

  const applyPz = (r: { min: number; max: number }) => { const { zoom, shift } = pz.current; if (zoom === 1 && shift === 0) return r; const c = (r.min + r.max) / 2 + shift * (r.max - r.min), h = ((r.max - r.min) / 2) * zoom; return { min: log ? Math.max(c - h, r.min * 0.01) : c - h, max: c + h }; };
  const geom = () => {
    const plotW = Math.max(50, size.w - AXIS_W);
    const v = view.current;
    const lo = Math.max(0, Math.floor(v.right + 0.5 - plotW / v.spacing)), hi = Math.min(model.series.length - 1, Math.ceil(v.right + 0.5));
    return { plotW, v, lo, hi };
  };
  const xOf = (i: number) => { const { plotW, v } = geom(); return plotW - (v.right - i + 0.5) * v.spacing; };
  const idxAt = (x: number) => { const { plotW, v } = geom(); return v.right + 0.5 - (plotW - x) / v.spacing; };
  /** Zoom the time axis around a point on the canvas, so the candle under the finger stays under it. */
  const zoomAt = (x: number, factor: number) => { const { plotW, v } = geom(); const idx0 = v.right + 0.5 - (plotW - x) / v.spacing; v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing * factor)); v.right = idx0 - 0.5 + (plotW - x) / v.spacing; clampView(); request(); };

  const clampView = () => {
    const { plotW, v } = geom(), vis = plotW / v.spacing, n = model.series.length;
    v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing));
    v.right = Math.max(Math.min(n - 1, vis * 0.3), Math.min(n - 1 + vis * 0.5, v.right));
  };

  // ---------- drawing ----------
  drawRef.current = () => {
    const canvas = cv.current; if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const W = size.w, H = height;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.width = W + "px"; canvas.style.height = H + "px"; }
    const g = canvas.getContext("2d"); if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = col.bg; g.fillRect(0, 0, W, H);
    g.font = "11px ui-monospace, Menlo, Consolas, monospace"; g.textBaseline = "middle";
    const { plotW, v, lo, hi } = geom();
    const S = model.series, n = S.length;
    if (n === 0) return;
    clampView();
    const vis = S.slice(Math.max(0, lo), hi + 1);

    // ---- header layout, measured before the plot ----
    // The two legend lines are part of the pane, not a banner over it: they are laid out first, the price scale
    // starts under them, and the axis stops where they end. That is what keeps the top tick label out of the same
    // corner as the indicator line, and it is why the line wraps inside the plot width instead of running under the
    // axis and off the canvas edge. Nothing is dropped to make it fit: a figure that will not fit in the rows a pane
    // can spare ends in an ellipsis, and the whole line is carried in the canvas hover title.
    const hov = mouse.current;
    let li = n - 1;
    if (hov && hov.x >= 0 && hov.x <= plotW && hov.y >= 0 && hov.y <= height - TIME_H) li = Math.max(0, Math.min(n - 1, Math.round(idxAt(hov.x))));
    const k = S[li];
    const textW = (t: string) => g.measureText(t).width;
    const chg = k && k.open ? ((k.close / k.open - 1) * 100) : 0;
    const priceLine = !k ? "" : model.cmp ? `${symbol} vs ${[p.compareSymbol, ...model.extra.map((e) => e.symbol)].filter(Boolean).join(", ")}  (% from first shared candle)` : `${symbol} ${interval}  O ${fmtPrice(k.open)}  H ${fmtPrice(k.high)}  L ${fmtPrice(k.low)}  C ${fmtPrice(k.close)}  ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%  Vol ${fmtVol(k.volume)}${chartType === "renko" ? "  (Renko brick = ATR14)" : ""}${chartType === "linebreak" ? "  (3-line break)" : ""}${chartType === "heikin" ? "  (Heikin-Ashi)" : ""}`;
    let indLine = "";
    if (k && !model.cmp) {
      const at = (a: ArrayLike<number> | null | undefined) => (a && Number.isFinite(a[li]) ? a[li] : null);
      const items: string[] = [];
      const pr = (lab: string, v: number | null) => { if (v !== null) items.push(`${lab} ${fmtPrice(v)}`); };
      const os = (lab: string, v: number | null) => { if (v !== null) items.push(`${lab} ${Math.abs(v) >= 1000 ? fmtVol(v) : v.toFixed(2)}`); };
      pr(`EMA${prm.emaA}`, at(model.e20)); pr(`EMA${prm.emaB}`, at(model.e50)); pr(`SMA${prm.sma}`, at(model.s200)); pr("BB up", at(model.bbU)); pr("BB lo", at(model.bbL)); pr("VWAP", at(model.vw)); pr("HMA", at(model.hm)); pr(`${mtf} EMA20`, at(model.mt));
      pr("ST", at(model.st?.line)); pr("SAR", at(model.ps?.sar));
      os("RSI", at(model.rsi)); os("MACD", at(model.macd?.line)); os("Sig", at(model.macd?.signal)); os("ATR", at(model.atr)); os("StK", at(model.stoch?.k)); os("ADX", at(model.adx?.adx)); os("CCI", at(model.cci)); os("%R", at(model.willr)); os("MFI", at(model.mfi)); os("ROC", at(model.roc)); os("SRSI", at(model.srsi?.k)); os("CMF", at(model.cmf)); os("OBV", at(model.obv));
      indLine = items.join("   ");
    }
    const HEAD_ROW = 16, HEAD_PAD = 5, LEGEND_W = Math.max(80, plotW - 16);
    // A compact pane (3, 4 or 6 charts) gets a third row for the price line when two will not carry it. At 1024 a
    // pane is about 293px wide and holds roughly 32 characters per row, while the price line is about 82, so two
    // rows cannot show the close, the change and the volume together. Three rows cost 16px of plot and keep every
    // figure on screen at every width we support. A wide pane still uses one row: the wrap only adds rows it needs.
    const priceRows = p.compact ? 3 : 2;
    // The indicator line gets the same treatment as the price line: as many rows as it needs, up to the same limit,
    // and when it still does not fit the Bollinger pair is dropped on purpose with a marker saying so rather than a
    // figure being ellipsized. It used to be pinned at two rows, which is why the price line read complete on three
    // rows at 1024 while the line below it was cut.
    const indRows = p.compact ? 3 : 2;
    const head1 = wrapLegend(priceLine, LEGEND_W, textW, priceRows);
    const head2 = indLine ? wrapIndicator(indLine, LEGEND_W, textW, indRows) : { rows: [] as string[], overflow: false, dropped: [] as string[], hiddenFigures: 0 };
    const headRows = head1.rows.length + head2.rows.length;
    const headH = headRows ? HEAD_PAD * 2 + headRows * HEAD_ROW : 0;
    // Anything the rows could not carry is in the hover text, including what the marker replaced.
    canvas.title = head1.overflow || head2.overflow || head2.dropped.length ? [priceLine, indLine].filter(Boolean).join("\n") : "";

    // needs older data?
    if (lo < 40 && !reachedStart && !loadingOlder) onNeedOlder();

    // main pane scale
    const mainTop = headH + 8, mainBot = MAIN_H - 4;
    let rng: { min: number; max: number } | null;
    if (model.cmp) {
      const vals: number[] = [];
      const tset = new Set(S.slice(lo, hi + 1).map((k) => k.time));
      for (const q of [...model.cmp.a, ...model.cmp.b, ...model.extra.flatMap((e) => e.pts)]) if (tset.has(q.time)) vals.push(q.value);
      rng = vals.length ? { min: Math.min(...vals) - 1, max: Math.max(...vals) + 1 } : null;
    } else {
      rng = chartType === "line" || chartType === "area" ? lineRange(S, lo, hi) : priceRange(S, lo, hi);
      if (rng && ind.bb && model.bbU && model.bbL) { for (let i = Math.max(0, lo); i <= Math.min(n - 1, hi); i++) { const u = model.bbU[i], l = model.bbL[i]; if (Number.isFinite(u)) rng.max = Math.max(rng.max, u); if (Number.isFinite(l)) rng.min = Math.min(rng.min, l); } }
    }
    if (!rng) return;
    rng = applyPz(rng);
    const sc = makeScale(rng.min, rng.max, mainTop, mainBot - mainTop, log && !model.cmp);

    // grid + price axis
    g.strokeStyle = col.grid; g.fillStyle = col.text; g.lineWidth = 1;
    const ticks = sc.log ? logTicks(rng.min, rng.max) : niceTicks(rng.min, rng.max, 8);
    for (const t of ticks) { const y = Math.round(sc.y(t)) + 0.5; if (y < mainTop || y > mainBot) continue; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.textAlign = "left"; g.fillText(model.cmp ? t.toFixed(1) + "%" : fmtPrice(t), plotW + 6, y); }
    // time grid
    const every = Math.max(1, Math.ceil(95 / v.spacing));
    let prevT: number | null = null; g.textAlign = "center";
    for (let i = Math.max(0, lo); i <= hi; i++) {
      if (i % every !== 0) continue;
      const x = Math.round(xOf(i)) + 0.5; g.strokeStyle = col.grid; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, height - TIME_H); g.stroke();
      g.fillStyle = col.text; g.fillText(fmtTimeLabel(S[i].time, step, prevT), x, height - TIME_H / 2); prevT = S[i].time;
    }
    g.strokeStyle = col.border; g.beginPath(); g.moveTo(plotW + 0.5, 0); g.lineTo(plotW + 0.5, height - TIME_H); g.moveTo(0, height - TIME_H + 0.5); g.lineTo(W, height - TIME_H + 0.5); g.stroke();

    g.save(); g.beginPath(); g.rect(0, 0, plotW, MAIN_H); g.clip();
    const bw = Math.max(1, Math.floor(v.spacing * 0.7));
    const poly = (arr: ArrayLike<number>, color: string, w = 1, yf: (v: number) => number = sc.y) => {
      g.strokeStyle = color; g.lineWidth = w; g.beginPath(); let on = false;
      for (let i = Math.max(0, lo - 1); i <= Math.min(n - 1, hi + 1); i++) { const val = arr[i]; if (!Number.isFinite(val)) { on = false; continue; } const x = xOf(i), y = yf(val); if (on) g.lineTo(x, y); else { g.moveTo(x, y); on = true; } }
      g.stroke();
    };

    // volume (bottom 18% of main)
    if (ind.volume && !model.cmp) {
      let vmax = 0; for (const k of vis) vmax = Math.max(vmax, k.volume);
      if (vmax > 0) for (let i = Math.max(0, lo); i <= hi; i++) { const k = S[i]; if (!k.volume) continue; const h = (k.volume / vmax) * MAIN_H * 0.16; g.fillStyle = (k.close >= k.open ? col.up : col.down) + "55"; g.fillRect(Math.round(xOf(i) - bw / 2), mainBot - h, bw, h); }
    }
    // volume profile: measured from the tape when it covers what is on screen, otherwise the candle model
    if (ind.vprofile && !model.cmp) {
      const fromMs = S[Math.max(0, lo)].time * 1000, toMs = (S[Math.min(n - 1, hi)].time + step) * 1000;
      const tp = tapeProfile(p.trades, fromMs, toMs, 48);
      const vp = tp ?? volumeProfile(S, lo, hi, 48);
      if (vp) {
        const mx = Math.max(...vp.total) || 1, bh = (vp.hi - vp.lo) / vp.total.length, pw = plotW * 0.22;
        vp.total.forEach((t, j) => { const y1 = sc.y(vp.lo + bh * (j + 1)), y0 = sc.y(vp.lo + bh * j), w = (t / mx) * pw, wu = (vp.up[j] / mx) * pw; g.fillStyle = col.down + "40"; g.fillRect(plotW - w, y1 + 0.5, w, Math.max(1, y0 - y1 - 1)); g.fillStyle = col.up + "40"; g.fillRect(plotW - w, y1 + 0.5, wu, Math.max(1, y0 - y1 - 1)); });
        const st = profileStats(vp);
        g.font = "10px monospace"; g.textAlign = "right";
        // POC, VAH and VAL sit a few dollars apart on a tight value area, which used to print three labels on top of
        // each other. The lines stay at the true price; only the text is pushed apart.
        const rows = ([["POC", st.poc, col.a], ["VAH", st.vah, "#5aa9ff"], ["VAL", st.val, "#5aa9ff"]] as [string, number, string][])
          .map((r) => ({ r, y: sc.y(r[1]) })).filter((q) => q.y >= mainTop && q.y <= mainBot);
        const labelY = spreadLabels(rows.map((q) => q.y), 12, mainTop + 10, mainBot);
        rows.forEach((q, k) => {
          const row = q.r, y = q.y;
          g.strokeStyle = row[2]; g.setLineDash(row[0] === "POC" ? [] : [4, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(plotW - pw - 4, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]);
          // A chip behind the level label so it stays readable where it crosses a line or another label.
          const lab = `${row[0]} ${fmtPrice(row[1])}`, ly = labelY[k];
          const lw = g.measureText(lab).width;
          g.fillStyle = col.bg + "cc"; g.fillRect(plotW - pw - 10 - lw, ly - 13, lw + 6, 13);
          g.fillStyle = row[2]; g.fillText(lab, plotW - pw - 6, ly - 3);
        });
        g.textAlign = "left"; g.fillStyle = col.text;
        g.fillText(tp ? `profile: measured from ${tp.prints.toLocaleString()} prints` : "profile: candle model (tape has not covered this window)", 4, mainTop + 11);
      }
    }
    // cumulative delta from the same tape
    if (ind.delta && !model.cmp) {
      const cd = cumulativeDelta(real);
      const m = new Map(cd.map((x) => [x.time, x.value]));
      const pts: { i: number; v: number }[] = [];
      for (let i = Math.max(0, lo); i <= hi; i++) { const v = m.get(S[i].time); if (v !== undefined) pts.push({ i, v }); }
      if (pts.length > 1) {
        const vals = pts.map((q) => q.v), vmin = Math.min(...vals), vmax = Math.max(...vals), span = vmax - vmin || 1;
        // The delta band sits above the volume strip instead of on top of it, so turning delta on never hides volume bars.
        const volH = ind.volume && !model.cmp ? MAIN_H * 0.16 : 0;
        const band = MAIN_H * 0.2, bandBot = mainBot - volH, bandTop = bandBot - band;
        const yOf = (v: number) => bandBot - 4 - ((v - vmin) / span) * (band - 10);
        g.fillStyle = col.bg + "77"; g.fillRect(0, bandTop, plotW, band);
        if (vmin <= 0 && vmax >= 0) { const y0 = yOf(0); g.strokeStyle = col.mute; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(0, y0); g.lineTo(plotW, y0); g.stroke(); g.setLineDash([]); }
        g.strokeStyle = "#19e3c8"; g.lineWidth = 1.5; g.beginPath(); pts.forEach((q, j) => { const x = xOf(q.i), y = yOf(q.v); if (j) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.lineWidth = 1;
        const lastV = pts[pts.length - 1].v;
        g.font = "10px monospace"; g.textAlign = "left"; g.fillStyle = "#19e3c8";
        g.fillText(`cum delta ${lastV >= 0 ? "+" : ""}${lastV.toFixed(2)} from ${cd.length} bars of real tape`, 4, bandTop + 11);
      }
    }
    // big prints as bubbles
    if (ind.bigprints && !model.cmp) {
      const fromMs = S[Math.max(0, lo)].time * 1000, toMs = (S[Math.min(n - 1, hi)].time + step) * 1000;
      const times = S.map((k) => k.time);
      for (const b of bigPrints(p.trades, fromMs, toMs)) {
        const x = xOf(timeToIndex(times, Math.floor(b.time / 1000), step)), y = sc.y(b.price);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > plotW || y < mainTop || y > mainBot) continue;
        const r = Math.min(10, 2.5 + Math.sqrt(b.qty) * 0.3);
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = (b.isSell ? col.down : col.up) + "33"; g.fill();
        g.strokeStyle = (b.isSell ? col.down : col.up) + "bb"; g.lineWidth = 1; g.stroke();
      }
    }

    if (model.cmp) {
      const am = new Map(model.cmp.a.map((q) => [q.time, q.value])), bm = new Map(model.cmp.b.map((q) => [q.time, q.value]));
      poly(S.map((k) => am.get(k.time) ?? NaN), col.a, 2); poly(S.map((k) => bm.get(k.time) ?? NaN), col.b, 2);
      const y0 = sc.y(0); g.strokeStyle = col.mute; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, y0); g.lineTo(plotW, y0); g.stroke(); g.setLineDash([]);
      const EXTRA_C = ["#b46bff", "#5aa9ff"];
      model.extra.forEach((e, j) => { const m = new Map(e.pts.map((q) => [q.time, q.value])); poly(S.map((k) => m.get(k.time) ?? NaN), EXTRA_C[j % 2], 2); });
      g.font = "10px monospace"; g.textAlign = "left";
      const visT = new Set(S.slice(lo, hi + 1).map((k) => k.time));
      g.textAlign = "right";
      model.extra.forEach((e, j) => { const lastPt = e.pts.filter((q) => visT.has(q.time)).slice(-1)[0]; if (!lastPt) return; const y = sc.y(lastPt.value); if (y < mainTop || y > mainBot) return; g.fillStyle = EXTRA_C[j % 2]; g.fillText(`${e.symbol} ${lastPt.value >= 0 ? "+" : ""}${lastPt.value.toFixed(2)}%`, plotW - 4, Math.min(mainBot - 2, y - 3 + j * 12)); });
      g.textAlign = "left";
    } else {
      if (chartType === "line" || chartType === "area") {
        const cl = S.map((k) => k.close);
        if (chartType === "area") { const gr = g.createLinearGradient(0, mainTop, 0, mainBot); gr.addColorStop(0, col.a + "66"); gr.addColorStop(1, col.a + "05"); g.fillStyle = gr; g.beginPath(); g.moveTo(xOf(Math.max(0, lo)), mainBot); for (let i = Math.max(0, lo); i <= hi; i++) g.lineTo(xOf(i), sc.y(cl[i])); g.lineTo(xOf(hi), mainBot); g.closePath(); g.fill(); }
        poly(cl, col.a, 2);
      } else {
        const kagiTh = chartType === "kagi" ? kagiThick(S) : [];
        let fpMax = 0;
        if (chartType === "footprint") {
          const tot: number[] = [];
          for (let i = Math.max(0, lo); i <= hi; i++) { const f = real?.cells.get(S[i].time) ?? footprintBins(S[i], 8); for (let j = 0; j < 8; j++) tot.push(f.buy[j] + f.sell[j]); }
          tot.sort((a, b) => a - b); fpMax = tot[Math.floor(tot.length * 0.9)] || 0; // 90th percentile, so a few huge bars do not flatten every other cell
        }
        for (let i = Math.max(0, lo); i <= hi; i++) {
          const k = S[i], x = Math.round(xOf(i)), up = k.close >= k.open, c = up ? col.up : col.down;
          g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 1;
          if (chartType === "footprint") {
            const rc = real?.cells.get(k.time);
            const fp = rc ?? footprintBins(k, 8), bh2 = (k.high - k.low) / 8, half = Math.max(2, bw / 2);
            g.fillStyle = col.up + "cc"; g.strokeStyle = col.up;
            if (bw < 9) { g.fillRect(x - 1, sc.y(k.high), 2, Math.max(1, sc.y(k.low) - sc.y(k.high))); continue; }
            for (let j = 0; j < 8; j++) {
              const yT = sc.y(k.low + bh2 * (j + 1)), hgt = Math.max(1, sc.y(k.low + bh2 * j) - yT - 1), sc2 = fpMax ? half / fpMax : 0;
              g.fillStyle = col.up + "bb"; g.fillRect(x - 0.5, yT, Math.min(half, Math.max(0.5, fp.buy[j] * sc2)), hgt);
              g.fillStyle = col.down + "bb"; const ws2 = Math.min(half, Math.max(0.5, fp.sell[j] * sc2)); g.fillRect(x + 0.5 - ws2, yT, ws2, hgt);
            }
            if (rc) { g.strokeStyle = col.text + "33"; g.strokeRect(x - half - 0.5, sc.y(k.high), half * 2 + 1, Math.max(1, sc.y(k.low) - sc.y(k.high))); }
            const yc = sc.y(k.close); g.strokeStyle = up ? col.up : col.down; g.lineWidth = 1; g.beginPath(); g.moveTo(x - 2, yc); g.lineTo(x + 2, yc); g.stroke();
            continue;
          }
          if (chartType === "bars") { g.beginPath(); g.moveTo(x + 0.5, sc.y(k.high)); g.lineTo(x + 0.5, sc.y(k.low)); g.moveTo(x - bw / 2, sc.y(k.open)); g.lineTo(x + 0.5, sc.y(k.open)); g.moveTo(x + 0.5, sc.y(k.close)); g.lineTo(x + bw / 2, sc.y(k.close)); g.stroke(); continue; }
          if (chartType === "kagi") {
            const th = kagiTh[i], yo2 = sc.y(k.open), yc2 = sc.y(k.close), xp = i > 0 ? Math.round(xOf(i - 1)) : x;
            g.strokeStyle = th ? col.up : col.down; g.lineWidth = th ? 3 : 1.2;
            g.beginPath(); g.moveTo(xp, yo2); g.lineTo(x, yo2); g.lineTo(x, yc2); g.stroke(); g.lineWidth = 1;
            continue;
          }
          if (chartType === "pnf") {
            const bx = Math.max(atr(candles, 14) * prm.pnfK, 1e-12), nb = Math.max(1, Math.round(Math.abs(k.close - k.open) / bx)), lo0 = Math.min(k.open, k.close), cw = Math.max(3, Math.floor(v.spacing * 0.9)), r = Math.max(1.5, cw / 2 - 1);
            g.lineWidth = 1.4;
            for (let j = 0; j < nb; j++) {
              const yT = sc.y(lo0 + (j + 1) * bx), yB = sc.y(lo0 + j * bx), cy = (yT + yB) / 2, hh = Math.max(2, Math.abs(yB - yT) / 2 - 1), rr = Math.min(r, hh);
              g.beginPath();
              if (up) { g.moveTo(x - rr, cy - hh); g.lineTo(x + rr, cy + hh); g.moveTo(x + rr, cy - hh); g.lineTo(x - rr, cy + hh); } else { g.ellipse(x, cy, rr, hh, 0, 0, Math.PI * 2); }
              g.stroke();
            }
            continue;
          }
          const yo = sc.y(k.open), yc = sc.y(k.close), top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yo - yc));
          if (chartType !== "renko" && chartType !== "linebreak") { g.beginPath(); g.moveTo(x + 0.5, sc.y(k.high)); g.lineTo(x + 0.5, sc.y(k.low)); g.stroke(); }
          const w = chartType === "renko" || chartType === "linebreak" ? Math.max(1, Math.floor(v.spacing * 0.92)) : bw;
          if (chartType === "hollow" && up) { g.fillStyle = col.bg; g.fillRect(x - w / 2, top, w, bh); g.strokeRect(x - w / 2 + 0.5, top + 0.5, Math.max(1, w - 1), Math.max(1, bh - 1)); }
          else g.fillRect(x - w / 2, top, w, bh);
        }
      }
      if (model.bbU && model.bbL) { poly(model.bbU, col.mute); poly(model.bbL, col.mute); }
      if (model.e20) poly(model.e20, col.a, 1.5); if (model.e50) poly(model.e50, col.b, 1.5); if (model.s200) poly(model.s200, col.c, 1.5); if (model.vw) poly(model.vw, "#b46bff", 1);
      if (model.dc) { poly(model.dc.upper, "#5aa9ff", 1); poly(model.dc.lower, "#5aa9ff", 1); poly(model.dc.mid, "#5aa9ff80", 1); }
      if (model.kc) { poly(model.kc.upper, "#e0a8ff", 1); poly(model.kc.lower, "#e0a8ff", 1); }
      if (model.ichi) {
        const ic = model.ichi;
        for (let i = Math.max(1, lo); i <= hi; i++) { const a0 = ic.spanA[i - 1], b0 = ic.spanB[i - 1], a1 = ic.spanA[i], b1 = ic.spanB[i]; if (![a0, b0, a1, b1].every(Number.isFinite)) continue; g.fillStyle = (a1 >= b1 ? col.up : col.down) + "22"; g.beginPath(); g.moveTo(xOf(i - 1), sc.y(a0)); g.lineTo(xOf(i), sc.y(a1)); g.lineTo(xOf(i), sc.y(b1)); g.lineTo(xOf(i - 1), sc.y(b0)); g.closePath(); g.fill(); }
        poly(ic.tenkan, "#ff6b6b", 1); poly(ic.kijun, "#4aa3ff", 1); poly(ic.spanA, col.up + "99", 1); poly(ic.spanB, col.down + "99", 1);
      }
      if (model.mt) poly(model.mt, "#ff6ec7", 2);
      if (model.hm) poly(model.hm, "#ffd24d", 1.5);
      if (model.ps) { g.fillStyle = col.mute; for (let i = Math.max(1, lo); i <= hi; i++) { const v = model.ps.sar[i]; if (!Number.isFinite(v)) continue; g.fillStyle = model.ps.dir[i] === 1 ? col.up : col.down; g.beginPath(); g.arc(xOf(i), sc.y(v), 2, 0, 6.3); g.fill(); } }
      if (model.st) { for (let i = Math.max(1, lo); i <= hi; i++) { const a = model.st.line[i - 1], b = model.st.line[i]; if (!Number.isFinite(a) || !Number.isFinite(b) || model.st.dir[i] !== model.st.dir[i - 1]) continue; g.strokeStyle = model.st.dir[i] === 1 ? col.up : col.down; g.lineWidth = 2; g.beginPath(); g.moveTo(xOf(i - 1), sc.y(a)); g.lineTo(xOf(i), sc.y(b)); g.stroke(); } }
      if (ind.sessions && !model.cmp) { for (const lv of sessionLevels(candles)) { const y = sc.y(lv.price); if (y < mainTop - 2 || y > mainBot + 2) continue; g.strokeStyle = lv.label === "DO" ? col.a : lv.label.startsWith("PW") ? "#b46bff" : lv.label === "PDC" ? col.mute : lv.label === "PDH" ? col.up : col.down; g.setLineDash([8, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]); g.fillStyle = g.strokeStyle; g.font = "10px monospace"; g.textAlign = "left"; g.fillText(`${lv.label} ${fmtPrice(lv.price)}`, 4, y - 3); } }
      if (ind.patterns && !model.cmp && (chartType === "candles" || chartType === "bars" || chartType === "hollow")) { g.font = "10px monospace"; g.textAlign = "center"; for (const q of candlePatterns(S, Math.max(0, lo), hi)) { const k = S[q.i], x = xOf(q.i); g.fillStyle = q.bias === "bull" ? col.up : q.bias === "bear" ? col.down : col.mute; if (q.bias === "bull") g.fillText("\u25B2 " + q.label, x, sc.y(k.low) + 14); else g.fillText(q.label + (q.bias === "bear" ? " \u25BC" : ""), x, sc.y(k.high) - 6); } }
      if (vpData && (chartType === "candles" || chartType === "bars" || chartType === "hollow")) {
        const mk = chartType, code: Record<string, string> = { "va-reject": "VR", "va-retest": "RT", "lvn-reject": "LV" }; void mk;
        const lastDay = Math.max(...vpData.levels.keys());
        for (const [day, L] of vpData.levels) {
          const r = vpData.ranges.get(day); if (!r) continue; const x0 = xOf(r[0] - 0.5), x1 = xOf(r[1] + 0.5); if (x1 < 0 || x0 > plotW) continue;
          const xa = Math.max(0, x0), xb = Math.min(plotW, x1);
          for (const z of L.lvn) { const yT = sc.y(z.hi), yB = sc.y(z.lo); g.fillStyle = col.down + "18"; g.fillRect(xa, yT, xb - xa, yB - yT); }
          g.lineWidth = 1.5; g.strokeStyle = col.a; g.setLineDash([]); g.beginPath(); g.moveTo(xa, sc.y(L.poc)); g.lineTo(xb, sc.y(L.poc)); g.stroke();
          g.lineWidth = 1; g.strokeStyle = "#5aa9ff"; g.setLineDash([5, 3]); for (const v of [L.vah, L.val]) { g.beginPath(); g.moveTo(xa, sc.y(v)); g.lineTo(xb, sc.y(v)); g.stroke(); } g.setLineDash([]);
          for (const v of L.hvn) { g.strokeStyle = col.a + "66"; g.setLineDash([1, 4]); g.beginPath(); g.moveTo(xa, sc.y(v)); g.lineTo(xb, sc.y(v)); g.stroke(); g.setLineDash([]); }
          if (day === lastDay) { g.font = "10px monospace"; g.textAlign = "left"; g.fillStyle = col.a; g.fillText(`POC ${fmtPrice(L.poc)}`, xa + 3, sc.y(L.poc) - 3); g.fillStyle = "#5aa9ff"; g.fillText(`VAH ${fmtPrice(L.vah)}`, xa + 3, sc.y(L.vah) - 3); g.fillText(`VAL ${fmtPrice(L.val)}`, xa + 3, sc.y(L.val) + 11); }
        }
        const vis = vpData.trades.filter((t) => t.i >= lo && t.i <= hi), recent = new Set(vpData.trades.slice(-3));
        g.font = "10px monospace"; g.textAlign = "center";
        for (const t of vis) {
          const x = xOf(t.i), long = t.side === "long", c0 = long ? col.up : col.down;
          g.fillStyle = c0; g.fillText((long ? "\u25B2 " : "\u25BC ") + code[t.kind], x, long ? sc.y(S[t.i].low) + 24 : sc.y(S[t.i].high) - 16);
          if (!recent.has(t)) continue;
          const xe = Math.min(plotW, xOf(Math.min(t.exitI + 1, candles.length + 3))), yE = sc.y(t.entry), yS = sc.y(t.stop), y1 = sc.y(t.t1), y2 = sc.y(t.t2);
          g.fillStyle = col.down + "22"; g.fillRect(x, Math.min(yE, yS), xe - x, Math.abs(yS - yE)); g.fillStyle = col.up + "22"; g.fillRect(x, Math.min(yE, y1), xe - x, Math.abs(y1 - yE));
          g.setLineDash([4, 3]); g.lineWidth = 1; g.strokeStyle = col.down; g.beginPath(); g.moveTo(x, yS); g.lineTo(xe, yS); g.stroke(); g.strokeStyle = col.up; for (const y of [y1, y2]) { g.beginPath(); g.moveTo(x, y); g.lineTo(xe, y); g.stroke(); } g.setLineDash([]); g.strokeStyle = col.a; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, yE); g.lineTo(xe, yE); g.stroke();
          g.textAlign = "left"; g.fillStyle = col.a; g.fillText(`E ${fmtPrice(t.entry)}`, xe + 2, yE + 3); g.fillStyle = col.down; g.fillText(`SL ${fmtPrice(t.stop)}`, xe + 2, yS + 3); g.fillStyle = col.up; g.fillText(`T1 ${fmtPrice(t.t1)} (${t.rr1.toFixed(1)}R)`, xe + 2, y1 + 3); g.fillText(`T2 ${fmtPrice(t.t2)}`, xe + 2, y2 + 3); g.textAlign = "center";
        }
        g.textAlign = "left";
      }
      if (ind.pivots) { const pv = pivotsFn(S, lo, hi); if (pv) for (const [k, val] of Object.entries(pv)) { const y = sc.y(val); g.strokeStyle = k === "p" ? col.a : k.startsWith("r") ? col.up + "99" : col.down + "99"; g.setLineDash([2, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]); g.fillStyle = col.text; g.textAlign = "left"; g.fillText(k.toUpperCase(), 4, y - 6); } }
    }

    // events pinned to the bars: funding times and headlines this pair actually has
    if (ind.events && !model.cmp) {
      const fromSec = S[Math.max(0, lo)].time, toSec = S[Math.min(n - 1, hi)].time + step;
      const evs = chartEvents(feed, symbol, fromSec, toSec);
      const times = S.map((k) => k.time), used = new Set<number>();
      g.font = "9px monospace"; g.textAlign = "center";
      for (const e of evs) {
        const i = Math.round(timeToIndex(times, e.time, step));
        if (!Number.isFinite(i) || i < lo || i > hi) continue;
        const x = Math.round(xOf(i)), colr = e.kind === "funding" ? col.a : e.kind === "announcement" ? "#19e3c8" : col.text;
        if (used.has(x)) continue; // one marker per column keeps the axis readable
        used.add(x);
        g.fillStyle = colr; g.beginPath(); g.moveTo(x, mainTop); g.lineTo(x - 3, mainTop + 5); g.lineTo(x + 3, mainTop + 5); g.closePath(); g.fill();
        g.fillText(EVENT_CODE[e.kind], x, mainTop + 15);
      }
      g.textAlign = "left";
    }
    // drawings
    if (!model.cmp) {
      const toXY = (q: Pt) => ({ x: xOf(timeToIndex(times, q.t, step)), y: sc.y(q.p) });
      const far = plotW + 40;
      const line = (x1: number, y1: number, x2: number, y2: number) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
      const ray = (P: { x: number; y: number }, Q: { x: number; y: number }) => { const e = extendTo(P.x, P.y, Q.x, Q.y, Q.x >= P.x ? far : -40); if (e) line(P.x, P.y, e[0], e[1]); else line(P.x, P.y, Q.x, Q.y); };
      const renderD = (d: Drawing, sel: boolean) => {
        const A = toXY(d.a), B = toXY(d.b), C = d.c ? toXY(d.c) : B;
        g.strokeStyle = d.color; g.fillStyle = d.color; g.lineWidth = (d.w ?? 1.5) + (sel ? 1 : 0); g.setLineDash(d.dash ? [6, 4] : []); g.textAlign = "left";
        if (d.kind === "hline") { line(0, A.y, plotW, A.y); tag(g, plotW, A.y, fmtPrice(d.a.p), d.color, col.bg); }
        else if (d.kind === "trend") { line(A.x, A.y, B.x, B.y); }
        else if (d.kind === "alert") {
          const t0 = timeToIndex(times, d.a.t, step); let hitAt = -1; for (let i = Math.max(0, Math.ceil(t0) + 1); i < S.length; i++) if (S[i].low <= d.a.p && S[i].high >= d.a.p) { hitAt = i; break; }
          g.setLineDash([6, 4]); line(0, A.y, plotW, A.y); g.setLineDash([]); tag(g, plotW, A.y, (hitAt >= 0 ? "TOUCHED " : "ALERT ") + fmtPrice(d.a.p), hitAt >= 0 ? col.up : d.color, col.bg);
        }
        else if (d.kind === "avwap") {
          const i0 = Math.max(0, Math.round(timeToIndex(times, d.a.t, step))); const av = anchoredVwap(S, i0);
          g.strokeStyle = "#c77dff"; g.fillStyle = "#c77dff"; g.lineWidth = sel ? 3.5 : 2.5; g.beginPath(); let on = false; for (let i = Math.max(i0, lo); i <= hi; i++) { if (!Number.isFinite(av[i])) continue; const x = xOf(i), y = sc.y(av[i]); if (!on) { g.moveTo(x, y); on = true; } else g.lineTo(x, y); } g.stroke();
          g.fillText("AVWAP", A.x + 5, A.y - 7); g.beginPath(); g.arc(A.x, A.y, 3, 0, 6.3); g.fill();
        }
        else if (d.kind === "vline") { line(A.x, 0, A.x, MAIN_H); tag(g, A.x, MAIN_H - 10, fmtFull(d.a.t), d.color, col.bg, true); }
        else if (d.kind === "vpr") {
          const i0 = Math.max(0, Math.round(Math.min(timeToIndex(times, d.a.t, step), timeToIndex(times, d.b.t, step)))), i1 = Math.min(S.length - 1, Math.round(Math.max(timeToIndex(times, d.a.t, step), timeToIndex(times, d.b.t, step))));
          const vp = i1 > i0 ? volumeProfile(S, i0, i1, 32) : null, xa = Math.min(A.x, B.x), xb = Math.max(A.x, B.x);
          g.globalAlpha = 0.07; g.fillRect(xa, 0, xb - xa, MAIN_H); g.globalAlpha = 1; line(xa, 0, xa, MAIN_H); line(xb, 0, xb, MAIN_H);
          if (vp) {
            const mx = Math.max(...vp.total) || 1, bh = (vp.hi - vp.lo) / vp.total.length, st = profileStats(vp);
            vp.total.forEach((t, j) => { const y1 = sc.y(vp.lo + bh * (j + 1)), y0 = sc.y(vp.lo + bh * j), w = (t / mx) * (xb - xa) * 0.6; g.globalAlpha = 0.35; g.fillRect(xa, y1 + 0.5, w, Math.max(1, y0 - y1 - 1)); g.globalAlpha = 1; });
            g.setLineDash([4, 3]); line(xa, sc.y(st.poc), xb, sc.y(st.poc)); g.setLineDash([2, 4]); line(xa, sc.y(st.vah), xb, sc.y(st.vah)); line(xa, sc.y(st.val), xb, sc.y(st.val)); g.setLineDash([]);
            g.font = "10px monospace"; g.fillText(`POC ${fmtPrice(st.poc)}`, xa + 4, sc.y(st.poc) - 3); g.fillText(`VAH ${fmtPrice(st.vah)}`, xa + 4, sc.y(st.vah) - 3); g.fillText(`VAL ${fmtPrice(st.val)}`, xa + 4, sc.y(st.val) + 11);
          }
        }
        else if (d.kind === "ellipse") { g.globalAlpha = 0.1; g.beginPath(); g.ellipse((A.x + B.x) / 2, (A.y + B.y) / 2, Math.abs(B.x - A.x) / 2 || 1, Math.abs(B.y - A.y) / 2 || 1, 0, 0, 6.2832); g.fill(); g.globalAlpha = 1; g.stroke(); }
        else if (d.kind === "long" || d.kind === "short") {
          const stopP = (d.c ?? d.b).p, tgtP = d.b.p, x0 = Math.min(A.x, B.x), w = Math.max(40, Math.abs(B.x - A.x)), yE = A.y, yT = sc.y(tgtP), yS = sc.y(stopP);
          const st = positionStats(d.kind, d.a.p, tgtP, stopP);
          g.fillStyle = col.up + "26"; g.fillRect(x0, Math.min(yE, yT), w, Math.abs(yT - yE)); g.fillStyle = col.down + "26"; g.fillRect(x0, Math.min(yE, yS), w, Math.abs(yS - yE));
          g.strokeStyle = col.up; g.strokeRect(x0, Math.min(yE, yT), w, Math.abs(yT - yE)); g.strokeStyle = col.down; g.strokeRect(x0, Math.min(yE, yS), w, Math.abs(yS - yE));
          g.strokeStyle = d.color; line(x0, yE, x0 + w, yE);
          const lab = st ? `${d.kind === "long" ? "LONG" : "SHORT"}  R:R ${st.rr.toFixed(2)}  +${st.rewardPct.toFixed(2)}% / -${st.riskPct.toFixed(2)}%` : `${d.kind === "long" ? "LONG" : "SHORT"}  (set target and stop on the correct sides of entry)`;
          tag(g, x0 + w, Math.min(yE, yT, yS) - 10, lab, st ? col.up : col.down, col.bg, true);
        }
        else if (d.kind === "ray") { ray(A, B); }
        else if (d.kind === "arrow") { line(A.x, A.y, B.x, B.y); const ang = Math.atan2(B.y - A.y, B.x - A.x); g.beginPath(); g.moveTo(B.x, B.y); g.lineTo(B.x - 11 * Math.cos(ang - 0.4), B.y - 11 * Math.sin(ang - 0.4)); g.lineTo(B.x - 11 * Math.cos(ang + 0.4), B.y - 11 * Math.sin(ang + 0.4)); g.closePath(); g.fill(); }
        else if (d.kind === "text") { g.font = "bold 12px ui-monospace, Menlo, Consolas, monospace"; g.fillText(d.text || "Note", A.x + 6, A.y - 6); g.font = "11px ui-monospace, Menlo, Consolas, monospace"; g.beginPath(); g.arc(A.x, A.y, 3, 0, 6.3); g.fill(); }
        else if (d.kind === "rect") { g.globalAlpha = 0.12; g.fillRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y)); g.globalAlpha = 1; g.strokeRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y)); }
        else if (d.kind === "range") {
          const r = measure(d.a, d.b, step), up = r.dp >= 0; g.fillStyle = (up ? col.up : col.down) + "22"; g.fillRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y));
          g.strokeStyle = up ? col.up : col.down; g.strokeRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y));
          tag(g, Math.max(A.x, B.x), Math.min(A.y, B.y) - 10, `${r.dp >= 0 ? "+" : ""}${fmtPrice(r.dp)} (${r.pct >= 0 ? "+" : ""}${r.pct.toFixed(2)}%)`, up ? col.up : col.down, col.bg, true);
        }
        else if (d.kind === "channel") {
          const off = C.y - (Math.abs(B.x - A.x) < 1e-6 ? A.y : A.y + ((C.x - A.x) / (B.x - A.x)) * (B.y - A.y));
          g.globalAlpha = 0.1; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.lineTo(B.x, B.y + off); g.lineTo(A.x, A.y + off); g.closePath(); g.fill(); g.globalAlpha = 1;
          line(A.x, A.y, B.x, B.y); line(A.x, A.y + off, B.x, B.y + off);
          g.setLineDash([4, 4]); line(A.x, A.y + off / 2, B.x, B.y + off / 2); g.setLineDash([]);
        }
        else if (d.kind === "pitchfork") {
          const M = { x: (B.x + C.x) / 2, y: (B.y + C.y) / 2 }, dx = M.x - A.x, dy = M.y - A.y;
          const proj = (P: { x: number; y: number }) => { const t = dx > 0 ? (far - P.x) / dx : 1; return { x: P.x + dx * t, y: P.y + dy * t }; };
          for (const P of [A, B, C]) { const E = proj(P); line(P.x, P.y, E.x, E.y); }
          g.setLineDash([3, 4]); line(B.x, B.y, C.x, C.y); g.setLineDash([]);
        }
        else if (d.kind === "fib" || d.kind === "fibext") {
          const lv = d.kind === "fib" ? fibPrices(d.a.p, d.b.p) : fibExtPrices(d.a.p, d.b.p, (d.c ?? d.b).p);
          const x0 = d.kind === "fib" ? Math.min(A.x, B.x) : C.x;
          for (const f of lv) { const y = sc.y(f.price); g.globalAlpha = 0.9; line(x0, y, plotW, y); g.globalAlpha = 1; g.fillText(`${(f.level * 100).toFixed(1)}%  ${fmtPrice(f.price)}`, x0 + 4, y - 7); }
          if (d.kind === "fibext") { g.setLineDash([3, 4]); line(A.x, A.y, B.x, B.y); line(B.x, B.y, C.x, C.y); g.setLineDash([]); }
        }
        if (sel) { dot(g, A.x, A.y, B.x, B.y); if (d.c) dot(g, C.x, C.y, C.x, C.y); }
      };
      for (const d of drawings) renderD(d, d.id === selected);
      // Marks derived from the paper book and the live alert rules: a fill sits where it happened, an open
      // position draws its entry, and a live price rule draws its level until it fires.
      if (marks) {
        // A narrow pane has no room for a label at the right edge: the price axis and the last-price tag are already
        // there, so a level label goes to the left of the plot instead of on top of them.
        const tight = plotW < 520;
        g.font = "9px monospace"; g.textAlign = "left";
        for (const fm of marks.fills) {
          const y = sc.y(fm.price);
          const rawX = xOf(timeToIndex(times, Math.round(fm.time / 1000), step));
          if (!Number.isFinite(y) || !Number.isFinite(rawX)) continue;
          const pin = pinMarkX(rawX, plotW), x = pin.x;
          g.fillStyle = fm.side === "buy" ? col.up : col.down;
          g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x - 4, y + 2); g.lineTo(x + 4, y + 2); g.closePath(); g.fill();
          const txt = `${pin.lead}${fm.side === "buy" ? "BUY" : "SELL"} ${fm.qty} @ ${fmtPrice(fm.price)}`;
          g.fillText(txt, Math.max(2, Math.min(x + 6, plotW - g.measureText(txt).width - 4)), y - 8);
        }
        for (const lv of marks.levels) {
          const y = sc.y(lv.price);
          if (!(y > 0 && y < MAIN_H)) continue;
          const c = lv.tone === "alert" ? col.a : lv.tone === "liq" ? col.down : col.up;
          g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 1;
          g.setLineDash([5, 4]); line(0, y, plotW, y); g.setLineDash([]);
          tag(g, tight ? g.measureText(lv.label).width + 10 : plotW, y, lv.label, c, col.bg);
        }
        g.textAlign = "left";
      }
      const pend = pending.current, m = mouse.current;
      if (tool && tool !== "measure" && pend && m) {
        const mp: Pt = { t: indexToTime(times, idxAt(m.x), step), p: sc.p(m.y) }, need = POINTS[tool as DrawKind];
        g.globalAlpha = 0.75; renderD({ id: "preview", kind: tool as DrawKind, a: pend, b: mid.current ?? mp, c: need === 3 ? (mid.current ? mp : undefined) : undefined, text: label, color: DRAW_COLORS[0] }, false); g.globalAlpha = 1;
      }
      const ms = measureRef.current ?? (tool === "measure" && pend && m ? { a: pend, b: { t: indexToTime(times, idxAt(m.x), step), p: sc.p(m.y) } } : null);
      if (ms) {
        const A = toXY(ms.a), B = toXY(ms.b), r = measure(ms.a, ms.b, step), up = r.dp >= 0;
        g.fillStyle = (up ? col.up : col.down) + "22"; g.fillRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y));
        g.strokeStyle = up ? col.up : col.down; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke(); g.setLineDash([]);
        const txt = `${r.dp >= 0 ? "+" : ""}${fmtPrice(r.dp)} (${r.pct >= 0 ? "+" : ""}${r.pct.toFixed(2)}%)  ${r.bars} bars`;
        tag(g, Math.min(plotW - 4, Math.max(A.x, B.x)), (A.y + B.y) / 2, txt, up ? col.up : col.down, col.bg, true);
      }
    }

    // last price line
    const last = S[n - 1];
    if (!model.cmp && last) { const y = sc.y(last.close); if (y > 0 && y < mainBot) { g.strokeStyle = last.close >= last.open ? col.up : col.down; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]); } }
    g.restore();
    if (!model.cmp && last) { const y = sc.y(last.close); if (y > 0 && y < mainBot) tag(g, plotW, y, fmtPrice(last.close), last.close >= last.open ? col.up : col.down, "#000", false, true); }

    // start-of-history marker and loading note
    g.textAlign = "left";
    if (reachedStart) { const x = xOf(0) - v.spacing / 2; if (x > 0 && x < plotW) { g.strokeStyle = col.a; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, MAIN_H); g.stroke(); g.setLineDash([]); g.fillStyle = col.a; g.fillText("First candle " + fmtFull(S[0].time), Math.min(x + 6, plotW - 230), 14); } }
    else if (loadingOlder) { g.fillStyle = col.a; g.fillText("Loading older candles...", 10, MAIN_H - 14); }

    // sub panes (generic): each has a label, lines, optional histogram and guide levels
    let top = MAIN_H;
    type Pane = { label: string; lines: { a: ArrayLike<number>; color: string; w?: number }[]; hist?: { a: ArrayLike<number>; signed: boolean }; levels?: number[]; fixed?: [number, number] };
    const panes: Pane[] = [];
    if (model.rsi) panes.push({ label: `RSI ${prm.rsi}`, lines: [{ a: model.rsi, color: col.a, w: 1.5 }], levels: [30, 70], fixed: [0, 100] });
    if (model.macd) panes.push({ label: `MACD ${prm.macdF}/${prm.macdS}/${prm.macdG}`, lines: [{ a: model.macd.line, color: col.a, w: 1.3 }, { a: model.macd.signal, color: col.b }], hist: { a: model.macd.hist, signed: true }, levels: [0] });
    if (model.atr) panes.push({ label: `ATR ${prm.atrN}`, lines: [{ a: model.atr, color: col.a, w: 1.5 }] });
    if (model.stoch) panes.push({ label: `Stochastic ${prm.stochN},3,3`, lines: [{ a: model.stoch.k, color: col.a, w: 1.3 }, { a: model.stoch.d, color: col.b }], levels: [20, 80], fixed: [0, 100] });
    if (model.obv) panes.push({ label: "OBV", lines: [{ a: model.obv, color: col.a, w: 1.5 }] });
    if (model.adx) panes.push({ label: `ADX ${prm.adxN} (+DI green, -DI red)`, lines: [{ a: model.adx.adx, color: col.a, w: 1.5 }, { a: model.adx.pdi, color: col.up }, { a: model.adx.mdi, color: col.down }], levels: [25], fixed: [0, 60] });
    if (model.cci) panes.push({ label: `CCI ${prm.cciN}`, lines: [{ a: model.cci, color: col.a, w: 1.3 }], levels: [-100, 0, 100] });
    if (model.willr) panes.push({ label: `Williams %R ${prm.wrN}`, lines: [{ a: model.willr, color: col.a, w: 1.3 }], levels: [-80, -20], fixed: [-100, 0] });
    if (model.mfi) panes.push({ label: `MFI ${prm.mfiN}`, lines: [{ a: model.mfi, color: col.a, w: 1.3 }], levels: [20, 80], fixed: [0, 100] });
    if (model.roc) panes.push({ label: `ROC ${prm.rocN} (%)`, lines: [{ a: model.roc, color: col.a, w: 1.3 }], levels: [0] });
    if (model.srsi) panes.push({ label: "Stoch RSI 14,3,3", lines: [{ a: model.srsi.k, color: col.a, w: 1.3 }, { a: model.srsi.d, color: col.b }], levels: [20, 80], fixed: [0, 100] });
    if (model.cmf) panes.push({ label: `CMF ${prm.cmfN}`, lines: [{ a: model.cmf, color: col.a, w: 1.3 }], levels: [0] });
    for (const pn of panes) {
      let mn = Infinity, mx = -Infinity;
      const all = [...pn.lines.map((l) => l.a), ...(pn.hist ? [pn.hist.a] : [])];
      for (const arr of all) for (let i = Math.max(0, lo); i <= Math.min(n - 1, hi); i++) { const v = arr[i]; if (Number.isFinite(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); } }
      if (pn.fixed) [mn, mx] = pn.fixed; else if (pn.hist) { const m = Math.max(Math.abs(mn), Math.abs(mx)) * 1.1 || 1; mn = -m; mx = m; } else if (!Number.isFinite(mn)) { mn = 0; mx = 1; } else { const d = (mx - mn || Math.abs(mx) * 0.02 || 1) * 0.08; mn -= d; mx += d; }
      const s2 = makeScale(mn, mx, top + 6, SUB_H - 12, false);
      g.strokeStyle = col.border; g.beginPath(); g.moveTo(0, top + 0.5); g.lineTo(W, top + 0.5); g.stroke();
      g.fillStyle = col.mute; g.textAlign = "left"; g.fillText(pn.label, 6, top + 12);
      const ticks2 = pn.levels ?? niceTicks(mn, mx, 3);
      for (const t of ticks2) { const y = Math.round(s2.y(t)) + 0.5; g.fillStyle = col.text; g.textAlign = "left"; g.fillText(Math.abs(t) >= 1000 ? fmtVol(t) : Math.abs(t) < 10 ? t.toFixed(2) : t.toFixed(0), plotW + 6, y); g.strokeStyle = col.grid; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); }
      g.save(); g.beginPath(); g.rect(0, top, plotW, SUB_H); g.clip();
      if (pn.hist) for (let i = Math.max(0, lo); i <= hi; i++) { const h = pn.hist.a[i]; if (!Number.isFinite(h)) continue; g.fillStyle = (h >= 0 ? col.up : col.down) + "99"; g.fillRect(Math.round(xOf(i) - bw / 2), Math.min(s2.y(0), s2.y(h)), bw, Math.max(1, Math.abs(s2.y(h) - s2.y(0)))); }
      for (const l of pn.lines) poly(l.a, l.color, l.w ?? 1, s2.y);
      g.restore();
      top += SUB_H;
    }

    // crosshair (the candle under the pointer was settled in the header layout above)
    const m = hov;
    if (m && m.x >= 0 && m.x <= plotW && m.y >= 0 && m.y <= height - TIME_H) {
      const x = Math.round(xOf(li)) + 0.5;
      g.strokeStyle = col.mute; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, height - TIME_H); g.moveTo(0, m.y + 0.5); g.lineTo(plotW, m.y + 0.5); g.stroke(); g.setLineDash([]);
      if (m.y < MAIN_H) tag(g, plotW, m.y, model.cmp ? sc.p(m.y).toFixed(2) + "%" : fmtPrice(sc.p(m.y)), col.a, "#000", false, true);
      g.fillStyle = col.a; const lab = fmtFull(S[li].time), tw = g.measureText(lab).width + 12; g.fillRect(Math.max(0, Math.min(plotW - tw, x - tw / 2)), height - TIME_H + 1, tw, TIME_H - 2); g.fillStyle = "#000"; g.textAlign = "center"; g.fillText(lab, Math.max(tw / 2, Math.min(plotW - tw / 2, x)), height - TIME_H / 2);
    }
    if (!m && ext.current !== null) { const xi = Math.round(xOf(timeToIndex(times, ext.current, step))) + 0.5; if (xi >= 0 && xi <= plotW) { g.strokeStyle = col.mute; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(xi, 0); g.lineTo(xi, height - TIME_H); g.stroke(); g.setLineDash([]); } }
    if (replayT !== null && candles.length) {
      const last = candles[candles.length - 1];
      const closed = vpData ? vpData.trades.filter((t) => t.outcome !== "open") : [];
      const hits = closed.filter((t) => t.outcome === "t1").length;
      const stamp = fmtDateTime(last.time * 1000);
      const label = `REPLAY ${stamp}${vpData ? ` · ${closed.length} VP setups closed · ${hits} hit T1` : ""}`;
      g.font = "10px monospace"; g.textAlign = "center";
      const bwid = g.measureText(label).width + 16;
      g.fillStyle = col.a; g.fillRect(plotW - bwid - 6, headH + 6, bwid, 16);
      g.fillStyle = "#000"; g.fillText(label, plotW - 6 - bwid / 2, headH + 17);
      g.textAlign = "left";
    }
    if (k && headRows) {
      g.font = "11px ui-monospace, Menlo, Consolas, monospace"; g.textAlign = "left";
      let y = HEAD_PAD + HEAD_ROW / 2;
      for (let i = 0; i < headRows; i++) {
        const first = i < head1.rows.length;
        const row = first ? head1.rows[i] : head2.rows[i - head1.rows.length];
        g.fillStyle = col.bg + "cc"; g.fillRect(4, y - HEAD_ROW / 2, Math.min(plotW - 6, textW(row) + 8), HEAD_ROW - 1);
        g.fillStyle = first ? (chg >= 0 ? col.up : col.down) : col.mute;
        g.fillText(row, 8, y);
        y += HEAD_ROW;
      }
    }
  };

  // ---------- interaction ----------
  const pos = (e: { clientX: number; clientY: number }) => { const r = cv.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const mainScaleNow = () => {
    const { lo, hi } = geom();
    const rng = chartType === "line" || chartType === "area" ? lineRange(model.series, lo, hi) : priceRange(model.series, lo, hi);
    return rng ? makeScale(applyPz(rng).min, applyPz(rng).max, 8, MAIN_H - 12, log) : null;
  };
  const anchor = (x: number, y: number): Pt | null => {
    const sc = mainScaleNow(); if (!sc || model.series.length === 0) return null;
    const pt0: Pt = { t: Math.round(indexToTime(times, idxAt(x), step)), p: sc.p(y) };
    if (!magnet) return pt0;
    const k = model.series[Math.round(idxAt(x))]; if (!k) return pt0;
    let best = pt0.p, bd = 16; for (const v of [k.open, k.high, k.low, k.close]) { const d = Math.abs(sc.y(v) - y); if (d < bd) { bd = d; best = v; } }
    return { t: k.time, p: best };
  };
  const pushHist = () => { undoSt.current.push(drawings); if (undoSt.current.length > 50) undoSt.current.shift(); redoSt.current = []; };
  const undo = () => { const prev = undoSt.current.pop(); if (!prev) return; redoSt.current.push(drawings); setDrawings(prev); saveDrawings(symbol, prev); setSelected(null); request(); };
  const redo = () => { const nx = redoSt.current.pop(); if (!nx) return; undoSt.current.push(drawings); setDrawings(nx); saveDrawings(symbol, nx); setSelected(null); request(); };
  const duplicate = () => { const sd = drawings.find((d) => d.id === selected); if (!sd) return; pushHist(); const sc = mainScaleNow(); const off = (q: Pt): Pt => (sc ? { t: q.t + step * 4, p: sc.p(sc.y(q.p) + 14) } : q); const d: Drawing = { ...sd, id: String(Date.now()) + Math.random().toString(36).slice(2, 6), a: off(sd.a), b: POINTS[sd.kind] === 1 ? off(sd.a) : off(sd.b), ...(sd.c ? { c: off(sd.c) } : {}) }; const next = [...drawings, d]; setDrawings(next); saveDrawings(symbol, next); setSelected(d.id); };
  const addDrawing = (kind: DrawKind, a: Pt, b: Pt, c?: Pt) => { const d: Drawing = { id: String(Date.now()) + Math.random().toString(36).slice(2, 6), kind, a, b, ...(c ? { c } : {}), ...(kind === "text" ? { text: label.slice(0, 80) || "Note" } : {}), color: DRAW_COLORS[0] }; pushHist(); const next = [...drawings, d]; setDrawings(next); saveDrawings(symbol, next); setSelected(d.id); };
  const hit = (x: number, y: number): string | null => {
    const sc = mainScaleNow(); if (!sc) return null;
    const { plotW } = geom(), far = plotW + 40;
    let best: [number, string] | null = null;
    for (const d of drawings) {
      const P = (q: Pt) => ({ x: xOf(timeToIndex(times, q.t, step)), y: sc.y(q.p) });
      const A = P(d.a), B = P(d.b), C = d.c ? P(d.c) : B;
      const segs: number[][] = [];
      const rayTo = (p1: { x: number; y: number }, p2: { x: number; y: number }) => { const e = extendTo(p1.x, p1.y, p2.x, p2.y, p2.x >= p1.x ? far : -40); segs.push([p1.x, p1.y, e ? e[0] : p2.x, e ? e[1] : p2.y]); };
      if (d.kind === "hline" || d.kind === "alert") segs.push([0, A.y, plotW, A.y]);
      else if (d.kind === "avwap") segs.push([A.x - 4, A.y, A.x + 40, A.y]);
      else if (d.kind === "vline") segs.push([A.x, 0, A.x, MAIN_H]);
      else if (d.kind === "vpr") segs.push([A.x, 0, A.x, MAIN_H], [B.x, 0, B.x, MAIN_H]);
      else if (d.kind === "long" || d.kind === "short") { const x0 = Math.min(A.x, B.x), w = Math.max(40, Math.abs(B.x - A.x)), yT = sc.y(d.b.p), yS = sc.y((d.c ?? d.b).p); segs.push([x0, yT, x0 + w, yT], [x0, yS, x0 + w, yS], [x0, A.y, x0 + w, A.y], [x0, yT, x0, yS], [x0 + w, yT, x0 + w, yS]); }
      else if (d.kind === "trend" || d.kind === "arrow") segs.push([A.x, A.y, B.x, B.y]);
      else if (d.kind === "ray") rayTo(A, B);
      else if (d.kind === "text") segs.push([A.x - 4, A.y, A.x + 12 + 7 * (d.text?.length ?? 4), A.y]);
      else if (d.kind === "rect" || d.kind === "range" || d.kind === "ellipse") segs.push([A.x, A.y, B.x, A.y], [B.x, A.y, B.x, B.y], [B.x, B.y, A.x, B.y], [A.x, B.y, A.x, A.y]);
      else if (d.kind === "channel") { const off = C.y - (Math.abs(B.x - A.x) < 1e-6 ? A.y : A.y + ((C.x - A.x) / (B.x - A.x)) * (B.y - A.y)); segs.push([A.x, A.y, B.x, B.y], [A.x, A.y + off, B.x, B.y + off]); }
      else if (d.kind === "pitchfork") { const M = { x: (B.x + C.x) / 2, y: (B.y + C.y) / 2 }; for (const q of [A, B, C]) rayTo(q, { x: q.x + (M.x - A.x), y: q.y + (M.y - A.y) }); }
      else { const lv = d.kind === "fib" ? fibPrices(d.a.p, d.b.p) : fibExtPrices(d.a.p, d.b.p, (d.c ?? d.b).p); const x0 = d.kind === "fib" ? Math.min(A.x, B.x) : C.x; for (const f of lv) segs.push([x0, sc.y(f.price), plotW, sc.y(f.price)]); }
      const dist = Math.min(...segs.map((q) => distToSegment(x, y, q[0], q[1], q[2], q[3])));
      if (dist < 7 && (!best || dist < best[0])) best = [dist, d.id];
    }
    return best ? best[1] : null;
  };

  const onDown = (e: React.PointerEvent) => {
    const m = pos(e); try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* synthetic or finished pointer */ }
    const { plotW } = geom();
    pts.current.set(e.pointerId, m);
    if (pts.current.size === 2) { const [p1, p2] = [...pts.current.values()]; pinch.current = { d0: Math.max(10, Math.hypot(p1.x - p2.x, p1.y - p2.y)), sp0: view.current.spacing, mx: (p1.x + p2.x) / 2, my: (p1.y + p2.y) / 2, shift0: pz.current.shift }; drag.current = null; return; }
    if (m.x > plotW) { if (m.y < MAIN_H) axisDrag.current = { y: m.y, zoom: pz.current.zoom }; return; }
    if (tool && !model.cmp && m.y < MAIN_H) {
      const a = anchor(m.x, m.y); if (!a) return;
      const need = tool === "measure" ? 2 : POINTS[tool];
      if (need === 1) { addDrawing(tool as DrawKind, a, a); setTool(null); return; }
      if (!pending.current) { pending.current = a; mid.current = null; measureRef.current = null; request(); return; }
      if (tool === "measure") { measureRef.current = { a: pending.current, b: a }; pending.current = null; request(); return; }
      const sc0 = mainScaleNow(), prev = mid.current ?? pending.current;
      const apart = sc0 ? Math.hypot(xOf(timeToIndex(times, prev.t, step)) - m.x, sc0.y(prev.p) - m.y) > 4 : false;
      if (!apart) return; // wait for a real next click
      if (need === 3 && !mid.current) { mid.current = a; request(); return; }
      if (need === 3) addDrawing(tool as DrawKind, pending.current, mid.current as Pt, a); else addDrawing(tool as DrawKind, pending.current, a);
      pending.current = null; mid.current = null; setTool(null); return;
    }
    if (!tool && !model.cmp && m.y < MAIN_H) {
      const sc1 = mainScaleNow();
      if (sc1) {
        const px = (q: Pt) => ({ x: xOf(timeToIndex(times, q.t, step)), y: sc1.y(q.p) });
        const sd = drawings.find((d) => d.id === selected);
        if (sd) {
          const pts3: ["a" | "b" | "c", Pt][] = [["a", sd.a]]; if (POINTS[sd.kind] >= 2) pts3.push(["b", sd.b]); if (sd.c) pts3.push(["c", sd.c]);
          for (const [k, q] of pts3) { const P = px(q); if (Math.hypot(P.x - m.x, P.y - m.y) <= 9) { edit.current = { id: sd.id, mode: k, x: m.x, y: m.y, orig: sd, changed: false }; return; } }
        }
        const hid = hit(m.x, m.y);
        if (hid) { const od = drawings.find((d) => d.id === hid); if (od) { setSelected(hid); edit.current = { id: hid, mode: "move", x: m.x, y: m.y, orig: od, changed: false }; return; } }
      }
    }
    drag.current = { x: m.x, right: view.current.right, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const m = pos(e); mouse.current = m;
    if (p.syncId && model.series.length) syncBus.dispatchEvent(new CustomEvent<SyncMsg>("sync", { detail: { src: me.current, group: p.syncId, t: Math.round(indexToTime(times, idxAt(m.x), step)) } }));
    if (pts.current.has(e.pointerId)) pts.current.set(e.pointerId, m);
    if (pinch.current && pts.current.size >= 2) {
      const [p1, p2] = [...pts.current.values()], P = pinch.current, { plotW } = geom();
      const dd = Math.hypot(p1.x - p2.x, p1.y - p2.y), midY = (p1.y + p2.y) / 2;
      const idx0 = view.current.right + 0.5 - (plotW - P.mx) / view.current.spacing;
      view.current.spacing = Math.max(MIN_SP, Math.min(MAX_SP, P.sp0 * (dd / P.d0)));
      view.current.right = idx0 - 0.5 + (plotW - P.mx) / view.current.spacing;
      if (Math.abs(midY - P.my) > 2) { pz.current.shift = P.shift0 + (midY - P.my) / (MAIN_H - 12); setManualPx(true); }
      clampView(); request(); return;
    }
    if (axisDrag.current) { pz.current.zoom = Math.max(0.1, Math.min(10, axisDrag.current.zoom * Math.exp((m.y - axisDrag.current.y) / 150))); setManualPx(true); request(); return; }
    const ed = edit.current;
    if (ed) {
      const sc2 = mainScaleNow();
      if (sc2) {
        const dx = m.x - ed.x, dy = m.y - ed.y, o = ed.orig;
        const mv = (q: Pt): Pt => { const X = xOf(timeToIndex(times, q.t, step)) + dx, Y = sc2.y(q.p) + dy; return { t: Math.round(indexToTime(times, idxAt(X), step)), p: sc2.p(Y) }; };
        const single = POINTS[o.kind] === 1;
        let nd: Drawing = o;
        if (ed.mode === "move") nd = { ...o, a: mv(o.a), b: single ? mv(o.a) : mv(o.b), ...(o.c ? { c: mv(o.c) } : {}) };
        else if (ed.mode === "a") nd = { ...o, a: mv(o.a), ...(single ? { b: mv(o.a) } : {}) };
        else if (ed.mode === "b") nd = { ...o, b: mv(o.b) };
        else nd = { ...o, c: mv(o.c as Pt) };
        if (!ed.changed && Math.abs(dx) + Math.abs(dy) > 2) { ed.changed = true; pushHist(); }
        if (ed.changed) setDrawings((cur) => cur.map((d) => (d.id === ed.id ? nd : d)));
      }
      request(); return;
    }
    const d = drag.current;
    if (d) { const dx = m.x - d.x; if (Math.abs(dx) > 2) d.moved = true; view.current.right = d.right - dx / view.current.spacing; clampView(); }
    request();
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null; axisDrag.current = null;
    const ed = edit.current; edit.current = null;
    if (ed) { if (ed.changed) setDrawings((cur) => { saveDrawings(symbol, cur); return cur; }); return; }
    const d = drag.current; drag.current = null;
    if (d && !d.moved) { const m = pos(e); setSelected(hit(m.x, m.y)); }
  };
  const onWheel = (e: React.WheelEvent) => {
    const m = pos(e), { v } = geom();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { v.right += (e.deltaX || e.deltaY) / v.spacing; }
    else { const at = idxAt(Math.min(m.x, geom().plotW)); v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing * Math.exp(-e.deltaY * 0.0015))); v.right = at - 0.5 + (geom().plotW - Math.min(m.x, geom().plotW)) / v.spacing; }
    clampView(); request();
  };
  useEffect(() => { // wheel must be non-passive to prevent page scroll
    const el = cv.current; if (!el) return; const f = (e: WheelEvent) => e.preventDefault(); el.addEventListener("wheel", f, { passive: false }); return () => el.removeEventListener("wheel", f);
  }, []);
  const stepReplay = (dir: 1 | -1) => setReplayT((t) => {
    if (t === null) return t;
    const i = allCandles.findIndex((c) => c.time > t);
    if (dir === 1) { if (i === -1) { setPlaying(false); return t; } view.current.right += 1; return allCandles[i].time; }
    const cur = i === -1 ? allCandles.length : i; if (cur < 12) return t; view.current.right = Math.max(6, view.current.right - 1); return allCandles[cur - 2].time;
  });
  const startReplay = () => { const v = view.current, n = allCandles.length; const idx = Math.max(10, Math.min(n - 2, Math.round(v.right - 30))); setReplayT(allCandles[idx].time); v.right = idx + 6; setPlaying(false); request(); };
  const stopReplay = () => { setReplayT(null); setPlaying(false); view.current.right = allCandles.length + 5; request(); };
  useEffect(() => { if (!playing) return; const t = setInterval(() => stepReplay(1), Math.round(600 / speed)); return () => clearInterval(t); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, allCandles, speed]);
  const snapshot = () => { const c = cv.current; if (!c) return; const a = document.createElement("a"); a.download = `krypto-shesha-${symbol}-${interval}.png`; a.href = c.toDataURL("image/png"); a.click(); };
  const zoom = (f: number) => { const v = view.current; v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing * f)); clampView(); request(); };
  const latest = () => { const v = view.current; v.right = model.series.length - 1 + 6; request(); };
  const clearAll = () => { pushHist(); setDrawings([]); saveDrawings(symbol, []); setSelected(null); measureRef.current = null; pending.current = null; };
  const delSelected = () => { if (!selected) return; pushHist(); const next = drawings.filter((d) => d.id !== selected); setDrawings(next); saveDrawings(symbol, next); setSelected(null); };
  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key.toLowerCase(), v = view.current;
    if (e.ctrlKey || e.metaKey) {
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redo(); } else if (k === "d") { e.preventDefault(); duplicate(); }
      return;
    }
    if (k === "+" || k === "=") zoom(1.2); else if (k === "-" || k === "_") zoom(1 / 1.2);
    else if (k === "arrowleft") { v.right -= 10; clampView(); request(); } else if (k === "arrowright") { v.right += 10; clampView(); request(); }
    else if (k === "home") { v.right = 0; clampView(); request(); } else if (k === "end") latest();
    else if (k === "l") setLog((x) => !x);
    else if (k === "t") setTool("trend"); else if (k === "h") setTool("hline"); else if (k === "f") setTool("fib"); else if (k === "b") setTool("rect"); else if (k === "y") setTool("ray"); else if (k === "a") setTool("arrow"); else if (k === "c") setTool("channel"); else if (k === "p") setTool("pitchfork"); else if (k === "e") setTool("fibext"); else if (k === "r") setTool("range"); else if (k === "x") setTool("text"); else if (k === "m") setTool("measure"); else if (k === "w") setTool("avwap"); else if (k === "v") setTool("vline"); else if (k === "i") setTool("vpr"); else if (k === "o") setTool("ellipse"); else if (k === "g") setTool("long"); else if (k === "s") setTool("short"); else if (k === "l") setTool("alert");
    else if (k === "escape") { setTool(null); pending.current = null; mid.current = null; measureRef.current = null; setSelected(null); request(); }
    else if (k === "delete" || k === "backspace") delSelected();
    else return;
    e.preventDefault();
  };

  return (
    <div className="chartwrap" ref={wrap}>
      {slim && <div className="toolbar chartbar"><button className={tbOpen ? "active" : ""} onClick={() => setTbOpen(!tbOpen)} title="Show drawing tools and chart controls for this pane">Tools</button><button onClick={() => latest()} title="Jump to latest">Latest</button><button className={log ? "active" : ""} onClick={() => setLog(!log)}>Log</button>
        {replayT === null ? <button onClick={startReplay} title="Replay history bar by bar">Replay</button> : (<>
          <button onClick={() => stepReplay(-1)} title="Step back">{"<"}</button><button className={playing ? "active" : ""} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button><button onClick={() => stepReplay(1)} title="Step forward">{">"}</button>
          <select aria-label="Replay speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} title="Bars per second">{[[0.5, "0.5x"], [1, "1x"], [2, "2x"], [4, "4x"]].map(([v, l]) => <option key={String(v)} value={v as number}>{l as string}</option>)}</select>
          <button onClick={stopReplay}>Exit replay</button></>)}
        <button onClick={snapshot}>Snapshot</button></div>}
      <div className="toolbar chartbar" style={slim && !tbOpen ? { display: "none" } : undefined}>
        {TOOLS.map((t) => <button key={t.label} className={tool === t.id ? "active" : ""} title={`${t.label} (${t.key})`} onClick={() => { setTool(t.id); pending.current = null; mid.current = null; measureRef.current = null; request(); }}>{t.label}</button>)}
        {tool === "text" && <input aria-label="Text label" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} style={{ width: 120 }} />}
        {selected && (() => { const sd = drawings.find((d) => d.id === selected); if (!sd) return null; const upd = (patch: Partial<Drawing>) => { pushHist(); const next = drawings.map((d) => (d.id === selected ? { ...d, ...patch } : d)); setDrawings(next); saveDrawings(symbol, next); request(); };
          return (<span className="drawstyle">{DRAW_COLORS.map((c) => <button key={c} title={`Colour ${c}`} aria-label={`Colour ${c}`} onClick={() => upd({ color: c })} style={{ width: 18, height: 18, padding: 0, background: c, border: sd.color === c ? "2px solid #fff" : "1px solid #555" }} />)}
            <select aria-label="Line width" value={sd.w ?? 1.5} onChange={(e) => upd({ w: Number(e.target.value) })}>{[1, 1.5, 2, 3, 4].map((w) => <option key={w} value={w}>{w}px</option>)}</select>
            <label className="small"><input type="checkbox" checked={!!sd.dash} onChange={(e) => upd({ dash: e.target.checked })} /> dashed</label>
            {(sd.kind === "hline" || sd.kind === "trend" || sd.kind === "ray") && <label className="small" title="Notify once when price crosses this line (browser notification if allowed, plus a banner here). Toggle off and on to re-arm."><input type="checkbox" checked={!!sd.al} onChange={(e) => { try { const f = JSON.parse(localStorage.getItem("ks.draw.fired.v1") ?? "{}"); delete f[sd.id]; localStorage.setItem("ks.draw.fired.v1", JSON.stringify(f)); } catch { /* none */ } upd({ al: e.target.checked }); }} /> alert on cross</label>}</span>); })()}
        <label className="small" title="Draws the EMA20 of a higher timeframe on this chart, built from the loaded candles (last completed bar only, no look-ahead)">HTF EMA20 <select aria-label="Higher timeframe EMA" value={mtf} onChange={(e) => setMtf(e.target.value)}><option value="">off</option>{["5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1w"].filter((i) => (INTERVAL_SECONDS[i] ?? 0) > (INTERVAL_SECONDS[interval] ?? 0)).map((i) => <option key={i} value={i}>{i}</option>)}</select></label>
        <details className="params"><summary title="Indicator periods">Periods</summary><span className="paramrow">
          {([["emaA", "EMA A"], ["emaB", "EMA B"], ["sma", "SMA"], ["rsi", "RSI"], ["bbN", "BB n"], ["bbK", "BB k"], ["stN", "ST n"], ["stK", "ST k"], ["macdF", "MACD fast"], ["macdS", "MACD slow"], ["macdG", "MACD sig"], ["atrN", "ATR"], ["stochN", "Stoch"], ["adxN", "ADX"], ["cciN", "CCI"], ["wrN", "%R"], ["mfiN", "MFI"], ["rocN", "ROC"], ["cmfN", "CMF"], ["donN", "Donchian"], ["kcN", "Keltner n"], ["kcM", "Keltner k"], ["pnfK", "P&F box (xATR)"], ["pnfR", "P&F reversal"], ["kagiK", "Kagi rev (xATR)"]] as const).map(([k, lab]) => <label key={k} className="small">{lab} <input type="number" aria-label={lab} value={prm[k]} step={k === "bbK" || k === "stK" || k === "kcM" ? 0.5 : k === "pnfK" || k === "kagiK" ? 0.1 : 1} style={{ width: 54 }} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setParams({ [k]: v }); }} /></label>)}
          <button onClick={resetParams} disabled={JSON.stringify(prm) === JSON.stringify(DEFAULT_PARAMS)}>Reset</button></span></details>
        <button className={magnet ? "active" : ""} onClick={() => { const n = !magnet; setMagnet(n); try { localStorage.setItem("ks.magnet", n ? "1" : "0"); } catch { /* blocked */ } }} title="Snap new drawing points to the nearest candle open, high, low or close">Magnet</button>
        <button onClick={undo} title="Undo drawing change (Ctrl+Z)">Undo</button><button onClick={redo} title="Redo (Ctrl+Shift+Z)">Redo</button>
        <button disabled={!selected} onClick={duplicate} title="Duplicate selected drawing (Ctrl+D)">Duplicate</button>
        <button disabled={!selected} onClick={delSelected} title="Delete selected drawing (Del)">Delete</button>
        <button disabled={drawings.length === 0} onClick={clearAll}>Clear all</button>
        <span className="dim small">|</span>
        <button className={log ? "active" : ""} onClick={() => setLog(!log)} title="Log scale (L)">Log</button>
        <button onClick={() => zoom(1 / 1.25)} title="Zoom out (-)">-</button><button onClick={() => zoom(1.25)} title="Zoom in (+)">+</button>
        {manualPx && <button onClick={() => { pz.current = { zoom: 1, shift: 0 }; setManualPx(false); request(); }} title="Back to auto price scale (double-click the axis too)">Auto scale</button>}
        <button onClick={latest} title="Jump to latest (End)">Latest</button>
        <span className="dim small">|</span>
        {replayT === null ? <button onClick={startReplay} title="Replay history bar by bar">Replay</button> : (<>
          <button onClick={() => stepReplay(-1)} title="Step back">{"<"}</button><button className={playing ? "active" : ""} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button><button onClick={() => stepReplay(1)} title="Step forward">{">"}</button>
          <select aria-label="Replay speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} title="Bars per second">{[[0.5, "0.5x"], [1, "1x"], [2, "2x"], [4, "4x"]].map(([v, l]) => <option key={String(v)} value={v as number}>{l as string}</option>)}</select>
          <button onClick={stopReplay}>Exit replay</button></>)}
        <button onClick={snapshot} title="Download the chart as a PNG">Snapshot</button>
        <details className="params"><summary title="Keyboard shortcuts and mouse controls">Keys</summary><span className="paramrow small" style={{ maxWidth: 560, lineHeight: 1.5 }}>
          Click the chart first so it has focus. Tools: T trend, H h-line, V v-line, Y ray, A arrow, C channel, P pitchfork, F fib, E fib ext, B box, O ellipse, R range, X text, M measure, W anchored VWAP, G long, S short, I volume profile range (alert line: use its toolbar button). Edit: Ctrl+Z undo, Ctrl+Shift+Z redo, Ctrl+D duplicate, Del delete, Esc cancel. View: + and - zoom, arrows pan, Home and End jump, L toggles log scale. Mouse: drag pans, wheel zooms, Shift+wheel scrolls, drag the price axis to scale. Touch: drag pans, pinch zooms. Drag a drawing to move it, drag its handles to reshape it.
        </span></details>
        <span className="dim small" title="The time axis and every clock time in this chart are in this zone.">· times in {localZoneLabel()}</span>
        <span className="dim small">{model.series.length.toLocaleString()} {chartType === "renko" ? "bricks" : chartType === "linebreak" ? "lines" : chartType === "pnf" ? "columns" : chartType === "kagi" ? "lines" : chartType === "footprint" ? "footprint bars" : "candles"} loaded{reachedStart ? " (full history)" : loadingOlder ? " (loading older...)" : " (scroll left for more)"}</span>
      </div>
      {ind.events && (
        <div className="small dim chartnote">
          Pinned to the bars: {evs.length === 0 ? "no funding times or headlines for this pair inside the loaded history yet." : `${evs.length} event${evs.length === 1 ? "" : "s"} from real timestamps.`}{" "}
          {evs.slice(-4).reverse().map((e) => `${fmtDateTime(e.time * 1000)} ${EVENT_CODE[e.kind]} ${e.label}`).join(" | ")}
          {" "}F is an 8-hour funding settlement (00:00, 08:00, 16:00 UTC, no rate shown), A is an exchange announcement and N is a headline for this coin. A marker sits on the bar that contains the event time, not on the exact second.
        </div>
      )}
      {chartType === "footprint" && !comparing && <div className="small dim chartnote">Footprint view: {real && real.bars > 0 ? `bars outlined in grey are real trade prints from the live tape: ${real.bars} bar${real.bars === 1 ? "" : "s"} covered, ${real.trades.toLocaleString()} trades${realCoverage === null ? "" : `, ${Math.round(realCoverage * 100)}% of those bars' volume`}. Every other bar is a model: its volume split by where the candle closed inside its range. The tape only starts when this page was opened, so older bars cannot be real.` : "each candle's volume is split into buy and sell from where it closed inside its range, then spread over 8 price rows. That is a model built from candle data, not real bid/ask or order flow; the live tape has not covered a bar yet (it starts when the page opens, so a bar has to close first)."} Green is the buy side (right), red the sell side (left); the tick is the close. Zoom in for wider cells.</div>}
      {ind.patterns && !comparing && <div className="small dim chartnote">Pattern labels are plain rules on one or two candles (doji, hammer, shooting star, bullish and bearish engulfing). They mark candle shapes on the loaded candles, not a statistical edge, and nothing is fitted or tuned to this symbol.</div>}
      {comparing && <div className="small dim chartnote">Comparing {symbol} (amber) with {[p.compareSymbol, ...(p.extraCompare ?? []).map((e) => e.symbol)].filter(Boolean).join(", ")} as % change from the first shared candle. Overlays, drawings, RSI and MACD are off while comparing.</div>}
      {firedMsgs.length > 0 && <div className="warn small" role="status" style={{ display: "flex", gap: 8, alignItems: "center" }}><b>ALERT</b><span>{firedMsgs.join(" | ")}</span><button onClick={() => setFiredMsgs([])}>Dismiss</button></div>}
      <canvas ref={cv} tabIndex={0} aria-label={`${symbol} ${interval} chart`} onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={(e) => { const mm = pos(e); if (mm.x > geom().plotW) { pz.current = { zoom: 1, shift: 0 }; setManualPx(false); request(); return; } zoomAt(mm.x, view.current.spacing > 14 ? 0.6 : 1.6); }}
        onPointerLeave={() => { mouse.current = null; if (p.syncId) syncBus.dispatchEvent(new CustomEvent<SyncMsg>("sync", { detail: { src: me.current, group: p.syncId, t: null } })); request(); }} onWheel={onWheel} style={{ display: "block", width: "100%", height, cursor: tool ? "crosshair" : drag.current ? "grabbing" : "crosshair", touchAction: "none", outline: "none", border: "1px solid var(--line)" }} />
      <div className="small dim chartnote">Drag to pan, wheel to zoom, shift+wheel to scroll. Keys: T trend, Y ray, A arrow, H h-line, C channel, P pitchfork, F fib, E fib ext, B box, R range, X text, M measure, L log, +/- zoom, arrows pan, End latest, Del delete, Ctrl+Z undo, Ctrl+Shift+Z redo, Ctrl+D duplicate, Esc cancel. Drawings are saved in this browser only.</div>
      <div className="small dim chartnote">{p.sourceNote ?? `Candles: Binance public spot klines for ${symbol} at ${interval}, fetched by this browser from the exchange's own API. The newest candle refreshes every 20 seconds and scrolling left loads older pages. Indicators, session levels and pivot levels are computed from those candles. Footprint is real trade prints for the bars this page has watched the tape for, and a model built from candle volume for the older ones; volume profile is a model built from candle volume. Each says so on screen.`}</div>
      {ind.vpsetups && <VpPanel data={vpData ?? { levels: new Map(), ranges: new Map(), trades: [], all: { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 }, byKind: { "va-reject": { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 }, "va-retest": { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 }, "lvn-reject": { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 } }, days: 0 }} candlesN={candles.length} lastClose={candles.length ? candles[candles.length - 1].close : 0} lastTime={candles.length ? candles[candles.length - 1].time : 0} intraday={intraday} interval={interval} atrVal={candles.length > 15 ? atr(candles, 14) : 0} />}
    </div>
  );
}

function lineRange(c: Candle[], lo: number, hi: number) {
  let min = Infinity, max = -Infinity;
  for (let i = Math.max(0, lo); i <= Math.min(c.length - 1, hi); i++) { min = Math.min(min, c[i].close); max = Math.max(max, c[i].close); }
  if (!Number.isFinite(min)) return null;
  const d = (max - min || Math.abs(max) * 0.01 || 1) * 0.08;
  return { min: min - d, max: max + d };
}
function logTicks(min: number, max: number): number[] {
  const out: number[] = []; const a = Math.floor(Math.log10(min)), b = Math.ceil(Math.log10(max));
  for (let e = a; e <= b; e++) for (const m of [1, 2, 5]) { const v = m * Math.pow(10, e); if (v >= min && v <= max) out.push(v); }
  return out.length >= 3 ? out : niceTicks(min, max, 8);
}
function tag(g: CanvasRenderingContext2D, x: number, y: number, text: string, bg: string, fg: string, inside = false, axis = false) {
  const w = g.measureText(text).width + 10;
  const x0 = axis ? x : inside ? x - w : x - w;
  g.fillStyle = bg; g.fillRect(x0, y - 8, w, 16); g.fillStyle = fg; g.textAlign = "left"; g.fillText(text, x0 + 5, y);
}
function dot(g: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  for (const [x, y] of [[x1, y1], [x2, y2]]) { g.beginPath(); g.arc(x, y, 4, 0, 6.3); g.fill(); }
                        }
};
const syncBus = new EventTarget();
type SyncMsg = { src: string; t: number | null; group: string };
const AXIS_W = 70, TIME_H = 22, SUB_H = 100, MIN_SP = 1.2, MAX_SP = 60;
const LOG_KEY = "ks.chart.log.v1";
const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: null, label: "Cursor", key: "Esc" }, { id: "trend", label: "Trend", key: "T" }, { id: "ray", label: "Ray", key: "Y" }, { id: "arrow", label: "Arrow", key: "A" }, { id: "hline", label: "H-line", key: "H" },
  { id: "channel", label: "Channel", key: "C" }, { id: "pitchfork", label: "Pitchfork", key: "P" }, { id: "fib", label: "Fib", key: "F" }, { id: "fibext", label: "Fib ext", key: "E" },
  { id: "rect", label: "Box", key: "B" }, { id: "range", label: "Range", key: "R" }, { id: "text", label: "Text", key: "X" }, { id: "avwap", label: "Anchored VWAP", key: "W" }, { id: "alert", label: "Alert line", key: "L" }, { id: "measure", label: "Measure", key: "M" },
  { id: "vline", label: "V-line", key: "V" }, { id: "ellipse", label: "Ellipse", key: "O" }, { id: "long", label: "Long pos", key: "G" }, { id: "short", label: "Short pos", key: "S" }, { id: "vpr", label: "Vol range", key: "I" },
];

export function ChartCanvas(p: Props) {
  const { candles: allCandles, chartType, ind, theme, interval, symbol, compare, reachedStart, loadingOlder, onNeedOlder, marks } = p;
  const [replayT, setReplayT] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const candles = useMemo(() => {
    if (replayT === null) return allCandles;
    let lo = 0, hi = allCandles.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (allCandles[m].time <= replayT) lo = m + 1; else hi = m; }
    return allCandles.slice(0, lo);
  }, [allCandles, replayT]);
  const step = INTERVAL_SECONDS[interval] ?? 60;
  // Real trade prints for the bars the tape actually reaches. Empty unless the footprint view is on.
  const real = useMemo(() => realFootprint(p.trades, allCandles, step, 8), [p.trades, allCandles, step]);
  const realCoverage = tapeCoverage(real);
  // Headlines for the pinned-event layer. One fetch per pair, cached for the session; a failure leaves the
  // layer empty rather than inventing markers.
  const [feed, setFeed] = useState<NewsItem[] | null>(null);
  useEffect(() => {
    let dead = false;
    fetchNewsFeed(HISTORY_API).then((p) => { if (!dead) setFeed(p.items); }).catch(() => { /* no headlines: no news markers */ });
    return () => { dead = true; };
  }, [symbol]);
  const evs = useMemo(() => {
    if (!ind.events || allCandles.length === 0) return [];
    const from = allCandles[0].time, to = allCandles[allCandles.length - 1].time + step;
    return chartEvents(feed, symbol, from, to);
  }, [ind.events, feed, symbol, allCandles, step]);
  const comparing = !!(compare && compare.length > 0);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const ext = useRef<number | null>(null);
  const me = useRef(Math.random().toString(36).slice(2));
  const pz = useRef({ zoom: 1, shift: 0 });
  const [manualPx, setManualPx] = useState(false);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; sp0: number; mx: number; my: number; shift0: number } | null>(null);
  const axisDrag = useRef<{ y: number; zoom: number } | null>(null);
  const view = useRef({ right: 0, spacing: 8, init: false, firstTime: 0 });
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  const [size, setSize] = useState({ w: 800 });
  const [tool, setTool] = useState<Tool>(null);
  const [log, setLog] = useState(() => { try { return localStorage.getItem(LOG_KEY) === "1"; } catch { return false; } });
  const [drawings, setDrawings] = useState<Drawing[]>(() => loadDrawings(symbol));
  const [firedMsgs, setFiredMsgs] = useState<string[]>([]);
  const prevPt = useRef<Pt | null>(null), drawingsRef = useRef<Drawing[]>([]);
  drawingsRef.current = drawings;
  useEffect(() => { // alerts on drawings: fire once when the last price crosses a line that has alerts on
    const lastK = allCandles[allCandles.length - 1]; if (!lastK) return;
    const cur: Pt = { t: lastK.time, p: lastK.close }, prev = prevPt.current; prevPt.current = cur;
    if (!prev || (prev.t === cur.t && prev.p === cur.p)) return;
    let fired: Record<string, number> = {}; try { fired = JSON.parse(localStorage.getItem("ks.draw.fired.v1") ?? "{}") ?? {}; } catch { /* none */ }
    const msgs: string[] = [];
    for (const d of drawingsRef.current) {
      if (!(d.al || d.kind === "alert") || fired[d.id] || !crossedLine(d, prev, cur)) continue;
      fired[d.id] = Date.now(); msgs.push(`${symbol} ${interval}: price crossed your ${d.kind === "alert" ? "alert line" : d.kind === "hline" ? "horizontal line" : d.kind + " line"} (last ${fmtPrice(cur.p)})`);
    }
    if (msgs.length) {
      try { localStorage.setItem("ks.draw.fired.v1", JSON.stringify(fired)); } catch { /* blocked */ }
      setFiredMsgs((m) => [...msgs, ...m].slice(0, 3));
      if (typeof Notification !== "undefined" && Notification.permission === "granted") msgs.forEach((b) => new Notification("Krypto Shesha alert", { body: b }));
    }
  }, [allCandles, symbol, interval]);
  const prm = useParams();
  const [tbOpen, setTbOpen] = useState(false);
  const [narrow, setNarrow] = useState(typeof window !== "undefined" && window.innerWidth < 700);
  useEffect(() => { const f = () => setNarrow(window.innerWidth < 700); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const slim = !!p.compact || narrow;
  const [mtf, setMtf] = useState<string>("");
  useEffect(() => { setMtf(""); }, [interval]);
  const [selected, setSelected] = useState<string | null>(null);
  const pending = useRef<Pt | null>(null);
  const mid = useRef<Pt | null>(null);
  const [label, setLabel] = useState("Note");
  const measureRef = useRef<{ a: Pt; b: Pt } | null>(null);
  const drag = useRef<{ x: number; right: number; moved: boolean } | null>(null);
  const undoSt = useRef<Drawing[][]>([]); const redoSt = useRef<Drawing[][]>([]);
  const [magnet, setMagnet] = useState(() => { try { return localStorage.getItem("ks.magnet") === "1"; } catch { return false; } });
  const edit = useRef<{ id: string; mode: "a" | "b" | "c" | "move"; x: number; y: number; orig: Drawing; changed: boolean } | null>(null);

  const [vh, setVh] = useState(typeof window === "undefined" ? 900 : window.innerHeight);
  useEffect(() => { const f = () => setVh(window.innerHeight); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const MAIN_H = p.compact ? 300 : Math.max(440, Math.min(900, vh - 300));
  const showRsi = ind.rsi && !comparing, showMacd = ind.macd && !comparing;
  const nPanes = comparing ? 0 : [ind.rsi, ind.macd, ind.atr, ind.stoch, ind.obv, ind.adx, ind.cci, ind.willr, ind.mfi, ind.roc, ind.srsi, ind.cmf].filter(Boolean).length;
  const height = MAIN_H + TIME_H + nPanes * SUB_H;
  const intraday = (INTERVAL_SECONDS[interval] ?? 0) > 0 && (INTERVAL_SECONDS[interval] ?? 0) < 86400;
  const vpData = useMemo<VpData | null>(() => {
    if (!ind.vpsetups || !intraday || candles.length < 10) return null;
    const ranges = new Map<number, [number, number]>(); candles.forEach((k, i) => { const d = dayOf(k.time), r = ranges.get(d); if (r) r[1] = i; else ranges.set(d, [i, i]); });
    const levels = priorDayLevels(candles), bt = backtest(candles);
    return { levels, ranges, trades: bt.trades, all: bt.all, byKind: bt.byKind, days: levels.size };
  }, [candles, ind.vpsetups, intraday]);
  const col = CHART_COLORS[theme];

  // What we draw: transformed price series, indicators computed on it.
  const model = useMemo(() => {
    const series: Candle[] = chartType === "heikin" ? heikinAshi(candles) : chartType === "renko" ? renko(candles, Math.max(atr(candles, 14), 1e-12)) : chartType === "linebreak" ? lineBreak(candles, 3) : chartType === "kagi" ? kagi(candles, Math.max(atr(candles, 14) * prm.kagiK, 1e-12)) : chartType === "pnf" ? pointFigure(candles, Math.max(atr(candles, 14) * prm.pnfK, 1e-12), prm.pnfR) : candles;
    const base = chartType === "heikin" ? candles : series;
    const closes = base.map((k) => k.close);
    const cmp = comparing ? rebasePct(candles, compare ?? []) : null;
    const extra = comparing ? (p.extraCompare ?? []).filter((e) => e.candles.length > 1).map((e) => ({ symbol: e.symbol, pts: rebasePct(candles, e.candles).b })) : [];
    const bb = ind.bb ? bollinger(closes, prm.bbN, prm.bbK) : null;
    return {
      series, closes,
      e20: ind.ema20 ? ema(closes, prm.emaA) : null, e50: ind.ema50 ? ema(closes, prm.emaB) : null, s200: ind.sma200 ? sma(closes, prm.sma) : null,
      bbU: bb?.upper ?? null, bbL: bb?.lower ?? null, vw: ind.vwap ? vwap(base) : null,
      rsi: showRsi ? rsi(closes, prm.rsi) : null, macd: showMacd ? macd(closes, prm.macdF, prm.macdS, prm.macdG) : null, cmp, extra,
      st: ind.supertrend ? supertrend(base, prm.stN, prm.stK) : null, dc: ind.donchian ? donchian(base, prm.donN) : null, kc: ind.keltner ? keltner(base, prm.kcN, 10, prm.kcM) : null, ichi: ind.ichimoku ? ichimoku(base) : null,
      atr: ind.atr ? atrSeries(base, prm.atrN) : null, stoch: ind.stoch ? stochastic(base, prm.stochN) : null, obv: ind.obv ? obvFn(base) : null, adx: ind.adx ? adxFn(base, prm.adxN) : null,
      cci: ind.cci ? cciFn(base, prm.cciN) : null, willr: ind.willr ? williamsR(base, prm.wrN) : null, mfi: ind.mfi ? mfiFn(base, prm.mfiN) : null, roc: ind.roc ? rocFn(base, prm.rocN) : null, srsi: ind.srsi ? stochRsi(base) : null, cmf: ind.cmf ? cmfFn(base, prm.cmfN) : null, ps: ind.psar ? psarFn(base) : null, hm: ind.hma ? hmaFn(base) : null, mt: mtf && INTERVAL_SECONDS[mtf] && INTERVAL_SECONDS[mtf] > (INTERVAL_SECONDS[interval] ?? 0) && chartType !== "renko" && chartType !== "linebreak" ? htfEma(base, INTERVAL_SECONDS[mtf], 20) : null,
    };
  }, [candles, chartType, ind, comparing, compare, p.extraCompare, showRsi, showMacd, prm, mtf, interval]);
  const times = useMemo(() => model.series.map((k) => k.time), [model.series]);

  const request = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => { raf.current = 0; draw(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const drawRef = useRef<() => void>(() => {});
  const draw = () => drawRef.current();

  // Keep the view stable when older candles are prepended, start at the newest candles otherwise.
  useEffect(() => {
    const v = view.current, n = model.series.length;
    if (n === 0) return;
    const w = Math.max(100, size.w - AXIS_W);
    if (!v.init || v.firstTime === 0) { v.spacing = Math.min(14, Math.max(5, w / 140)); v.right = n - 1 + 6; v.init = true; }
    else if (times[0] < v.firstTime) { const shift = times.findIndex((t) => t >= v.firstTime); if (shift > 0) v.right += shift; }
    v.firstTime = times[0];
    request();
  }, [model.series, times, size.w, request]);
  useEffect(() => { if (!p.syncId) return; const f = (e: Event) => { const d = (e as CustomEvent<SyncMsg>).detail; if (d.group !== p.syncId || d.src === me.current) return; ext.current = d.t; request(); }; syncBus.addEventListener("sync", f); return () => syncBus.removeEventListener("sync", f); }, [p.syncId, request]);
  useEffect(() => { pz.current = { zoom: 1, shift: 0 }; setManualPx(false); view.current.init = false; view.current.firstTime = 0; pending.current = null; mid.current = null; measureRef.current = null; setSelected(null); undoSt.current = []; redoSt.current = []; setDrawings(loadDrawings(symbol)); }, [symbol, interval]);
  useEffect(() => { try { localStorage.setItem(LOG_KEY, log ? "1" : "0"); } catch { /* ignore */ } request(); }, [log, request]);
  useEffect(() => { request(); }, [theme, chartType, ind, drawings, selected, tool, compare, vpData, request, marks]);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setSize({ w: el.clientWidth })); ro.observe(el); setSize({ w: el.clientWidth }); return () => ro.disconnect(); }, []);

  const applyPz = (r: { min: number; max: number }) => { const { zoom, shift } = pz.current; if (zoom === 1 && shift === 0) return r; const c = (r.min + r.max) / 2 + shift * (r.max - r.min), h = ((r.max - r.min) / 2) * zoom; return { min: log ? Math.max(c - h, r.min * 0.01) : c - h, max: c + h }; };
  const geom = () => {
    const plotW = Math.max(50, size.w - AXIS_W);
    const v = view.current;
    const lo = Math.max(0, Math.floor(v.right + 0.5 - plotW / v.spacing)), hi = Math.min(model.series.length - 1, Math.ceil(v.right + 0.5));
    return { plotW, v, lo, hi };
  };
  const xOf = (i: number) => { const { plotW, v } = geom(); return plotW - (v.right - i + 0.5) * v.spacing; };
  const idxAt = (x: number) => { const { plotW, v } = geom(); return v.right + 0.5 - (plotW - x) / v.spacing; };
  /** Zoom the time axis around a point on the canvas, so the candle under the finger stays under it. */
  const zoomAt = (x: number, factor: number) => { const { plotW, v } = geom(); const idx0 = v.right + 0.5 - (plotW - x) / v.spacing; v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing * factor)); v.right = idx0 - 0.5 + (plotW - x) / v.spacing; clampView(); request(); };

  const clampView = () => {
    const { plotW, v } = geom(), vis = plotW / v.spacing, n = model.series.length;
    v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing));
    v.right = Math.max(Math.min(n - 1, vis * 0.3), Math.min(n - 1 + vis * 0.5, v.right));
  };

  // ---------- drawing ----------
  drawRef.current = () => {
    const canvas = cv.current; if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const W = size.w, H = height;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.width = W + "px"; canvas.style.height = H + "px"; }
    const g = canvas.getContext("2d"); if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = col.bg; g.fillRect(0, 0, W, H);
    g.font = "11px ui-monospace, Menlo, Consolas, monospace"; g.textBaseline = "middle";
    const { plotW, v, lo, hi } = geom();
    const S = model.series, n = S.length;
    if (n === 0) return;
    clampView();
    const vis = S.slice(Math.max(0, lo), hi + 1);

    // ---- header layout, measured before the plot ----
    // The two legend lines are part of the pane, not a banner over it: they are laid out first, the price scale
    // starts under them, and the axis stops where they end. That is what keeps the top tick label out of the same
    // corner as the indicator line, and it is why the line wraps inside the plot width instead of running under the
    // axis and off the canvas edge. Nothing is dropped to make it fit: a figure that will not fit in the rows a pane
    // can spare ends in an ellipsis, and the whole line is carried in the canvas hover title.
    const hov = mouse.current;
    let li = n - 1;
    if (hov && hov.x >= 0 && hov.x <= plotW && hov.y >= 0 && hov.y <= height - TIME_H) li = Math.max(0, Math.min(n - 1, Math.round(idxAt(hov.x))));
    const k = S[li];
    const textW = (t: string) => g.measureText(t).width;
    const chg = k && k.open ? ((k.close / k.open - 1) * 100) : 0;
    const priceLine = !k ? "" : model.cmp ? `${symbol} vs ${[p.compareSymbol, ...model.extra.map((e) => e.symbol)].filter(Boolean).join(", ")}  (% from first shared candle)` : `${symbol} ${interval}  O ${fmtPrice(k.open)}  H ${fmtPrice(k.high)}  L ${fmtPrice(k.low)}  C ${fmtPrice(k.close)}  ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%  Vol ${fmtVol(k.volume)}${chartType === "renko" ? "  (Renko brick = ATR14)" : ""}${chartType === "linebreak" ? "  (3-line break)" : ""}${chartType === "heikin" ? "  (Heikin-Ashi)" : ""}`;
    let indLine = "";
    if (k && !model.cmp) {
      const at = (a: ArrayLike<number> | null | undefined) => (a && Number.isFinite(a[li]) ? a[li] : null);
      const items: string[] = [];
      const pr = (lab: string, v: number | null) => { if (v !== null) items.push(`${lab} ${fmtPrice(v)}`); };
      const os = (lab: string, v: number | null) => { if (v !== null) items.push(`${lab} ${Math.abs(v) >= 1000 ? fmtVol(v) : v.toFixed(2)}`); };
      pr(`EMA${prm.emaA}`, at(model.e20)); pr(`EMA${prm.emaB}`, at(model.e50)); pr(`SMA${prm.sma}`, at(model.s200)); pr("BB up", at(model.bbU)); pr("BB lo", at(model.bbL)); pr("VWAP", at(model.vw)); pr("HMA", at(model.hm)); pr(`${mtf} EMA20`, at(model.mt));
      pr("ST", at(model.st?.line)); pr("SAR", at(model.ps?.sar));
      os("RSI", at(model.rsi)); os("MACD", at(model.macd?.line)); os("Sig", at(model.macd?.signal)); os("ATR", at(model.atr)); os("StK", at(model.stoch?.k)); os("ADX", at(model.adx?.adx)); os("CCI", at(model.cci)); os("%R", at(model.willr)); os("MFI", at(model.mfi)); os("ROC", at(model.roc)); os("SRSI", at(model.srsi?.k)); os("CMF", at(model.cmf)); os("OBV", at(model.obv));
      indLine = items.join("   ");
    }
    const HEAD_ROW = 16, HEAD_PAD = 5, LEGEND_W = Math.max(80, plotW - 16);
    // A compact pane (3, 4 or 6 charts) gets a third row for the price line when two will not carry it. At 1024 a
    // pane is about 293px wide and holds roughly 32 characters per row, while the price line is about 82, so two
    // rows cannot show the close, the change and the volume together. Three rows cost 16px of plot and keep every
    // figure on screen at every width we support. A wide pane still uses one row: the wrap only adds rows it needs.
    const priceRows = p.compact ? 3 : 2;
    // The indicator line gets the same treatment as the price line: as many rows as it needs, up to the same limit,
    // and when it still does not fit the Bollinger pair is dropped on purpose with a marker saying so rather than a
    // figure being ellipsized. It used to be pinned at two rows, which is why the price line read complete on three
    // rows at 1024 while the line below it was cut.
    const indRows = p.compact ? 3 : 2;
    const head1 = wrapLegend(priceLine, LEGEND_W, textW, priceRows);
    const head2 = indLine ? wrapIndicator(indLine, LEGEND_W, textW, indRows) : { rows: [] as string[], overflow: false, dropped: [] as string[], hiddenFigures: 0 };
    const headRows = head1.rows.length + head2.rows.length;
    const headH = headRows ? HEAD_PAD * 2 + headRows * HEAD_ROW : 0;
    // Anything the rows could not carry is in the hover text, including what the marker replaced.
    canvas.title = head1.overflow || head2.overflow || head2.dropped.length ? [priceLine, indLine].filter(Boolean).join("\n") : "";

    // needs older data?
    if (lo < 40 && !reachedStart && !loadingOlder) onNeedOlder();

    // main pane scale
    const mainTop = headH + 8, mainBot = MAIN_H - 4;
    let rng: { min: number; max: number } | null;
    if (model.cmp) {
      const vals: number[] = [];
      const tset = new Set(S.slice(lo, hi + 1).map((k) => k.time));
      for (const q of [...model.cmp.a, ...model.cmp.b, ...model.extra.flatMap((e) => e.pts)]) if (tset.has(q.time)) vals.push(q.value);
      rng = vals.length ? { min: Math.min(...vals) - 1, max: Math.max(...vals) + 1 } : null;
    } else {
      rng = chartType === "line" || chartType === "area" ? lineRange(S, lo, hi) : priceRange(S, lo, hi);
      if (rng && ind.bb && model.bbU && model.bbL) { for (let i = Math.max(0, lo); i <= Math.min(n - 1, hi); i++) { const u = model.bbU[i], l = model.bbL[i]; if (Number.isFinite(u)) rng.max = Math.max(rng.max, u); if (Number.isFinite(l)) rng.min = Math.min(rng.min, l); } }
    }
    if (!rng) return;
    rng = applyPz(rng);
    const sc = makeScale(rng.min, rng.max, mainTop, mainBot - mainTop, log && !model.cmp);

    // grid + price axis
    g.strokeStyle = col.grid; g.fillStyle = col.text; g.lineWidth = 1;
    const ticks = sc.log ? logTicks(rng.min, rng.max) : niceTicks(rng.min, rng.max, 8);
    for (const t of ticks) { const y = Math.round(sc.y(t)) + 0.5; if (y < mainTop || y > mainBot) continue; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.textAlign = "left"; g.fillText(model.cmp ? t.toFixed(1) + "%" : fmtPrice(t), plotW + 6, y); }
    // time grid
    const every = Math.max(1, Math.ceil(95 / v.spacing));
    let prevT: number | null = null; g.textAlign = "center";
    for (let i = Math.max(0, lo); i <= hi; i++) {
      if (i % every !== 0) continue;
      const x = Math.round(xOf(i)) + 0.5; g.strokeStyle = col.grid; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, height - TIME_H); g.stroke();
      g.fillStyle = col.text; g.fillText(fmtTimeLabel(S[i].time, step, prevT), x, height - TIME_H / 2); prevT = S[i].time;
    }
    g.strokeStyle = col.border; g.beginPath(); g.moveTo(plotW + 0.5, 0); g.lineTo(plotW + 0.5, height - TIME_H); g.moveTo(0, height - TIME_H + 0.5); g.lineTo(W, height - TIME_H + 0.5); g.stroke();

    g.save(); g.beginPath(); g.rect(0, 0, plotW, MAIN_H); g.clip();
    const bw = Math.max(1, Math.floor(v.spacing * 0.7));
    const poly = (arr: ArrayLike<number>, color: string, w = 1, yf: (v: number) => number = sc.y) => {
      g.strokeStyle = color; g.lineWidth = w; g.beginPath(); let on = false;
      for (let i = Math.max(0, lo - 1); i <= Math.min(n - 1, hi + 1); i++) { const val = arr[i]; if (!Number.isFinite(val)) { on = false; continue; } const x = xOf(i), y = yf(val); if (on) g.lineTo(x, y); else { g.moveTo(x, y); on = true; } }
      g.stroke();
    };

    // volume (bottom 18% of main)
    if (ind.volume && !model.cmp) {
      let vmax = 0; for (const k of vis) vmax = Math.max(vmax, k.volume);
      if (vmax > 0) for (let i = Math.max(0, lo); i <= hi; i++) { const k = S[i]; if (!k.volume) continue; const h = (k.volume / vmax) * MAIN_H * 0.16; g.fillStyle = (k.close >= k.open ? col.up : col.down) + "55"; g.fillRect(Math.round(xOf(i) - bw / 2), mainBot - h, bw, h); }
    }
    // volume profile: measured from the tape when it covers what is on screen, otherwise the candle model
    if (ind.vprofile && !model.cmp) {
      const fromMs = S[Math.max(0, lo)].time * 1000, toMs = (S[Math.min(n - 1, hi)].time + step) * 1000;
      const tp = tapeProfile(p.trades, fromMs, toMs, 48);
      const vp = tp ?? volumeProfile(S, lo, hi, 48);
      if (vp) {
        const mx = Math.max(...vp.total) || 1, bh = (vp.hi - vp.lo) / vp.total.length, pw = plotW * 0.22;
        vp.total.forEach((t, j) => { const y1 = sc.y(vp.lo + bh * (j + 1)), y0 = sc.y(vp.lo + bh * j), w = (t / mx) * pw, wu = (vp.up[j] / mx) * pw; g.fillStyle = col.down + "40"; g.fillRect(plotW - w, y1 + 0.5, w, Math.max(1, y0 - y1 - 1)); g.fillStyle = col.up + "40"; g.fillRect(plotW - w, y1 + 0.5, wu, Math.max(1, y0 - y1 - 1)); });
        const st = profileStats(vp);
        g.font = "10px monospace"; g.textAlign = "right";
        // POC, VAH and VAL sit a few dollars apart on a tight value area, which used to print three labels on top of
        // each other. The lines stay at the true price; only the text is pushed apart.
        const rows = ([["POC", st.poc, col.a], ["VAH", st.vah, "#5aa9ff"], ["VAL", st.val, "#5aa9ff"]] as [string, number, string][])
          .map((r) => ({ r, y: sc.y(r[1]) })).filter((q) => q.y >= mainTop && q.y <= mainBot);
        const labelY = spreadLabels(rows.map((q) => q.y), 12, mainTop + 10, mainBot);
        rows.forEach((q, k) => {
          const row = q.r, y = q.y;
          g.strokeStyle = row[2]; g.setLineDash(row[0] === "POC" ? [] : [4, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(plotW - pw - 4, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]);
          // A chip behind the level label so it stays readable where it crosses a line or another label.
          const lab = `${row[0]} ${fmtPrice(row[1])}`, ly = labelY[k];
          const lw = g.measureText(lab).width;
          g.fillStyle = col.bg + "cc"; g.fillRect(plotW - pw - 10 - lw, ly - 13, lw + 6, 13);
          g.fillStyle = row[2]; g.fillText(lab, plotW - pw - 6, ly - 3);
        });
        g.textAlign = "left"; g.fillStyle = col.text;
        g.fillText(tp ? `profile: measured from ${tp.prints.toLocaleString()} prints` : "profile: candle model (tape has not covered this window)", 4, mainTop + 11);
      }
    }
    // cumulative delta from the same tape
    if (ind.delta && !model.cmp) {
      const cd = cumulativeDelta(real);
      const m = new Map(cd.map((x) => [x.time, x.value]));
      const pts: { i: number; v: number }[] = [];
      for (let i = Math.max(0, lo); i <= hi; i++) { const v = m.get(S[i].time); if (v !== undefined) pts.push({ i, v }); }
      if (pts.length > 1) {
        const vals = pts.map((q) => q.v), vmin = Math.min(...vals), vmax = Math.max(...vals), span = vmax - vmin || 1;
        // The delta band sits above the volume strip instead of on top of it, so turning delta on never hides volume bars.
        const volH = ind.volume && !model.cmp ? MAIN_H * 0.16 : 0;
        const band = MAIN_H * 0.2, bandBot = mainBot - volH, bandTop = bandBot - band;
        const yOf = (v: number) => bandBot - 4 - ((v - vmin) / span) * (band - 10);
        g.fillStyle = col.bg + "77"; g.fillRect(0, bandTop, plotW, band);
        if (vmin <= 0 && vmax >= 0) { const y0 = yOf(0); g.strokeStyle = col.mute; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(0, y0); g.lineTo(plotW, y0); g.stroke(); g.setLineDash([]); }
        g.strokeStyle = "#19e3c8"; g.lineWidth = 1.5; g.beginPath(); pts.forEach((q, j) => { const x = xOf(q.i), y = yOf(q.v); if (j) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.lineWidth = 1;
        const lastV = pts[pts.length - 1].v;
        g.font = "10px monospace"; g.textAlign = "left"; g.fillStyle = "#19e3c8";
        g.fillText(`cum delta ${lastV >= 0 ? "+" : ""}${lastV.toFixed(2)} from ${cd.length} bars of real tape`, 4, bandTop + 11);
      }
    }
    // big prints as bubbles
    if (ind.bigprints && !model.cmp) {
      const fromMs = S[Math.max(0, lo)].time * 1000, toMs = (S[Math.min(n - 1, hi)].time + step) * 1000;
      const times = S.map((k) => k.time);
      for (const b of bigPrints(p.trades, fromMs, toMs)) {
        const x = xOf(timeToIndex(times, Math.floor(b.time / 1000), step)), y = sc.y(b.price);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > plotW || y < mainTop || y > mainBot) continue;
        const r = Math.min(10, 2.5 + Math.sqrt(b.qty) * 0.3);
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = (b.isSell ? col.down : col.up) + "33"; g.fill();
        g.strokeStyle = (b.isSell ? col.down : col.up) + "bb"; g.lineWidth = 1; g.stroke();
      }
    }

    if (model.cmp) {
      const am = new Map(model.cmp.a.map((q) => [q.time, q.value])), bm = new Map(model.cmp.b.map((q) => [q.time, q.value]));
      poly(S.map((k) => am.get(k.time) ?? NaN), col.a, 2); poly(S.map((k) => bm.get(k.time) ?? NaN), col.b, 2);
      const y0 = sc.y(0); g.strokeStyle = col.mute; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, y0); g.lineTo(plotW, y0); g.stroke(); g.setLineDash([]);
      const EXTRA_C = ["#b46bff", "#5aa9ff"];
      model.extra.forEach((e, j) => { const m = new Map(e.pts.map((q) => [q.time, q.value])); poly(S.map((k) => m.get(k.time) ?? NaN), EXTRA_C[j % 2], 2); });
      g.font = "10px monospace"; g.textAlign = "left";
      const visT = new Set(S.slice(lo, hi + 1).map((k) => k.time));
      g.textAlign = "right";
      model.extra.forEach((e, j) => { const lastPt = e.pts.filter((q) => visT.has(q.time)).slice(-1)[0]; if (!lastPt) return; const y = sc.y(lastPt.value); if (y < mainTop || y > mainBot) return; g.fillStyle = EXTRA_C[j % 2]; g.fillText(`${e.symbol} ${lastPt.value >= 0 ? "+" : ""}${lastPt.value.toFixed(2)}%`, plotW - 4, Math.min(mainBot - 2, y - 3 + j * 12)); });
      g.textAlign = "left";
    } else {
      if (chartType === "line" || chartType === "area") {
        const cl = S.map((k) => k.close);
        if (chartType === "area") { const gr = g.createLinearGradient(0, mainTop, 0, mainBot); gr.addColorStop(0, col.a + "66"); gr.addColorStop(1, col.a + "05"); g.fillStyle = gr; g.beginPath(); g.moveTo(xOf(Math.max(0, lo)), mainBot); for (let i = Math.max(0, lo); i <= hi; i++) g.lineTo(xOf(i), sc.y(cl[i])); g.lineTo(xOf(hi), mainBot); g.closePath(); g.fill(); }
        poly(cl, col.a, 2);
      } else {
        const kagiTh = chartType === "kagi" ? kagiThick(S) : [];
        let fpMax = 0;
        if (chartType === "footprint") {
          const tot: number[] = [];
          for (let i = Math.max(0, lo); i <= hi; i++) { const f = real?.cells.get(S[i].time) ?? footprintBins(S[i], 8); for (let j = 0; j < 8; j++) tot.push(f.buy[j] + f.sell[j]); }
          tot.sort((a, b) => a - b); fpMax = tot[Math.floor(tot.length * 0.9)] || 0; // 90th percentile, so a few huge bars do not flatten every other cell
        }
        for (let i = Math.max(0, lo); i <= hi; i++) {
          const k = S[i], x = Math.round(xOf(i)), up = k.close >= k.open, c = up ? col.up : col.down;
          g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 1;
          if (chartType === "footprint") {
            const rc = real?.cells.get(k.time);
            const fp = rc ?? footprintBins(k, 8), bh2 = (k.high - k.low) / 8, half = Math.max(2, bw / 2);
            g.fillStyle = col.up + "cc"; g.strokeStyle = col.up;
            if (bw < 9) { g.fillRect(x - 1, sc.y(k.high), 2, Math.max(1, sc.y(k.low) - sc.y(k.high))); continue; }
            for (let j = 0; j < 8; j++) {
              const yT = sc.y(k.low + bh2 * (j + 1)), hgt = Math.max(1, sc.y(k.low + bh2 * j) - yT - 1), sc2 = fpMax ? half / fpMax : 0;
              g.fillStyle = col.up + "bb"; g.fillRect(x - 0.5, yT, Math.min(half, Math.max(0.5, fp.buy[j] * sc2)), hgt);
              g.fillStyle = col.down + "bb"; const ws2 = Math.min(half, Math.max(0.5, fp.sell[j] * sc2)); g.fillRect(x + 0.5 - ws2, yT, ws2, hgt);
            }
            if (rc) { g.strokeStyle = col.text + "33"; g.strokeRect(x - half - 0.5, sc.y(k.high), half * 2 + 1, Math.max(1, sc.y(k.low) - sc.y(k.high))); }
            const yc = sc.y(k.close); g.strokeStyle = up ? col.up : col.down; g.lineWidth = 1; g.beginPath(); g.moveTo(x - 2, yc); g.lineTo(x + 2, yc); g.stroke();
            continue;
          }
          if (chartType === "bars") { g.beginPath(); g.moveTo(x + 0.5, sc.y(k.high)); g.lineTo(x + 0.5, sc.y(k.low)); g.moveTo(x - bw / 2, sc.y(k.open)); g.lineTo(x + 0.5, sc.y(k.open)); g.moveTo(x + 0.5, sc.y(k.close)); g.lineTo(x + bw / 2, sc.y(k.close)); g.stroke(); continue; }
          if (chartType === "kagi") {
            const th = kagiTh[i], yo2 = sc.y(k.open), yc2 = sc.y(k.close), xp = i > 0 ? Math.round(xOf(i - 1)) : x;
            g.strokeStyle = th ? col.up : col.down; g.lineWidth = th ? 3 : 1.2;
            g.beginPath(); g.moveTo(xp, yo2); g.lineTo(x, yo2); g.lineTo(x, yc2); g.stroke(); g.lineWidth = 1;
            continue;
          }
          if (chartType === "pnf") {
            const bx = Math.max(atr(candles, 14) * prm.pnfK, 1e-12), nb = Math.max(1, Math.round(Math.abs(k.close - k.open) / bx)), lo0 = Math.min(k.open, k.close), cw = Math.max(3, Math.floor(v.spacing * 0.9)), r = Math.max(1.5, cw / 2 - 1);
            g.lineWidth = 1.4;
            for (let j = 0; j < nb; j++) {
              const yT = sc.y(lo0 + (j + 1) * bx), yB = sc.y(lo0 + j * bx), cy = (yT + yB) / 2, hh = Math.max(2, Math.abs(yB - yT) / 2 - 1), rr = Math.min(r, hh);
              g.beginPath();
              if (up) { g.moveTo(x - rr, cy - hh); g.lineTo(x + rr, cy + hh); g.moveTo(x + rr, cy - hh); g.lineTo(x - rr, cy + hh); } else { g.ellipse(x, cy, rr, hh, 0, 0, Math.PI * 2); }
              g.stroke();
            }
            continue;
          }
          const yo = sc.y(k.open), yc = sc.y(k.close), top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yo - yc));
          if (chartType !== "renko" && chartType !== "linebreak") { g.beginPath(); g.moveTo(x + 0.5, sc.y(k.high)); g.lineTo(x + 0.5, sc.y(k.low)); g.stroke(); }
          const w = chartType === "renko" || chartType === "linebreak" ? Math.max(1, Math.floor(v.spacing * 0.92)) : bw;
          if (chartType === "hollow" && up) { g.fillStyle = col.bg; g.fillRect(x - w / 2, top, w, bh); g.strokeRect(x - w / 2 + 0.5, top + 0.5, Math.max(1, w - 1), Math.max(1, bh - 1)); }
          else g.fillRect(x - w / 2, top, w, bh);
        }
      }
      if (model.bbU && model.bbL) { poly(model.bbU, col.mute); poly(model.bbL, col.mute); }
      if (model.e20) poly(model.e20, col.a, 1.5); if (model.e50) poly(model.e50, col.b, 1.5); if (model.s200) poly(model.s200, col.c, 1.5); if (model.vw) poly(model.vw, "#b46bff", 1);
      if (model.dc) { poly(model.dc.upper, "#5aa9ff", 1); poly(model.dc.lower, "#5aa9ff", 1); poly(model.dc.mid, "#5aa9ff80", 1); }
      if (model.kc) { poly(model.kc.upper, "#e0a8ff", 1); poly(model.kc.lower, "#e0a8ff", 1); }
      if (model.ichi) {
        const ic = model.ichi;
        for (let i = Math.max(1, lo); i <= hi; i++) { const a0 = ic.spanA[i - 1], b0 = ic.spanB[i - 1], a1 = ic.spanA[i], b1 = ic.spanB[i]; if (![a0, b0, a1, b1].every(Number.isFinite)) continue; g.fillStyle = (a1 >= b1 ? col.up : col.down) + "22"; g.beginPath(); g.moveTo(xOf(i - 1), sc.y(a0)); g.lineTo(xOf(i), sc.y(a1)); g.lineTo(xOf(i), sc.y(b1)); g.lineTo(xOf(i - 1), sc.y(b0)); g.closePath(); g.fill(); }
        poly(ic.tenkan, "#ff6b6b", 1); poly(ic.kijun, "#4aa3ff", 1); poly(ic.spanA, col.up + "99", 1); poly(ic.spanB, col.down + "99", 1);
      }
      if (model.mt) poly(model.mt, "#ff6ec7", 2);
      if (model.hm) poly(model.hm, "#ffd24d", 1.5);
      if (model.ps) { g.fillStyle = col.mute; for (let i = Math.max(1, lo); i <= hi; i++) { const v = model.ps.sar[i]; if (!Number.isFinite(v)) continue; g.fillStyle = model.ps.dir[i] === 1 ? col.up : col.down; g.beginPath(); g.arc(xOf(i), sc.y(v), 2, 0, 6.3); g.fill(); } }
      if (model.st) { for (let i = Math.max(1, lo); i <= hi; i++) { const a = model.st.line[i - 1], b = model.st.line[i]; if (!Number.isFinite(a) || !Number.isFinite(b) || model.st.dir[i] !== model.st.dir[i - 1]) continue; g.strokeStyle = model.st.dir[i] === 1 ? col.up : col.down; g.lineWidth = 2; g.beginPath(); g.moveTo(xOf(i - 1), sc.y(a)); g.lineTo(xOf(i), sc.y(b)); g.stroke(); } }
      if (ind.sessions && !model.cmp) { for (const lv of sessionLevels(candles)) { const y = sc.y(lv.price); if (y < mainTop - 2 || y > mainBot + 2) continue; g.strokeStyle = lv.label === "DO" ? col.a : lv.label.startsWith("PW") ? "#b46bff" : lv.label === "PDC" ? col.mute : lv.label === "PDH" ? col.up : col.down; g.setLineDash([8, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]); g.fillStyle = g.strokeStyle; g.font = "10px monospace"; g.textAlign = "left"; g.fillText(`${lv.label} ${fmtPrice(lv.price)}`, 4, y - 3); } }
      if (ind.patterns && !model.cmp && (chartType === "candles" || chartType === "bars" || chartType === "hollow")) { g.font = "10px monospace"; g.textAlign = "center"; for (const q of candlePatterns(S, Math.max(0, lo), hi)) { const k = S[q.i], x = xOf(q.i); g.fillStyle = q.bias === "bull" ? col.up : q.bias === "bear" ? col.down : col.mute; if (q.bias === "bull") g.fillText("\u25B2 " + q.label, x, sc.y(k.low) + 14); else g.fillText(q.label + (q.bias === "bear" ? " \u25BC" : ""), x, sc.y(k.high) - 6); } }
      if (vpData && (chartType === "candles" || chartType === "bars" || chartType === "hollow")) {
        const mk = chartType, code: Record<string, string> = { "va-reject": "VR", "va-retest": "RT", "lvn-reject": "LV" }; void mk;
        const lastDay = Math.max(...vpData.levels.keys());
        for (const [day, L] of vpData.levels) {
          const r = vpData.ranges.get(day); if (!r) continue; const x0 = xOf(r[0] - 0.5), x1 = xOf(r[1] + 0.5); if (x1 < 0 || x0 > plotW) continue;
          const xa = Math.max(0, x0), xb = Math.min(plotW, x1);
          for (const z of L.lvn) { const yT = sc.y(z.hi), yB = sc.y(z.lo); g.fillStyle = col.down + "18"; g.fillRect(xa, yT, xb - xa, yB - yT); }
          g.lineWidth = 1.5; g.strokeStyle = col.a; g.setLineDash([]); g.beginPath(); g.moveTo(xa, sc.y(L.poc)); g.lineTo(xb, sc.y(L.poc)); g.stroke();
          g.lineWidth = 1; g.strokeStyle = "#5aa9ff"; g.setLineDash([5, 3]); for (const v of [L.vah, L.val]) { g.beginPath(); g.moveTo(xa, sc.y(v)); g.lineTo(xb, sc.y(v)); g.stroke(); } g.setLineDash([]);
          for (const v of L.hvn) { g.strokeStyle = col.a + "66"; g.setLineDash([1, 4]); g.beginPath(); g.moveTo(xa, sc.y(v)); g.lineTo(xb, sc.y(v)); g.stroke(); g.setLineDash([]); }
          if (day === lastDay) { g.font = "10px monospace"; g.textAlign = "left"; g.fillStyle = col.a; g.fillText(`POC ${fmtPrice(L.poc)}`, xa + 3, sc.y(L.poc) - 3); g.fillStyle = "#5aa9ff"; g.fillText(`VAH ${fmtPrice(L.vah)}`, xa + 3, sc.y(L.vah) - 3); g.fillText(`VAL ${fmtPrice(L.val)}`, xa + 3, sc.y(L.val) + 11); }
        }
        const vis = vpData.trades.filter((t) => t.i >= lo && t.i <= hi), recent = new Set(vpData.trades.slice(-3));
        g.font = "10px monospace"; g.textAlign = "center";
        for (const t of vis) {
          const x = xOf(t.i), long = t.side === "long", c0 = long ? col.up : col.down;
          g.fillStyle = c0; g.fillText((long ? "\u25B2 " : "\u25BC ") + code[t.kind], x, long ? sc.y(S[t.i].low) + 24 : sc.y(S[t.i].high) - 16);
          if (!recent.has(t)) continue;
          const xe = Math.min(plotW, xOf(Math.min(t.exitI + 1, candles.length + 3))), yE = sc.y(t.entry), yS = sc.y(t.stop), y1 = sc.y(t.t1), y2 = sc.y(t.t2);
          g.fillStyle = col.down + "22"; g.fillRect(x, Math.min(yE, yS), xe - x, Math.abs(yS - yE)); g.fillStyle = col.up + "22"; g.fillRect(x, Math.min(yE, y1), xe - x, Math.abs(y1 - yE));
          g.setLineDash([4, 3]); g.lineWidth = 1; g.strokeStyle = col.down; g.beginPath(); g.moveTo(x, yS); g.lineTo(xe, yS); g.stroke(); g.strokeStyle = col.up; for (const y of [y1, y2]) { g.beginPath(); g.moveTo(x, y); g.lineTo(xe, y); g.stroke(); } g.setLineDash([]); g.strokeStyle = col.a; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, yE); g.lineTo(xe, yE); g.stroke();
          g.textAlign = "left"; g.fillStyle = col.a; g.fillText(`E ${fmtPrice(t.entry)}`, xe + 2, yE + 3); g.fillStyle = col.down; g.fillText(`SL ${fmtPrice(t.stop)}`, xe + 2, yS + 3); g.fillStyle = col.up; g.fillText(`T1 ${fmtPrice(t.t1)} (${t.rr1.toFixed(1)}R)`, xe + 2, y1 + 3); g.fillText(`T2 ${fmtPrice(t.t2)}`, xe + 2, y2 + 3); g.textAlign = "center";
        }
        g.textAlign = "left";
      }
      if (ind.pivots) { const pv = pivotsFn(S, lo, hi); if (pv) for (const [k, val] of Object.entries(pv)) { const y = sc.y(val); g.strokeStyle = k === "p" ? col.a : k.startsWith("r") ? col.up + "99" : col.down + "99"; g.setLineDash([2, 4]); g.lineWidth = 1; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]); g.fillStyle = col.text; g.textAlign = "left"; g.fillText(k.toUpperCase(), 4, y - 6); } }
    }

    // events pinned to the bars: funding times and headlines this pair actually has
    if (ind.events && !model.cmp) {
      const fromSec = S[Math.max(0, lo)].time, toSec = S[Math.min(n - 1, hi)].time + step;
      const evs = chartEvents(feed, symbol, fromSec, toSec);
      const times = S.map((k) => k.time), used = new Set<number>();
      g.font = "9px monospace"; g.textAlign = "center";
      for (const e of evs) {
        const i = Math.round(timeToIndex(times, e.time, step));
        if (!Number.isFinite(i) || i < lo || i > hi) continue;
        const x = Math.round(xOf(i)), colr = e.kind === "funding" ? col.a : e.kind === "announcement" ? "#19e3c8" : col.text;
        if (used.has(x)) continue; // one marker per column keeps the axis readable
        used.add(x);
        g.fillStyle = colr; g.beginPath(); g.moveTo(x, mainTop); g.lineTo(x - 3, mainTop + 5); g.lineTo(x + 3, mainTop + 5); g.closePath(); g.fill();
        g.fillText(EVENT_CODE[e.kind], x, mainTop + 15);
      }
      g.textAlign = "left";
    }
    // drawings
    if (!model.cmp) {
      const toXY = (q: Pt) => ({ x: xOf(timeToIndex(times, q.t, step)), y: sc.y(q.p) });
      const far = plotW + 40;
      const line = (x1: number, y1: number, x2: number, y2: number) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
      const ray = (P: { x: number; y: number }, Q: { x: number; y: number }) => { const e = extendTo(P.x, P.y, Q.x, Q.y, Q.x >= P.x ? far : -40); if (e) line(P.x, P.y, e[0], e[1]); else line(P.x, P.y, Q.x, Q.y); };
      const renderD = (d: Drawing, sel: boolean) => {
        const A = toXY(d.a), B = toXY(d.b), C = d.c ? toXY(d.c) : B;
        g.strokeStyle = d.color; g.fillStyle = d.color; g.lineWidth = (d.w ?? 1.5) + (sel ? 1 : 0); g.setLineDash(d.dash ? [6, 4] : []); g.textAlign = "left";
        if (d.kind === "hline") { line(0, A.y, plotW, A.y); tag(g, plotW, A.y, fmtPrice(d.a.p), d.color, col.bg); }
        else if (d.kind === "trend") { line(A.x, A.y, B.x, B.y); }
        else if (d.kind === "alert") {
          const t0 = timeToIndex(times, d.a.t, step); let hitAt = -1; for (let i = Math.max(0, Math.ceil(t0) + 1); i < S.length; i++) if (S[i].low <= d.a.p && S[i].high >= d.a.p) { hitAt = i; break; }
          g.setLineDash([6, 4]); line(0, A.y, plotW, A.y); g.setLineDash([]); tag(g, plotW, A.y, (hitAt >= 0 ? "TOUCHED " : "ALERT ") + fmtPrice(d.a.p), hitAt >= 0 ? col.up : d.color, col.bg);
        }
        else if (d.kind === "avwap") {
          const i0 = Math.max(0, Math.round(timeToIndex(times, d.a.t, step))); const av = anchoredVwap(S, i0);
          g.strokeStyle = "#c77dff"; g.fillStyle = "#c77dff"; g.lineWidth = sel ? 3.5 : 2.5; g.beginPath(); let on = false; for (let i = Math.max(i0, lo); i <= hi; i++) { if (!Number.isFinite(av[i])) continue; const x = xOf(i), y = sc.y(av[i]); if (!on) { g.moveTo(x, y); on = true; } else g.lineTo(x, y); } g.stroke();
          g.fillText("AVWAP", A.x + 5, A.y - 7); g.beginPath(); g.arc(A.x, A.y, 3, 0, 6.3); g.fill();
        }
        else if (d.kind === "vline") { line(A.x, 0, A.x, MAIN_H); tag(g, A.x, MAIN_H - 10, fmtFull(d.a.t), d.color, col.bg, true); }
        else if (d.kind === "vpr") {
          const i0 = Math.max(0, Math.round(Math.min(timeToIndex(times, d.a.t, step), timeToIndex(times, d.b.t, step)))), i1 = Math.min(S.length - 1, Math.round(Math.max(timeToIndex(times, d.a.t, step), timeToIndex(times, d.b.t, step))));
          const vp = i1 > i0 ? volumeProfile(S, i0, i1, 32) : null, xa = Math.min(A.x, B.x), xb = Math.max(A.x, B.x);
          g.globalAlpha = 0.07; g.fillRect(xa, 0, xb - xa, MAIN_H); g.globalAlpha = 1; line(xa, 0, xa, MAIN_H); line(xb, 0, xb, MAIN_H);
          if (vp) {
            const mx = Math.max(...vp.total) || 1, bh = (vp.hi - vp.lo) / vp.total.length, st = profileStats(vp);
            vp.total.forEach((t, j) => { const y1 = sc.y(vp.lo + bh * (j + 1)), y0 = sc.y(vp.lo + bh * j), w = (t / mx) * (xb - xa) * 0.6; g.globalAlpha = 0.35; g.fillRect(xa, y1 + 0.5, w, Math.max(1, y0 - y1 - 1)); g.globalAlpha = 1; });
            g.setLineDash([4, 3]); line(xa, sc.y(st.poc), xb, sc.y(st.poc)); g.setLineDash([2, 4]); line(xa, sc.y(st.vah), xb, sc.y(st.vah)); line(xa, sc.y(st.val), xb, sc.y(st.val)); g.setLineDash([]);
            g.font = "10px monospace"; g.fillText(`POC ${fmtPrice(st.poc)}`, xa + 4, sc.y(st.poc) - 3); g.fillText(`VAH ${fmtPrice(st.vah)}`, xa + 4, sc.y(st.vah) - 3); g.fillText(`VAL ${fmtPrice(st.val)}`, xa + 4, sc.y(st.val) + 11);
          }
        }
        else if (d.kind === "ellipse") { g.globalAlpha = 0.1; g.beginPath(); g.ellipse((A.x + B.x) / 2, (A.y + B.y) / 2, Math.abs(B.x - A.x) / 2 || 1, Math.abs(B.y - A.y) / 2 || 1, 0, 0, 6.2832); g.fill(); g.globalAlpha = 1; g.stroke(); }
        else if (d.kind === "long" || d.kind === "short") {
          const stopP = (d.c ?? d.b).p, tgtP = d.b.p, x0 = Math.min(A.x, B.x), w = Math.max(40, Math.abs(B.x - A.x)), yE = A.y, yT = sc.y(tgtP), yS = sc.y(stopP);
          const st = positionStats(d.kind, d.a.p, tgtP, stopP);
          g.fillStyle = col.up + "26"; g.fillRect(x0, Math.min(yE, yT), w, Math.abs(yT - yE)); g.fillStyle = col.down + "26"; g.fillRect(x0, Math.min(yE, yS), w, Math.abs(yS - yE));
          g.strokeStyle = col.up; g.strokeRect(x0, Math.min(yE, yT), w, Math.abs(yT - yE)); g.strokeStyle = col.down; g.strokeRect(x0, Math.min(yE, yS), w, Math.abs(yS - yE));
          g.strokeStyle = d.color; line(x0, yE, x0 + w, yE);
          const lab = st ? `${d.kind === "long" ? "LONG" : "SHORT"}  R:R ${st.rr.toFixed(2)}  +${st.rewardPct.toFixed(2)}% / -${st.riskPct.toFixed(2)}%` : `${d.kind === "long" ? "LONG" : "SHORT"}  (set target and stop on the correct sides of entry)`;
          tag(g, x0 + w, Math.min(yE, yT, yS) - 10, lab, st ? col.up : col.down, col.bg, true);
        }
        else if (d.kind === "ray") { ray(A, B); }
        else if (d.kind === "arrow") { line(A.x, A.y, B.x, B.y); const ang = Math.atan2(B.y - A.y, B.x - A.x); g.beginPath(); g.moveTo(B.x, B.y); g.lineTo(B.x - 11 * Math.cos(ang - 0.4), B.y - 11 * Math.sin(ang - 0.4)); g.lineTo(B.x - 11 * Math.cos(ang + 0.4), B.y - 11 * Math.sin(ang + 0.4)); g.closePath(); g.fill(); }
        else if (d.kind === "text") { g.font = "bold 12px ui-monospace, Menlo, Consolas, monospace"; g.fillText(d.text || "Note", A.x + 6, A.y - 6); g.font = "11px ui-monospace, Menlo, Consolas, monospace"; g.beginPath(); g.arc(A.x, A.y, 3, 0, 6.3); g.fill(); }
        else if (d.kind === "rect") { g.globalAlpha = 0.12; g.fillRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y)); g.globalAlpha = 1; g.strokeRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y)); }
        else if (d.kind === "range") {
          const r = measure(d.a, d.b, step), up = r.dp >= 0; g.fillStyle = (up ? col.up : col.down) + "22"; g.fillRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y));
          g.strokeStyle = up ? col.up : col.down; g.strokeRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y));
          tag(g, Math.max(A.x, B.x), Math.min(A.y, B.y) - 10, `${r.dp >= 0 ? "+" : ""}${fmtPrice(r.dp)} (${r.pct >= 0 ? "+" : ""}${r.pct.toFixed(2)}%)`, up ? col.up : col.down, col.bg, true);
        }
        else if (d.kind === "channel") {
          const off = C.y - (Math.abs(B.x - A.x) < 1e-6 ? A.y : A.y + ((C.x - A.x) / (B.x - A.x)) * (B.y - A.y));
          g.globalAlpha = 0.1; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.lineTo(B.x, B.y + off); g.lineTo(A.x, A.y + off); g.closePath(); g.fill(); g.globalAlpha = 1;
          line(A.x, A.y, B.x, B.y); line(A.x, A.y + off, B.x, B.y + off);
          g.setLineDash([4, 4]); line(A.x, A.y + off / 2, B.x, B.y + off / 2); g.setLineDash([]);
        }
        else if (d.kind === "pitchfork") {
          const M = { x: (B.x + C.x) / 2, y: (B.y + C.y) / 2 }, dx = M.x - A.x, dy = M.y - A.y;
          const proj = (P: { x: number; y: number }) => { const t = dx > 0 ? (far - P.x) / dx : 1; return { x: P.x + dx * t, y: P.y + dy * t }; };
          for (const P of [A, B, C]) { const E = proj(P); line(P.x, P.y, E.x, E.y); }
          g.setLineDash([3, 4]); line(B.x, B.y, C.x, C.y); g.setLineDash([]);
        }
        else if (d.kind === "fib" || d.kind === "fibext") {
          const lv = d.kind === "fib" ? fibPrices(d.a.p, d.b.p) : fibExtPrices(d.a.p, d.b.p, (d.c ?? d.b).p);
          const x0 = d.kind === "fib" ? Math.min(A.x, B.x) : C.x;
          for (const f of lv) { const y = sc.y(f.price); g.globalAlpha = 0.9; line(x0, y, plotW, y); g.globalAlpha = 1; g.fillText(`${(f.level * 100).toFixed(1)}%  ${fmtPrice(f.price)}`, x0 + 4, y - 7); }
          if (d.kind === "fibext") { g.setLineDash([3, 4]); line(A.x, A.y, B.x, B.y); line(B.x, B.y, C.x, C.y); g.setLineDash([]); }
        }
        if (sel) { dot(g, A.x, A.y, B.x, B.y); if (d.c) dot(g, C.x, C.y, C.x, C.y); }
      };
      for (const d of drawings) renderD(d, d.id === selected);
      // Marks derived from the paper book and the live alert rules: a fill sits where it happened, an open
      // position draws its entry, and a live price rule draws its level until it fires.
      if (marks) {
        g.font = "9px monospace"; g.textAlign = "left";
        for (const fm of marks.fills) {
          const x = Math.round(xOf(timeToIndex(times, Math.round(fm.time / 1000), step)));
          const y = sc.y(fm.price);
          if (!Number.isFinite(x) || !Number.isFinite(y) || x < -20 || x > plotW + 20) continue;
          g.fillStyle = fm.side === "buy" ? col.up : col.down;
          g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x - 4, y + 2); g.lineTo(x + 4, y + 2); g.closePath(); g.fill();
          g.fillText(`${fm.side === "buy" ? "BUY" : "SELL"} ${fm.qty} @ ${fmtPrice(fm.price)}`, Math.min(x + 6, plotW - 130), y - 8);
        }
        for (const lv of marks.levels) {
          const y = sc.y(lv.price);
          if (!(y > 0 && y < MAIN_H)) continue;
          const c = lv.tone === "alert" ? col.a : lv.tone === "liq" ? col.down : col.up;
          g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 1;
          g.setLineDash([5, 4]); line(0, y, plotW, y); g.setLineDash([]);
          tag(g, plotW, y, lv.label, c, col.bg);
        }
        g.textAlign = "left";
      }
      const pend = pending.current, m = mouse.current;
      if (tool && tool !== "measure" && pend && m) {
        const mp: Pt = { t: indexToTime(times, idxAt(m.x), step), p: sc.p(m.y) }, need = POINTS[tool as DrawKind];
        g.globalAlpha = 0.75; renderD({ id: "preview", kind: tool as DrawKind, a: pend, b: mid.current ?? mp, c: need === 3 ? (mid.current ? mp : undefined) : undefined, text: label, color: DRAW_COLORS[0] }, false); g.globalAlpha = 1;
      }
      const ms = measureRef.current ?? (tool === "measure" && pend && m ? { a: pend, b: { t: indexToTime(times, idxAt(m.x), step), p: sc.p(m.y) } } : null);
      if (ms) {
        const A = toXY(ms.a), B = toXY(ms.b), r = measure(ms.a, ms.b, step), up = r.dp >= 0;
        g.fillStyle = (up ? col.up : col.down) + "22"; g.fillRect(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.abs(B.x - A.x), Math.abs(B.y - A.y));
        g.strokeStyle = up ? col.up : col.down; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke(); g.setLineDash([]);
        const txt = `${r.dp >= 0 ? "+" : ""}${fmtPrice(r.dp)} (${r.pct >= 0 ? "+" : ""}${r.pct.toFixed(2)}%)  ${r.bars} bars`;
        tag(g, Math.min(plotW - 4, Math.max(A.x, B.x)), (A.y + B.y) / 2, txt, up ? col.up : col.down, col.bg, true);
      }
    }

    // last price line
    const last = S[n - 1];
    if (!model.cmp && last) { const y = sc.y(last.close); if (y > 0 && y < mainBot) { g.strokeStyle = last.close >= last.open ? col.up : col.down; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]); } }
    g.restore();
    if (!model.cmp && last) { const y = sc.y(last.close); if (y > 0 && y < mainBot) tag(g, plotW, y, fmtPrice(last.close), last.close >= last.open ? col.up : col.down, "#000", false, true); }

    // start-of-history marker and loading note
    g.textAlign = "left";
    if (reachedStart) { const x = xOf(0) - v.spacing / 2; if (x > 0 && x < plotW) { g.strokeStyle = col.a; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, MAIN_H); g.stroke(); g.setLineDash([]); g.fillStyle = col.a; g.fillText("First candle " + fmtFull(S[0].time), Math.min(x + 6, plotW - 230), 14); } }
    else if (loadingOlder) { g.fillStyle = col.a; g.fillText("Loading older candles...", 10, MAIN_H - 14); }

    // sub panes (generic): each has a label, lines, optional histogram and guide levels
    let top = MAIN_H;
    type Pane = { label: string; lines: { a: ArrayLike<number>; color: string; w?: number }[]; hist?: { a: ArrayLike<number>; signed: boolean }; levels?: number[]; fixed?: [number, number] };
    const panes: Pane[] = [];
    if (model.rsi) panes.push({ label: `RSI ${prm.rsi}`, lines: [{ a: model.rsi, color: col.a, w: 1.5 }], levels: [30, 70], fixed: [0, 100] });
    if (model.macd) panes.push({ label: `MACD ${prm.macdF}/${prm.macdS}/${prm.macdG}`, lines: [{ a: model.macd.line, color: col.a, w: 1.3 }, { a: model.macd.signal, color: col.b }], hist: { a: model.macd.hist, signed: true }, levels: [0] });
    if (model.atr) panes.push({ label: `ATR ${prm.atrN}`, lines: [{ a: model.atr, color: col.a, w: 1.5 }] });
    if (model.stoch) panes.push({ label: `Stochastic ${prm.stochN},3,3`, lines: [{ a: model.stoch.k, color: col.a, w: 1.3 }, { a: model.stoch.d, color: col.b }], levels: [20, 80], fixed: [0, 100] });
    if (model.obv) panes.push({ label: "OBV", lines: [{ a: model.obv, color: col.a, w: 1.5 }] });
    if (model.adx) panes.push({ label: `ADX ${prm.adxN} (+DI green, -DI red)`, lines: [{ a: model.adx.adx, color: col.a, w: 1.5 }, { a: model.adx.pdi, color: col.up }, { a: model.adx.mdi, color: col.down }], levels: [25], fixed: [0, 60] });
    if (model.cci) panes.push({ label: `CCI ${prm.cciN}`, lines: [{ a: model.cci, color: col.a, w: 1.3 }], levels: [-100, 0, 100] });
    if (model.willr) panes.push({ label: `Williams %R ${prm.wrN}`, lines: [{ a: model.willr, color: col.a, w: 1.3 }], levels: [-80, -20], fixed: [-100, 0] });
    if (model.mfi) panes.push({ label: `MFI ${prm.mfiN}`, lines: [{ a: model.mfi, color: col.a, w: 1.3 }], levels: [20, 80], fixed: [0, 100] });
    if (model.roc) panes.push({ label: `ROC ${prm.rocN} (%)`, lines: [{ a: model.roc, color: col.a, w: 1.3 }], levels: [0] });
    if (model.srsi) panes.push({ label: "Stoch RSI 14,3,3", lines: [{ a: model.srsi.k, color: col.a, w: 1.3 }, { a: model.srsi.d, color: col.b }], levels: [20, 80], fixed: [0, 100] });
    if (model.cmf) panes.push({ label: `CMF ${prm.cmfN}`, lines: [{ a: model.cmf, color: col.a, w: 1.3 }], levels: [0] });
    for (const pn of panes) {
      let mn = Infinity, mx = -Infinity;
      const all = [...pn.lines.map((l) => l.a), ...(pn.hist ? [pn.hist.a] : [])];
      for (const arr of all) for (let i = Math.max(0, lo); i <= Math.min(n - 1, hi); i++) { const v = arr[i]; if (Number.isFinite(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); } }
      if (pn.fixed) [mn, mx] = pn.fixed; else if (pn.hist) { const m = Math.max(Math.abs(mn), Math.abs(mx)) * 1.1 || 1; mn = -m; mx = m; } else if (!Number.isFinite(mn)) { mn = 0; mx = 1; } else { const d = (mx - mn || Math.abs(mx) * 0.02 || 1) * 0.08; mn -= d; mx += d; }
      const s2 = makeScale(mn, mx, top + 6, SUB_H - 12, false);
      g.strokeStyle = col.border; g.beginPath(); g.moveTo(0, top + 0.5); g.lineTo(W, top + 0.5); g.stroke();
      g.fillStyle = col.mute; g.textAlign = "left"; g.fillText(pn.label, 6, top + 12);
      const ticks2 = pn.levels ?? niceTicks(mn, mx, 3);
      for (const t of ticks2) { const y = Math.round(s2.y(t)) + 0.5; g.fillStyle = col.text; g.textAlign = "left"; g.fillText(Math.abs(t) >= 1000 ? fmtVol(t) : Math.abs(t) < 10 ? t.toFixed(2) : t.toFixed(0), plotW + 6, y); g.strokeStyle = col.grid; g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); }
      g.save(); g.beginPath(); g.rect(0, top, plotW, SUB_H); g.clip();
      if (pn.hist) for (let i = Math.max(0, lo); i <= hi; i++) { const h = pn.hist.a[i]; if (!Number.isFinite(h)) continue; g.fillStyle = (h >= 0 ? col.up : col.down) + "99"; g.fillRect(Math.round(xOf(i) - bw / 2), Math.min(s2.y(0), s2.y(h)), bw, Math.max(1, Math.abs(s2.y(h) - s2.y(0)))); }
      for (const l of pn.lines) poly(l.a, l.color, l.w ?? 1, s2.y);
      g.restore();
      top += SUB_H;
    }

    // crosshair (the candle under the pointer was settled in the header layout above)
    const m = hov;
    if (m && m.x >= 0 && m.x <= plotW && m.y >= 0 && m.y <= height - TIME_H) {
      const x = Math.round(xOf(li)) + 0.5;
      g.strokeStyle = col.mute; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, height - TIME_H); g.moveTo(0, m.y + 0.5); g.lineTo(plotW, m.y + 0.5); g.stroke(); g.setLineDash([]);
      if (m.y < MAIN_H) tag(g, plotW, m.y, model.cmp ? sc.p(m.y).toFixed(2) + "%" : fmtPrice(sc.p(m.y)), col.a, "#000", false, true);
      g.fillStyle = col.a; const lab = fmtFull(S[li].time), tw = g.measureText(lab).width + 12; g.fillRect(Math.max(0, Math.min(plotW - tw, x - tw / 2)), height - TIME_H + 1, tw, TIME_H - 2); g.fillStyle = "#000"; g.textAlign = "center"; g.fillText(lab, Math.max(tw / 2, Math.min(plotW - tw / 2, x)), height - TIME_H / 2);
    }
    if (!m && ext.current !== null) { const xi = Math.round(xOf(timeToIndex(times, ext.current, step))) + 0.5; if (xi >= 0 && xi <= plotW) { g.strokeStyle = col.mute; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(xi, 0); g.lineTo(xi, height - TIME_H); g.stroke(); g.setLineDash([]); } }
    if (replayT !== null && candles.length) {
      const last = candles[candles.length - 1];
      const closed = vpData ? vpData.trades.filter((t) => t.outcome !== "open") : [];
      const hits = closed.filter((t) => t.outcome === "t1").length;
      const stamp = fmtDateTime(last.time * 1000);
      const label = `REPLAY ${stamp}${vpData ? ` · ${closed.length} VP setups closed · ${hits} hit T1` : ""}`;
      g.font = "10px monospace"; g.textAlign = "center";
      const bwid = g.measureText(label).width + 16;
      g.fillStyle = col.a; g.fillRect(plotW - bwid - 6, headH + 6, bwid, 16);
      g.fillStyle = "#000"; g.fillText(label, plotW - 6 - bwid / 2, headH + 17);
      g.textAlign = "left";
    }
    if (k && headRows) {
      g.font = "11px ui-monospace, Menlo, Consolas, monospace"; g.textAlign = "left";
      let y = HEAD_PAD + HEAD_ROW / 2;
      for (let i = 0; i < headRows; i++) {
        const first = i < head1.rows.length;
        const row = first ? head1.rows[i] : head2.rows[i - head1.rows.length];
        g.fillStyle = col.bg + "cc"; g.fillRect(4, y - HEAD_ROW / 2, Math.min(plotW - 6, textW(row) + 8), HEAD_ROW - 1);
        g.fillStyle = first ? (chg >= 0 ? col.up : col.down) : col.mute;
        g.fillText(row, 8, y);
        y += HEAD_ROW;
      }
    }
  };

  // ---------- interaction ----------
  const pos = (e: { clientX: number; clientY: number }) => { const r = cv.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const mainScaleNow = () => {
    const { lo, hi } = geom();
    const rng = chartType === "line" || chartType === "area" ? lineRange(model.series, lo, hi) : priceRange(model.series, lo, hi);
    return rng ? makeScale(applyPz(rng).min, applyPz(rng).max, 8, MAIN_H - 12, log) : null;
  };
  const anchor = (x: number, y: number): Pt | null => {
    const sc = mainScaleNow(); if (!sc || model.series.length === 0) return null;
    const pt0: Pt = { t: Math.round(indexToTime(times, idxAt(x), step)), p: sc.p(y) };
    if (!magnet) return pt0;
    const k = model.series[Math.round(idxAt(x))]; if (!k) return pt0;
    let best = pt0.p, bd = 16; for (const v of [k.open, k.high, k.low, k.close]) { const d = Math.abs(sc.y(v) - y); if (d < bd) { bd = d; best = v; } }
    return { t: k.time, p: best };
  };
  const pushHist = () => { undoSt.current.push(drawings); if (undoSt.current.length > 50) undoSt.current.shift(); redoSt.current = []; };
  const undo = () => { const prev = undoSt.current.pop(); if (!prev) return; redoSt.current.push(drawings); setDrawings(prev); saveDrawings(symbol, prev); setSelected(null); request(); };
  const redo = () => { const nx = redoSt.current.pop(); if (!nx) return; undoSt.current.push(drawings); setDrawings(nx); saveDrawings(symbol, nx); setSelected(null); request(); };
  const duplicate = () => { const sd = drawings.find((d) => d.id === selected); if (!sd) return; pushHist(); const sc = mainScaleNow(); const off = (q: Pt): Pt => (sc ? { t: q.t + step * 4, p: sc.p(sc.y(q.p) + 14) } : q); const d: Drawing = { ...sd, id: String(Date.now()) + Math.random().toString(36).slice(2, 6), a: off(sd.a), b: POINTS[sd.kind] === 1 ? off(sd.a) : off(sd.b), ...(sd.c ? { c: off(sd.c) } : {}) }; const next = [...drawings, d]; setDrawings(next); saveDrawings(symbol, next); setSelected(d.id); };
  const addDrawing = (kind: DrawKind, a: Pt, b: Pt, c?: Pt) => { const d: Drawing = { id: String(Date.now()) + Math.random().toString(36).slice(2, 6), kind, a, b, ...(c ? { c } : {}), ...(kind === "text" ? { text: label.slice(0, 80) || "Note" } : {}), color: DRAW_COLORS[0] }; pushHist(); const next = [...drawings, d]; setDrawings(next); saveDrawings(symbol, next); setSelected(d.id); };
  const hit = (x: number, y: number): string | null => {
    const sc = mainScaleNow(); if (!sc) return null;
    const { plotW } = geom(), far = plotW + 40;
    let best: [number, string] | null = null;
    for (const d of drawings) {
      const P = (q: Pt) => ({ x: xOf(timeToIndex(times, q.t, step)), y: sc.y(q.p) });
      const A = P(d.a), B = P(d.b), C = d.c ? P(d.c) : B;
      const segs: number[][] = [];
      const rayTo = (p1: { x: number; y: number }, p2: { x: number; y: number }) => { const e = extendTo(p1.x, p1.y, p2.x, p2.y, p2.x >= p1.x ? far : -40); segs.push([p1.x, p1.y, e ? e[0] : p2.x, e ? e[1] : p2.y]); };
      if (d.kind === "hline" || d.kind === "alert") segs.push([0, A.y, plotW, A.y]);
      else if (d.kind === "avwap") segs.push([A.x - 4, A.y, A.x + 40, A.y]);
      else if (d.kind === "vline") segs.push([A.x, 0, A.x, MAIN_H]);
      else if (d.kind === "vpr") segs.push([A.x, 0, A.x, MAIN_H], [B.x, 0, B.x, MAIN_H]);
      else if (d.kind === "long" || d.kind === "short") { const x0 = Math.min(A.x, B.x), w = Math.max(40, Math.abs(B.x - A.x)), yT = sc.y(d.b.p), yS = sc.y((d.c ?? d.b).p); segs.push([x0, yT, x0 + w, yT], [x0, yS, x0 + w, yS], [x0, A.y, x0 + w, A.y], [x0, yT, x0, yS], [x0 + w, yT, x0 + w, yS]); }
      else if (d.kind === "trend" || d.kind === "arrow") segs.push([A.x, A.y, B.x, B.y]);
      else if (d.kind === "ray") rayTo(A, B);
      else if (d.kind === "text") segs.push([A.x - 4, A.y, A.x + 12 + 7 * (d.text?.length ?? 4), A.y]);
      else if (d.kind === "rect" || d.kind === "range" || d.kind === "ellipse") segs.push([A.x, A.y, B.x, A.y], [B.x, A.y, B.x, B.y], [B.x, B.y, A.x, B.y], [A.x, B.y, A.x, A.y]);
      else if (d.kind === "channel") { const off = C.y - (Math.abs(B.x - A.x) < 1e-6 ? A.y : A.y + ((C.x - A.x) / (B.x - A.x)) * (B.y - A.y)); segs.push([A.x, A.y, B.x, B.y], [A.x, A.y + off, B.x, B.y + off]); }
      else if (d.kind === "pitchfork") { const M = { x: (B.x + C.x) / 2, y: (B.y + C.y) / 2 }; for (const q of [A, B, C]) rayTo(q, { x: q.x + (M.x - A.x), y: q.y + (M.y - A.y) }); }
      else { const lv = d.kind === "fib" ? fibPrices(d.a.p, d.b.p) : fibExtPrices(d.a.p, d.b.p, (d.c ?? d.b).p); const x0 = d.kind === "fib" ? Math.min(A.x, B.x) : C.x; for (const f of lv) segs.push([x0, sc.y(f.price), plotW, sc.y(f.price)]); }
      const dist = Math.min(...segs.map((q) => distToSegment(x, y, q[0], q[1], q[2], q[3])));
      if (dist < 7 && (!best || dist < best[0])) best = [dist, d.id];
    }
    return best ? best[1] : null;
  };

  const onDown = (e: React.PointerEvent) => {
    const m = pos(e); try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* synthetic or finished pointer */ }
    const { plotW } = geom();
    pts.current.set(e.pointerId, m);
    if (pts.current.size === 2) { const [p1, p2] = [...pts.current.values()]; pinch.current = { d0: Math.max(10, Math.hypot(p1.x - p2.x, p1.y - p2.y)), sp0: view.current.spacing, mx: (p1.x + p2.x) / 2, my: (p1.y + p2.y) / 2, shift0: pz.current.shift }; drag.current = null; return; }
    if (m.x > plotW) { if (m.y < MAIN_H) axisDrag.current = { y: m.y, zoom: pz.current.zoom }; return; }
    if (tool && !model.cmp && m.y < MAIN_H) {
      const a = anchor(m.x, m.y); if (!a) return;
      const need = tool === "measure" ? 2 : POINTS[tool];
      if (need === 1) { addDrawing(tool as DrawKind, a, a); setTool(null); return; }
      if (!pending.current) { pending.current = a; mid.current = null; measureRef.current = null; request(); return; }
      if (tool === "measure") { measureRef.current = { a: pending.current, b: a }; pending.current = null; request(); return; }
      const sc0 = mainScaleNow(), prev = mid.current ?? pending.current;
      const apart = sc0 ? Math.hypot(xOf(timeToIndex(times, prev.t, step)) - m.x, sc0.y(prev.p) - m.y) > 4 : false;
      if (!apart) return; // wait for a real next click
      if (need === 3 && !mid.current) { mid.current = a; request(); return; }
      if (need === 3) addDrawing(tool as DrawKind, pending.current, mid.current as Pt, a); else addDrawing(tool as DrawKind, pending.current, a);
      pending.current = null; mid.current = null; setTool(null); return;
    }
    if (!tool && !model.cmp && m.y < MAIN_H) {
      const sc1 = mainScaleNow();
      if (sc1) {
        const px = (q: Pt) => ({ x: xOf(timeToIndex(times, q.t, step)), y: sc1.y(q.p) });
        const sd = drawings.find((d) => d.id === selected);
        if (sd) {
          const pts3: ["a" | "b" | "c", Pt][] = [["a", sd.a]]; if (POINTS[sd.kind] >= 2) pts3.push(["b", sd.b]); if (sd.c) pts3.push(["c", sd.c]);
          for (const [k, q] of pts3) { const P = px(q); if (Math.hypot(P.x - m.x, P.y - m.y) <= 9) { edit.current = { id: sd.id, mode: k, x: m.x, y: m.y, orig: sd, changed: false }; return; } }
        }
        const hid = hit(m.x, m.y);
        if (hid) { const od = drawings.find((d) => d.id === hid); if (od) { setSelected(hid); edit.current = { id: hid, mode: "move", x: m.x, y: m.y, orig: od, changed: false }; return; } }
      }
    }
    drag.current = { x: m.x, right: view.current.right, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const m = pos(e); mouse.current = m;
    if (p.syncId && model.series.length) syncBus.dispatchEvent(new CustomEvent<SyncMsg>("sync", { detail: { src: me.current, group: p.syncId, t: Math.round(indexToTime(times, idxAt(m.x), step)) } }));
    if (pts.current.has(e.pointerId)) pts.current.set(e.pointerId, m);
    if (pinch.current && pts.current.size >= 2) {
      const [p1, p2] = [...pts.current.values()], P = pinch.current, { plotW } = geom();
      const dd = Math.hypot(p1.x - p2.x, p1.y - p2.y), midY = (p1.y + p2.y) / 2;
      const idx0 = view.current.right + 0.5 - (plotW - P.mx) / view.current.spacing;
      view.current.spacing = Math.max(MIN_SP, Math.min(MAX_SP, P.sp0 * (dd / P.d0)));
      view.current.right = idx0 - 0.5 + (plotW - P.mx) / view.current.spacing;
      if (Math.abs(midY - P.my) > 2) { pz.current.shift = P.shift0 + (midY - P.my) / (MAIN_H - 12); setManualPx(true); }
      clampView(); request(); return;
    }
    if (axisDrag.current) { pz.current.zoom = Math.max(0.1, Math.min(10, axisDrag.current.zoom * Math.exp((m.y - axisDrag.current.y) / 150))); setManualPx(true); request(); return; }
    const ed = edit.current;
    if (ed) {
      const sc2 = mainScaleNow();
      if (sc2) {
        const dx = m.x - ed.x, dy = m.y - ed.y, o = ed.orig;
        const mv = (q: Pt): Pt => { const X = xOf(timeToIndex(times, q.t, step)) + dx, Y = sc2.y(q.p) + dy; return { t: Math.round(indexToTime(times, idxAt(X), step)), p: sc2.p(Y) }; };
        const single = POINTS[o.kind] === 1;
        let nd: Drawing = o;
        if (ed.mode === "move") nd = { ...o, a: mv(o.a), b: single ? mv(o.a) : mv(o.b), ...(o.c ? { c: mv(o.c) } : {}) };
        else if (ed.mode === "a") nd = { ...o, a: mv(o.a), ...(single ? { b: mv(o.a) } : {}) };
        else if (ed.mode === "b") nd = { ...o, b: mv(o.b) };
        else nd = { ...o, c: mv(o.c as Pt) };
        if (!ed.changed && Math.abs(dx) + Math.abs(dy) > 2) { ed.changed = true; pushHist(); }
        if (ed.changed) setDrawings((cur) => cur.map((d) => (d.id === ed.id ? nd : d)));
      }
      request(); return;
    }
    const d = drag.current;
    if (d) { const dx = m.x - d.x; if (Math.abs(dx) > 2) d.moved = true; view.current.right = d.right - dx / view.current.spacing; clampView(); }
    request();
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null; axisDrag.current = null;
    const ed = edit.current; edit.current = null;
    if (ed) { if (ed.changed) setDrawings((cur) => { saveDrawings(symbol, cur); return cur; }); return; }
    const d = drag.current; drag.current = null;
    if (d && !d.moved) { const m = pos(e); setSelected(hit(m.x, m.y)); }
  };
  const onWheel = (e: React.WheelEvent) => {
    const m = pos(e), { v } = geom();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { v.right += (e.deltaX || e.deltaY) / v.spacing; }
    else { const at = idxAt(Math.min(m.x, geom().plotW)); v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing * Math.exp(-e.deltaY * 0.0015))); v.right = at - 0.5 + (geom().plotW - Math.min(m.x, geom().plotW)) / v.spacing; }
    clampView(); request();
  };
  useEffect(() => { // wheel must be non-passive to prevent page scroll
    const el = cv.current; if (!el) return; const f = (e: WheelEvent) => e.preventDefault(); el.addEventListener("wheel", f, { passive: false }); return () => el.removeEventListener("wheel", f);
  }, []);
  const stepReplay = (dir: 1 | -1) => setReplayT((t) => {
    if (t === null) return t;
    const i = allCandles.findIndex((c) => c.time > t);
    if (dir === 1) { if (i === -1) { setPlaying(false); return t; } view.current.right += 1; return allCandles[i].time; }
    const cur = i === -1 ? allCandles.length : i; if (cur < 12) return t; view.current.right = Math.max(6, view.current.right - 1); return allCandles[cur - 2].time;
  });
  const startReplay = () => { const v = view.current, n = allCandles.length; const idx = Math.max(10, Math.min(n - 2, Math.round(v.right - 30))); setReplayT(allCandles[idx].time); v.right = idx + 6; setPlaying(false); request(); };
  const stopReplay = () => { setReplayT(null); setPlaying(false); view.current.right = allCandles.length + 5; request(); };
  useEffect(() => { if (!playing) return; const t = setInterval(() => stepReplay(1), Math.round(600 / speed)); return () => clearInterval(t); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, allCandles, speed]);
  const snapshot = () => { const c = cv.current; if (!c) return; const a = document.createElement("a"); a.download = `krypto-shesha-${symbol}-${interval}.png`; a.href = c.toDataURL("image/png"); a.click(); };
  const zoom = (f: number) => { const v = view.current; v.spacing = Math.max(MIN_SP, Math.min(MAX_SP, v.spacing * f)); clampView(); request(); };
  const latest = () => { const v = view.current; v.right = model.series.length - 1 + 6; request(); };
  const clearAll = () => { pushHist(); setDrawings([]); saveDrawings(symbol, []); setSelected(null); measureRef.current = null; pending.current = null; };
  const delSelected = () => { if (!selected) return; pushHist(); const next = drawings.filter((d) => d.id !== selected); setDrawings(next); saveDrawings(symbol, next); setSelected(null); };
  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key.toLowerCase(), v = view.current;
    if (e.ctrlKey || e.metaKey) {
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redo(); } else if (k === "d") { e.preventDefault(); duplicate(); }
      return;
    }
    if (k === "+" || k === "=") zoom(1.2); else if (k === "-" || k === "_") zoom(1 / 1.2);
    else if (k === "arrowleft") { v.right -= 10; clampView(); request(); } else if (k === "arrowright") { v.right += 10; clampView(); request(); }
    else if (k === "home") { v.right = 0; clampView(); request(); } else if (k === "end") latest();
    else if (k === "l") setLog((x) => !x);
    else if (k === "t") setTool("trend"); else if (k === "h") setTool("hline"); else if (k === "f") setTool("fib"); else if (k === "b") setTool("rect"); else if (k === "y") setTool("ray"); else if (k === "a") setTool("arrow"); else if (k === "c") setTool("channel"); else if (k === "p") setTool("pitchfork"); else if (k === "e") setTool("fibext"); else if (k === "r") setTool("range"); else if (k === "x") setTool("text"); else if (k === "m") setTool("measure"); else if (k === "w") setTool("avwap"); else if (k === "v") setTool("vline"); else if (k === "i") setTool("vpr"); else if (k === "o") setTool("ellipse"); else if (k === "g") setTool("long"); else if (k === "s") setTool("short"); else if (k === "l") setTool("alert");
    else if (k === "escape") { setTool(null); pending.current = null; mid.current = null; measureRef.current = null; setSelected(null); request(); }
    else if (k === "delete" || k === "backspace") delSelected();
    else return;
    e.preventDefault();
  };

  return (
    <div className="chartwrap" ref={wrap}>
      {slim && <div className="toolbar chartbar"><button className={tbOpen ? "active" : ""} onClick={() => setTbOpen(!tbOpen)} title="Show drawing tools and chart controls for this pane">Tools</button><button onClick={() => latest()} title="Jump to latest">Latest</button><button className={log ? "active" : ""} onClick={() => setLog(!log)}>Log</button>
        {replayT === null ? <button onClick={startReplay} title="Replay history bar by bar">Replay</button> : (<>
          <button onClick={() => stepReplay(-1)} title="Step back">{"<"}</button><button className={playing ? "active" : ""} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button><button onClick={() => stepReplay(1)} title="Step forward">{">"}</button>
          <select aria-label="Replay speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} title="Bars per second">{[[0.5, "0.5x"], [1, "1x"], [2, "2x"], [4, "4x"]].map(([v, l]) => <option key={String(v)} value={v as number}>{l as string}</option>)}</select>
          <button onClick={stopReplay}>Exit replay</button></>)}
        <button onClick={snapshot}>Snapshot</button></div>}
      <div className="toolbar chartbar" style={slim && !tbOpen ? { display: "none" } : undefined}>
        {TOOLS.map((t) => <button key={t.label} className={tool === t.id ? "active" : ""} title={`${t.label} (${t.key})`} onClick={() => { setTool(t.id); pending.current = null; mid.current = null; measureRef.current = null; request(); }}>{t.label}</button>)}
        {tool === "text" && <input aria-label="Text label" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} style={{ width: 120 }} />}
        {selected && (() => { const sd = drawings.find((d) => d.id === selected); if (!sd) return null; const upd = (patch: Partial<Drawing>) => { pushHist(); const next = drawings.map((d) => (d.id === selected ? { ...d, ...patch } : d)); setDrawings(next); saveDrawings(symbol, next); request(); };
          return (<span className="drawstyle">{DRAW_COLORS.map((c) => <button key={c} title={`Colour ${c}`} aria-label={`Colour ${c}`} onClick={() => upd({ color: c })} style={{ width: 18, height: 18, padding: 0, background: c, border: sd.color === c ? "2px solid #fff" : "1px solid #555" }} />)}
            <select aria-label="Line width" value={sd.w ?? 1.5} onChange={(e) => upd({ w: Number(e.target.value) })}>{[1, 1.5, 2, 3, 4].map((w) => <option key={w} value={w}>{w}px</option>)}</select>
            <label className="small"><input type="checkbox" checked={!!sd.dash} onChange={(e) => upd({ dash: e.target.checked })} /> dashed</label>
            {(sd.kind === "hline" || sd.kind === "trend" || sd.kind === "ray") && <label className="small" title="Notify once when price crosses this line (browser notification if allowed, plus a banner here). Toggle off and on to re-arm."><input type="checkbox" checked={!!sd.al} onChange={(e) => { try { const f = JSON.parse(localStorage.getItem("ks.draw.fired.v1") ?? "{}"); delete f[sd.id]; localStorage.setItem("ks.draw.fired.v1", JSON.stringify(f)); } catch { /* none */ } upd({ al: e.target.checked }); }} /> alert on cross</label>}</span>); })()}
        <label className="small" title="Draws the EMA20 of a higher timeframe on this chart, built from the loaded candles (last completed bar only, no look-ahead)">HTF EMA20 <select aria-label="Higher timeframe EMA" value={mtf} onChange={(e) => setMtf(e.target.value)}><option value="">off</option>{["5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1w"].filter((i) => (INTERVAL_SECONDS[i] ?? 0) > (INTERVAL_SECONDS[interval] ?? 0)).map((i) => <option key={i} value={i}>{i}</option>)}</select></label>
        <details className="params"><summary title="Indicator periods">Periods</summary><span className="paramrow">
          {([["emaA", "EMA A"], ["emaB", "EMA B"], ["sma", "SMA"], ["rsi", "RSI"], ["bbN", "BB n"], ["bbK", "BB k"], ["stN", "ST n"], ["stK", "ST k"], ["macdF", "MACD fast"], ["macdS", "MACD slow"], ["macdG", "MACD sig"], ["atrN", "ATR"], ["stochN", "Stoch"], ["adxN", "ADX"], ["cciN", "CCI"], ["wrN", "%R"], ["mfiN", "MFI"], ["rocN", "ROC"], ["cmfN", "CMF"], ["donN", "Donchian"], ["kcN", "Keltner n"], ["kcM", "Keltner k"], ["pnfK", "P&F box (xATR)"], ["pnfR", "P&F reversal"], ["kagiK", "Kagi rev (xATR)"]] as const).map(([k, lab]) => <label key={k} className="small">{lab} <input type="number" aria-label={lab} value={prm[k]} step={k === "bbK" || k === "stK" || k === "kcM" ? 0.5 : k === "pnfK" || k === "kagiK" ? 0.1 : 1} style={{ width: 54 }} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setParams({ [k]: v }); }} /></label>)}
          <button onClick={resetParams} disabled={JSON.stringify(prm) === JSON.stringify(DEFAULT_PARAMS)}>Reset</button></span></details>
        <button className={magnet ? "active" : ""} onClick={() => { const n = !magnet; setMagnet(n); try { localStorage.setItem("ks.magnet", n ? "1" : "0"); } catch { /* blocked */ } }} title="Snap new drawing points to the nearest candle open, high, low or close">Magnet</button>
        <button onClick={undo} title="Undo drawing change (Ctrl+Z)">Undo</button><button onClick={redo} title="Redo (Ctrl+Shift+Z)">Redo</button>
        <button disabled={!selected} onClick={duplicate} title="Duplicate selected drawing (Ctrl+D)">Duplicate</button>
        <button disabled={!selected} onClick={delSelected} title="Delete selected drawing (Del)">Delete</button>
        <button disabled={drawings.length === 0} onClick={clearAll}>Clear all</button>
        <span className="dim small">|</span>
        <button className={log ? "active" : ""} onClick={() => setLog(!log)} title="Log scale (L)">Log</button>
        <button onClick={() => zoom(1 / 1.25)} title="Zoom out (-)">-</button><button onClick={() => zoom(1.25)} title="Zoom in (+)">+</button>
        {manualPx && <button onClick={() => { pz.current = { zoom: 1, shift: 0 }; setManualPx(false); request(); }} title="Back to auto price scale (double-click the axis too)">Auto scale</button>}
        <button onClick={latest} title="Jump to latest (End)">Latest</button>
        <span className="dim small">|</span>
        {replayT === null ? <button onClick={startReplay} title="Replay history bar by bar">Replay</button> : (<>
          <button onClick={() => stepReplay(-1)} title="Step back">{"<"}</button><button className={playing ? "active" : ""} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button><button onClick={() => stepReplay(1)} title="Step forward">{">"}</button>
          <select aria-label="Replay speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} title="Bars per second">{[[0.5, "0.5x"], [1, "1x"], [2, "2x"], [4, "4x"]].map(([v, l]) => <option key={String(v)} value={v as number}>{l as string}</option>)}</select>
          <button onClick={stopReplay}>Exit replay</button></>)}
        <button onClick={snapshot} title="Download the chart as a PNG">Snapshot</button>
        <details className="params"><summary title="Keyboard shortcuts and mouse controls">Keys</summary><span className="paramrow small" style={{ maxWidth: 560, lineHeight: 1.5 }}>
          Click the chart first so it has focus. Tools: T trend, H h-line, V v-line, Y ray, A arrow, C channel, P pitchfork, F fib, E fib ext, B box, O ellipse, R range, X text, M measure, W anchored VWAP, G long, S short, I volume profile range (alert line: use its toolbar button). Edit: Ctrl+Z undo, Ctrl+Shift+Z redo, Ctrl+D duplicate, Del delete, Esc cancel. View: + and - zoom, arrows pan, Home and End jump, L toggles log scale. Mouse: drag pans, wheel zooms, Shift+wheel scrolls, drag the price axis to scale. Touch: drag pans, pinch zooms. Drag a drawing to move it, drag its handles to reshape it.
        </span></details>
        <span className="dim small" title="The time axis and every clock time in this chart are in this zone.">· times in {localZoneLabel()}</span>
        <span className="dim small">{model.series.length.toLocaleString()} {chartType === "renko" ? "bricks" : chartType === "linebreak" ? "lines" : chartType === "pnf" ? "columns" : chartType === "kagi" ? "lines" : chartType === "footprint" ? "footprint bars" : "candles"} loaded{reachedStart ? " (full history)" : loadingOlder ? " (loading older...)" : " (scroll left for more)"}</span>
      </div>
      {ind.events && (
        <div className="small dim chartnote">
          Pinned to the bars: {evs.length === 0 ? "no funding times or headlines for this pair inside the loaded history yet." : `${evs.length} event${evs.length === 1 ? "" : "s"} from real timestamps.`}{" "}
          {evs.slice(-4).reverse().map((e) => `${fmtDateTime(e.time * 1000)} ${EVENT_CODE[e.kind]} ${e.label}`).join(" | ")}
          {" "}F is an 8-hour funding settlement (00:00, 08:00, 16:00 UTC, no rate shown), A is an exchange announcement and N is a headline for this coin. A marker sits on the bar that contains the event time, not on the exact second.
        </div>
      )}
      {chartType === "footprint" && !comparing && <div className="small dim chartnote">Footprint view: {real && real.bars > 0 ? `bars outlined in grey are real trade prints from the live tape: ${real.bars} bar${real.bars === 1 ? "" : "s"} covered, ${real.trades.toLocaleString()} trades${realCoverage === null ? "" : `, ${Math.round(realCoverage * 100)}% of those bars' volume`}. Every other bar is a model: its volume split by where the candle closed inside its range. The tape only starts when this page was opened, so older bars cannot be real.` : "each candle's volume is split into buy and sell from where it closed inside its range, then spread over 8 price rows. That is a model built from candle data, not real bid/ask or order flow; the live tape has not covered a bar yet (it starts when the page opens, so a bar has to close first)."} Green is the buy side (right), red the sell side (left); the tick is the close. Zoom in for wider cells.</div>}
      {ind.patterns && !comparing && <div className="small dim chartnote">Pattern labels are plain rules on one or two candles (doji, hammer, shooting star, bullish and bearish engulfing). They mark candle shapes on the loaded candles, not a statistical edge, and nothing is fitted or tuned to this symbol.</div>}
      {comparing && <div className="small dim chartnote">Comparing {symbol} (amber) with {[p.compareSymbol, ...(p.extraCompare ?? []).map((e) => e.symbol)].filter(Boolean).join(", ")} as % change from the first shared candle. Overlays, drawings, RSI and MACD are off while comparing.</div>}
      {firedMsgs.length > 0 && <div className="warn small" role="status" style={{ display: "flex", gap: 8, alignItems: "center" }}><b>ALERT</b><span>{firedMsgs.join(" | ")}</span><button onClick={() => setFiredMsgs([])}>Dismiss</button></div>}
      <canvas ref={cv} tabIndex={0} aria-label={`${symbol} ${interval} chart`} onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={(e) => { const mm = pos(e); if (mm.x > geom().plotW) { pz.current = { zoom: 1, shift: 0 }; setManualPx(false); request(); return; } zoomAt(mm.x, view.current.spacing > 14 ? 0.6 : 1.6); }}
        onPointerLeave={() => { mouse.current = null; if (p.syncId) syncBus.dispatchEvent(new CustomEvent<SyncMsg>("sync", { detail: { src: me.current, group: p.syncId, t: null } })); request(); }} onWheel={onWheel} style={{ display: "block", width: "100%", height, cursor: tool ? "crosshair" : drag.current ? "grabbing" : "crosshair", touchAction: "none", outline: "none", border: "1px solid var(--line)" }} />
      <div className="small dim chartnote">Drag to pan, wheel to zoom, shift+wheel to scroll. Keys: T trend, Y ray, A arrow, H h-line, C channel, P pitchfork, F fib, E fib ext, B box, R range, X text, M measure, L log, +/- zoom, arrows pan, End latest, Del delete, Ctrl+Z undo, Ctrl+Shift+Z redo, Ctrl+D duplicate, Esc cancel. Drawings are saved in this browser only.</div>
      <div className="small dim chartnote">{p.sourceNote ?? `Candles: Binance public spot klines for ${symbol} at ${interval}, fetched by this browser from the exchange's own API. The newest candle refreshes every 20 seconds and scrolling left loads older pages. Indicators, session levels and pivot levels are computed from those candles. Footprint is real trade prints for the bars this page has watched the tape for, and a model built from candle volume for the older ones; volume profile is a model built from candle volume. Each says so on screen.`}</div>
      {ind.vpsetups && <VpPanel data={vpData ?? { levels: new Map(), ranges: new Map(), trades: [], all: { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 }, byKind: { "va-reject": { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 }, "va-retest": { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 }, "lvn-reject": { n: 0, wins: 0, winRate: 0, avgR: 0, profitFactor: 0, maxDD: 0, totalR: 0 } }, days: 0 }} candlesN={candles.length} lastClose={candles.length ? candles[candles.length - 1].close : 0} lastTime={candles.length ? candles[candles.length - 1].time : 0} intraday={intraday} interval={interval} atrVal={candles.length > 15 ? atr(candles, 14) : 0} />}
    </div>
  );
}

function lineRange(c: Candle[], lo: number, hi: number) {
  let min = Infinity, max = -Infinity;
  for (let i = Math.max(0, lo); i <= Math.min(c.length - 1, hi); i++) { min = Math.min(min, c[i].close); max = Math.max(max, c[i].close); }
  if (!Number.isFinite(min)) return null;
  const d = (max - min || Math.abs(max) * 0.01 || 1) * 0.08;
  return { min: min - d, max: max + d };
}
function logTicks(min: number, max: number): number[] {
  const out: number[] = []; const a = Math.floor(Math.log10(min)), b = Math.ceil(Math.log10(max));
  for (let e = a; e <= b; e++) for (const m of [1, 2, 5]) { const v = m * Math.pow(10, e); if (v >= min && v <= max) out.push(v); }
  return out.length >= 3 ? out : niceTicks(min, max, 8);
}
function tag(g: CanvasRenderingContext2D, x: number, y: number, text: string, bg: string, fg: string, inside = false, axis = false) {
  const w = g.measureText(text).width + 10;
  const x0 = axis ? x : inside ? x - w : x - w;
  g.fillStyle = bg; g.fillRect(x0, y - 8, w, 16); g.fillStyle = fg; g.textAlign = "left"; g.fillText(text, x0 + 5, y);
}
function dot(g: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  for (const [x, y] of [[x1, y1], [x2, y2]]) { g.beginPath(); g.arc(x, y, 4, 0, 6.3); g.fill(); }
                        }
