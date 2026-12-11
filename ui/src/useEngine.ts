// One React hook that talks to the Rust engine over WebSocket.
// It keeps the newest data in refs and copies it to React state a few times a second,
// so the screen does not re-draw on every single message.

import { useEffect, useRef, useState } from "react";
import { Depth, ENGINE_WS, Ticker, Trade } from "./types";
import { HOSTED, HOSTED_SYMBOLS, recentPrints, streamUrl } from "./hosted";

/** How many recent prints to keep per pair: a 15-minute backfill is about 38k prints on BTC, so this holds it. */
const TAPE_MAX = 60000;

export interface EngineData {
  connected: boolean;
  tickers: Record<string, Ticker>;
  depth: Depth | null;
  trades: Trade[];
  lastPrice: number | null; // newest trade price for the selected symbol
  lastTradeAt: number | null; // when that print happened (ms), so a panel can tell a fresh quote from a stale one
}

export function useEngine(symbol: string): EngineData {
  const tickers = useRef<Record<string, Ticker>>({});
  const depths = useRef<Record<string, Depth>>({});
  const trades = useRef<Record<string, Trade[]>>({});
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;

  const [data, setData] = useState<EngineData>({ connected: false, tickers: {}, depth: null, trades: [], lastPrice: null, lastTradeAt: null });
  const connected = useRef(false);
  // Hosted mode streams six pairs; a custom pair selected elsewhere gets its own book and trades via an extra stream.
  const extra = HOSTED && !HOSTED_SYMBOLS.includes(symbol) ? symbol : null;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;

    const connect = () => {
      ws = new WebSocket(HOSTED ? streamUrl(HOSTED_SYMBOLS, extra) : ENGINE_WS);
      ws.onopen = () => (connected.current = true);
      ws.onclose = () => {
        connected.current = false;
        if (!closed) retry = setTimeout(connect, 2000); // try again in 2 seconds
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as { stream: string; data: any };
          const sym = msg.stream.split("@")[0].toUpperCase();
          if (msg.stream.endsWith("@miniTicker")) {
            tickers.current[sym] = msg.data;
          } else if (msg.stream.includes("@depth")) {
            depths.current[sym] = msg.data;
          } else if (msg.stream.endsWith("@trade")) {
            const d = msg.data;
            const list = trades.current[sym] ?? (trades.current[sym] = []);
            list.unshift({ id: d.t, price: Number(d.p), qty: Number(d.q), time: d.T, isSell: d.m });
            if (list.length > TAPE_MAX) list.length = TAPE_MAX; // the chart footprint reads this tape, so keep minutes of prints; the panel still shows the last 20
          }
        } catch {
          /* ignore a malformed message */
        }
      };
    };
    connect();

    // Seed the tape with the exchange's own recent prints, so the bars already on screen have real
    // footprint cells instead of waiting for the page to have watched the stream long enough.
    if (HOSTED) {
      const seedSym = symbol;
      recentPrints(seedSym).then((rows) => {
        if (closed || !rows.length) return;
        const have = trades.current[seedSym] ?? [];
        const seen = new Set(have.map((t) => t.id));
        const merged = [...have, ...rows.filter((t) => !seen.has(t.id))].sort((a, b) => b.time - a.time).slice(0, TAPE_MAX);
        trades.current[seedSym] = merged;
      }).catch(() => { /* no seed: the chart says which bars are real */ });
    }

    // Copy refs into state 4 times a second.
    const flush = setInterval(() => {
      const s = symbolRef.current;
      const t = trades.current[s] ?? [];
      setData({
        connected: connected.current,
        tickers: { ...tickers.current },
        depth: depths.current[s] ?? null,
        trades: [...t],
        lastPrice: t.length ? t[0].price : null,
        lastTradeAt: t.length ? t[0].time : null,
      });
    }, 250);

    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(flush);
      ws?.close();
    };
  }, [extra]);

  return data;
}
