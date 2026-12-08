// Main chart: candles, bars, line, area, Heikin-Ashi, optional % comparison with a second pair,
// overlays (EMA, SMA, Bollinger, VWAP, volume) and RSI / MACD panes. Uses lightweight-charts.

import { useEffect, useRef, useState } from "react";
import { createChart, IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import { Candle } from "./types";
import { bollinger, ema, sma, rsi, macd } from "./indicators";
import { heikinAshi, rebasePct, vwap, type ChartType } from "./chartTools";
import type { Indicators } from "./workspace";
import { CHART_COLORS, type Theme } from "./theme";

type Line = { time: UTCTimestamp; value: number };
const toLine = (candles: Candle[], values: number[]): Line[] =>
  candles.flatMap((c, i) => (Number.isNaN(values[i]) ? [] : [{ time: c.time as UTCTimestamp, value: values[i] }]));
const T = (n: number) => n as UTCTimestamp;

type Props = { candles: Candle[]; chartType: ChartType; ind: Indicators; theme: Theme; compare: Candle[] | null; symbol: string; compareSymbol: string | null };

export function CandleChart({ candles, chartType, ind, theme, compare, symbol, compareSymbol }: Props) {
  const mainBox = useRef<HTMLDivElement>(null);
  const rsiBox = useRef<HTMLDivElement>(null);
  const macdBox = useRef<HTMLDivElement>(null);
  const live = useRef<{ update: (c: Candle[], cmp: Candle[] | null) => void } | null>(null);
  const [built, setBuilt] = useState(0);
  const comparing = !!(compare && compare.length > 0);
  const showRsi = ind.rsi && !comparing, showMacd = ind.macd && !comparing;

  useEffect(() => {
    const col = CHART_COLORS[theme];
    const opts = (h?: number) => ({
      layout: { background: { color: col.bg }, textColor: col.text },
      grid: { vertLines: { color: col.grid }, horzLines: { color: col.grid } },
      timeScale: { timeVisible: true, borderColor: col.border },
      rightPriceScale: { borderColor: col.border },
      autoSize: !h, ...(h ? { height: h, width: mainBox.current!.clientWidth } : {}),
    });
    const main = createChart(mainBox.current!, opts());
    const charts: IChartApi[] = [main];
    const line = (c: IChartApi, color: string, w = 1) => c.addLineSeries({ color, lineWidth: w as 1 | 2, priceLineVisible: false, lastValueVisible: false });
    let update: (c: Candle[], cmp: Candle[] | null) => void;

    if (comparing) {
      const a = line(main, col.a, 2), b = line(main, col.b, 2);
      a.applyOptions({ priceFormat: { type: "custom", formatter: (p: number) => p.toFixed(2) + "%" } });
      update = (c, cmp) => { const r = rebasePct(c, cmp ?? []); a.setData(r.a.map((p) => ({ time: T(p.time), value: p.value }))); b.setData(r.b.map((p) => ({ time: T(p.time), value: p.value }))); };
    } else {
      let price: ISeriesApi<"Candlestick"> | ISeriesApi<"Bar"> | ISeriesApi<"Line"> | ISeriesApi<"Area">;
      if (chartType === "line") price = line(main, col.c, 2);
      else if (chartType === "area") price = main.addAreaSeries({ lineColor: col.a, topColor: col.a + "66", bottomColor: col.a + "05", lineWidth: 2 });
      else if (chartType === "bars") price = main.addBarSeries({ upColor: col.up, downColor: col.down });
      else price = main.addCandlestickSeries({ upColor: col.up, downColor: col.down, borderVisible: false, wickUpColor: col.up, wickDownColor: col.down });
      const e20 = ind.ema20 ? line(main, col.a, 2) : null, e50 = ind.ema50 ? line(main, col.b, 2) : null, s200 = ind.sma200 ? line(main, col.c, 2) : null;
      const bu = ind.bb ? line(main, col.mute) : null, bl = ind.bb ? line(main, col.mute) : null, vw = ind.vwap ? line(main, "#b46bff", 1) : null;
      const vol = ind.volume ? main.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", priceLineVisible: false, lastValueVisible: false }) : null;
      vol?.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      update = (c) => {
        if (c.length === 0) return;
        const closes = c.map((k) => k.close);
        const shown = chartType === "heikin" ? heikinAshi(c) : c;
        if (chartType === "line" || chartType === "area") (price as ISeriesApi<"Line">).setData(c.map((k) => ({ time: T(k.time), value: k.close })));
        else (price as ISeriesApi<"Candlestick">).setData(shown.map((k) => ({ time: T(k.time), open: k.open, high: k.high, low: k.low, close: k.close })));
        e20?.setData(toLine(c, ema(closes, 20))); e50?.setData(toLine(c, ema(closes, 50))); s200?.setData(toLine(c, sma(closes, 200)));
        if (bu && bl) { const bb = bollinger(closes); bu.setData(toLine(c, bb.upper)); bl.setData(toLine(c, bb.lower)); }
        vw?.setData(toLine(c, vwap(c)));
        vol?.setData(c.map((k) => ({ time: T(k.time), value: k.volume, color: (k.close >= k.open ? col.up : col.down) + "88" })));
      };
    }

    // Sub-panes (own charts, time axis kept in sync with the main one).
    const subs: { chart: IChartApi; fn: (c: Candle[]) => void }[] = [];
    if (showRsi && rsiBox.current) {
      const ch = createChart(rsiBox.current, opts(110)); charts.push(ch);
      const l = line(ch, col.a, 2); const hi = line(ch, col.mute), lo = line(ch, col.mute);
      subs.push({ chart: ch, fn: (c) => { l.setData(toLine(c, rsi(c.map((k) => k.close)))); const t = c.map((k) => ({ time: T(k.time) })); hi.setData(t.map((p) => ({ ...p, value: 70 }))); lo.setData(t.map((p) => ({ ...p, value: 30 }))); } });
    }
    if (showMacd && macdBox.current) {
      const ch = createChart(macdBox.current, opts(110)); charts.push(ch);
      const h = ch.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false }), m = line(ch, col.a, 2), s = line(ch, col.b, 1);
      subs.push({ chart: ch, fn: (c) => { const r = macd(c.map((k) => k.close)); m.setData(toLine(c, r.line)); s.setData(toLine(c, r.signal)); h.setData(c.flatMap((k, i) => (Number.isNaN(r.hist[i]) ? [] : [{ time: T(k.time), value: r.hist[i], color: (r.hist[i] >= 0 ? col.up : col.down) + "99" }]))); } });
    }
    let syncing = false;
    const sync = (from: IChartApi) => from.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (!r || syncing) return; syncing = true;
      charts.forEach((c) => { if (c !== from) c.timeScale().setVisibleLogicalRange(r); });
      syncing = false;
    });
    if (charts.length > 1) charts.forEach(sync);

    live.current = { update: (c, cmp) => { update(c, cmp); subs.forEach((s) => s.fn(c)); } };
    const onResize = () => subs.forEach((s) => s.chart.applyOptions({ width: mainBox.current?.clientWidth ?? 600 }));
    window.addEventListener("resize", onResize);
    setBuilt((n) => n + 1);
    return () => { window.removeEventListener("resize", onResize); live.current = null; charts.forEach((c) => c.remove()); };
  }, [theme, chartType, comparing, ind.ema20, ind.ema50, ind.sma200, ind.bb, ind.vwap, ind.volume, showRsi, showMacd]);

  useEffect(() => { if (candles.length > 0) live.current?.update(candles, compare); }, [candles, compare, built]);

  return (
    <div className="chartwrap">
      {comparing && <div className="small dim chartnote">Comparing {symbol} (amber) with {compareSymbol} (teal) as % change from the first shared candle. Overlays and RSI/MACD are off while comparing.</div>}
      <div ref={mainBox} className="chart" />
      {showRsi && <div className="panelabel small dim">RSI 14</div>}
      <div ref={rsiBox} style={{ display: showRsi ? "block" : "none" }} />
      {showMacd && <div className="panelabel small dim">MACD 12/26/9</div>}
      <div ref={macdBox} style={{ display: showMacd ? "block" : "none" }} />
    </div>
  );
}
