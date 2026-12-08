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
      layout: { background: { color: "#07090b" }, textColor: "#9aa4b0" },
      grid: { vertLines: { color: "#12161b" }, horzLines: { color: "#12161b" } },
      timeScale: { timeVisible: true, borderColor: "#232a32" },
      rightPriceScale: { borderColor: "#232a32" },
      autoSize: true,
    });
    chart.current = c;
    const line = (color: string, w = 1) => c.addLineSeries({ color, lineWidth: w as 1 | 2, priceLineVisible: false, lastValueVisible: false });
    series.current = {
      candle: c.addCandlestickSeries({ upColor: "#1fd18b", downColor: "#ff4d5e", borderVisible: false, wickUpColor: "#1fd18b", wickDownColor: "#ff4d5e" }),
      e20: line("#6cb6ff", 2),
      e50: line("#e6ebf0", 1),
      bu: line("#4a5460"),
      bl: line("#4a5460"),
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
