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
      layout: { background: { color: "transparent" }, textColor: "#b4bddf" },
      grid: { vertLines: { color: "rgba(255,255,255,0.06)" }, horzLines: { color: "rgba(255,255,255,0.06)" } },
      timeScale: { timeVisible: true, borderColor: "rgba(255,255,255,0.14)" },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.14)" },
      autoSize: true,
    });
    chart.current = c;
    const line = (color: string, w = 1) => c.addLineSeries({ color, lineWidth: w as 1 | 2, priceLineVisible: false, lastValueVisible: false });
    series.current = {
      candle: c.addCandlestickSeries({ upColor: "#34f0b0", downColor: "#ff6b8b", borderVisible: false, wickUpColor: "#34f0b0", wickDownColor: "#ff6b8b" }),
      e20: line("#8b7cff", 2),
      e50: line("#3de0ff", 2),
      bu: line("#5b6794"),
      bl: line("#5b6794"),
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
