// Loads the newest candles, keeps them fresh, and pages backwards on demand until the first candle.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Candle } from "./types";
import { fetchCandles, fetchOlderCandles } from "./hosted";
import { mergeCandles } from "./chart/math";

const PAGE = 1000;

export function useCandleHistory(symbol: string, interval: string) {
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
    const t = setInterval(() => {
      fetchCandles(symbol, interval, 300)
        .then((c) => {
          if (dead) return;
          setCandles((old) => (old.length === 0 ? old : mergeCandles(old, c)));
          setRefreshError(null);
          setRefreshFailedSince(null);
        })
        .catch((e) => {
          if (dead) return;
          setRefreshError(String((e as Error)?.message ?? e).slice(0, 80));
          setRefreshFailedSince((since) => since ?? Date.now());
        });
    }, 20000);
    return () => { dead = true; clearInterval(t); };
  }, [symbol, interval, key]);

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
