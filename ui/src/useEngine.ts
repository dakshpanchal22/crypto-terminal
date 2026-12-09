// One React hook that talks to the Rust engine over WebSocket.
// It keeps the newest data in refs and copies it to React state a few times a second,
// so the screen does not re-draw on every single message.

import { useEffect, useRef, useState } from "react";
import { Depth, ENGINE_WS, Ticker, Trade } from "./types";
import { HOSTED, HOSTED_SYMBOLS, streamUrl } from "./hosted";

/** How many recent prints to keep per pair: enough for the chart footprint to cover a few bars. */
const TAPE_MAX = 8000;

export interface EngineData {
  connected: boolean;
  tickers: Record<string, Ticker>;
  depth: Depth | null;
  trades: Trade[];
  lastPrice: number | null; // newest trade price for the selected symbol
}

export function useEngine(symbol: string): EngineData {
  const tickers = useRef<Record<string, Ticker>>({});
  const depths = useRef<Record<string, Depth>>({});
  const trades = useRef<Record<string, Trade[]>>({});
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;

  const [data, setData] = useState<EngineData>({ connected: false, tickers: {}, depth: null, trades: [], lastPrice: null });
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
