// Loads the newest candles, keeps them fresh, and pages backwards on demand until the first candle.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Candle } from "./types";
import { fetchCandles, fetchOlderCandles } from "./hosted";
import { mergeCandles } from "./chart/math";
import { CHART_REFRESH_MS } from "./polling";

const PAGE = 1000;

/**
 * The newest candles for a pair, plus the refresh that keeps them current.
 * refreshMs is how often the refresh may read the exchange, or null when nothing on screen reads these
 * candles: a hidden chart must not keep polling. Passing a cadence in again reads once straight away, so
 * the bars are not the ones from whenever the chart was hidden.
 */
export function useCandleHistory(symbol: string, interval: string, refreshMs: number | null = CHART_REFRESH_MS) {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The 20-second refresh used to fail silently, which left the newest candle
  // frozen while the price tape kept moving. These two carry that failure.
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshFailedSince, setRefreshFailedSince] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reachedStart, setReachedStart] = useState(false);
  const key = `${symbol}|${interval}`;
  const keyRef = useRef(key);
  const busy = useRef(false);
  const first = useRef<number | null>(null);
  const done = useRef(false);

  useEffect(() => {
    keyRef.current = key; busy.current = false; done.current = false; first.current = null;
    setCandles([]); setError(null); setReachedStart(false); setLoadingOlder(false);
    setRefreshError(null); setRefreshFailedSince(null);
    let dead = false;
    fetchCandles(symbol, interval, PAGE)
      .then((c) => { if (dead) return; first.current = c[0]?.time ?? null; setCandles(c); if (c.length < PAGE) { done.current = true; setReachedStart(true); } })
      .catch((e) => !dead && setError(String(e)));
    return () => { dead = true; };
  }, [symbol, interval, key]);

  // One read of the newest bars, kept apart from the timer so a chart coming back on screen can read
  // immediately instead of waiting out the interval.
  const readNewest = useCallback(() => {
    const k = key;
    return fetchCandles(symbol, interval, 300)
      .then((c) => {
        if (k !== keyRef.current) return;
        setCandles((old) => (old.length === 0 ? old : mergeCandles(old, c)));
        setRefreshError(null);
        setRefreshFailedSince(null);
      })
      .catch((e) => {
        if (k !== keyRef.current) return;
        setRefreshError(String((e as Error)?.message ?? e).slice(0, 80));
        setRefreshFailedSince((since) => since ?? Date.now());
      });
  }, [symbol, interval, key]);

  // The refresh timer, and nothing else. null means no visible panel reads these candles, so the timer
  // stops: a hidden chart does not read the exchange.
  const readNewestRef = useRef(readNewest);
  readNewestRef.current = readNewest;
  const firstTimer = useRef(true);
  useEffect(() => { firstTimer.current = true; }, [symbol, interval]);
  useEffect(() => {
    if (refreshMs === null) return;
    // A cadence arriving here means a panel came back on screen, so read now rather than showing bars
    // from whenever it was hidden. The first read of a pair is the one above, so this does not double it.
    if (!firstTimer.current) void readNewestRef.current();
    firstTimer.current = false;
    const t = setInterval(() => void readNewestRef.current(), refreshMs);
    return () => clearInterval(t);
  }, [refreshMs, symbol, interval]);

  const loadOlder = useCallback(() => {
    if (busy.current || done.current || first.current === null) return;
    const k = keyRef.current, before = first.current;
    busy.current = true; setLoadingOlder(true);
    fetchOlderCandles(symbol, interval, before, PAGE)
      .then((older) => {
        if (k !== keyRef.current) return;
        if (older.length === 0) { done.current = true; setReachedStart(true); return; }
        setCandles((old) => { const m = mergeCandles(older, old); first.current = m[0]?.time ?? before; return m; });
        if (older.length < PAGE) { done.current = true; setReachedStart(true); }
      })
      .catch((e) => { if (k === keyRef.current) setError(String(e)); })
      .finally(() => { if (k === keyRef.current) { busy.current = false; setLoadingOlder(false); } });
  }, [symbol, interval]);

  return { candles, error, refreshError, refreshFailedSince, loadingOlder, reachedStart, loadOlder };
}
