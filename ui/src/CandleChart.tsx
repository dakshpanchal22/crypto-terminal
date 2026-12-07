// Candlestick chart with EMA20, EMA50 and Bollinger Bands, using lightweight-charts.

import { useEffect, useRef } from "react";
import { createChart, IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import { Candle } from "./types";
import { bollinger, ema } from "./indicators";

type Line = { time: UTCTimestamp; value: number };
const toLine = (candles: Candle[], values: number[]): Line[] =>
  candles.flatMap((c, i) => (Number.isNaN(values[i]) ? [] : [{ time: c.time as UTCTimestamp, value: values[i] }]));

export function CandleChart({ candles }: { candles: Candle[] }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<{ candle: ISeriesApi<"Candlestick">; e20: ISeriesApi<"Line">; e50: ISeriesApi<"Line">; bu: ISeriesApi<"Line">; bl: ISeriesApi<"Line"> } | null>(null);

  // Create the chart once.
  useEffect(() => {
    const c = createChart(box.current!, {
      layout: { background: { color: "#0b0f14" }, textColor: "#9fb0c0" },
      grid: { vertLines: { color: "#151c24" }, horzLines: { color: "#151c24" } },
      timeScale: { timeVisible: true, borderColor: "#27323d" },
      rightPriceScale: { borderColor: "#27323d" },
      autoSize: true,
    });
    chart.current = c;
    const line = (color: string, w = 1) => c.addLineSeries({ color, lineWidth: w as 1 | 2, priceLineVisible: false, lastValueVisible: false });
    series.current = {
      candle: c.addCandlestickSeries({ upColor: "#26a69a", downColor: "#ef5350", borderVisible: false, wickUpColor: "#26a69a", wickDownColor: "#ef5350" }),
      e20: line("#f5a623", 2),
      e50: line("#4aa3ff", 2),
      bu: line("#7a8794"),
      bl: line("#7a8794"),
    };
    return () => c.remove();
  }, []);

  // Update the data whenever candles change.
  useEffect(() => {
    const s = series.current;
    if (!s || candles.length === 0) return;
    const closes = candles.map((c) => c.close);
    const bb = bollinger(closes);
    s.candle.setData(candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
    s.e20.setData(toLine(candles, ema(closes, 20)));
    s.e50.setData(toLine(candles, ema(closes, 50)));
    s.bu.setData(toLine(candles, bb.upper));
    s.bl.setData(toLine(candles, bb.lower));
  }, [candles]);

  return <div ref={box} className="chart" />;
}
