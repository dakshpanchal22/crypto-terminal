// Live perp trade tape for the F9 chart: a public websocket, a rolling in-memory buffer, and an honest account
// of how much time the buffer actually covers.
//
// Measured 2026-12-09 from the live site: OKX wss://ws.okx.com:8443/ws/v5/public trades channel answers and
// carries aggressor side; Bitget wss://ws.bitget.com/v2/ws/public answers and does too. Binance futures and Bybit
// are refused by this network. No keys, no proxy, no cost.
//
// The buffer starts from the newest REST prints so a fresh load is not empty, then grows for as long as the tab
// is open. A dropped socket reconnects with backoff and backfills the gap, so the window never develops a silent hole.

import type { Trade } from "./types";
import { fetchPerpTrades } from "./perp";

/** Prints kept in memory. The cap is a memory limit, not a promise about how much time it covers. */
export const TAPE_CAP = 120_000;
/** Oldest print kept, so a long-lived tab does not grow without bound. */
export const TAPE_MAX_AGE_MS = 6 * 60 * 60_000;

/** Merge new prints into the buffer: dedupe by trade id, sort oldest first, prune by age and by count. */
export function mergePrints(existing: Trade[], incoming: Trade[], now = Date.now(), cap = TAPE_CAP, maxAgeMs = TAPE_MAX_AGE_MS): Trade[] {
  if (!incoming.length) return existing;
  // The key includes the venue: OKX and Bitget both number their own trades, so a bare id would let one venue's
  // print silently swallow the other's.
  const key = (t: Trade) => `${t.venue ?? "unknown"}:${t.id}`;
  const seen = new Set<string>();
  const out: Trade[] = [];
  for (const t of existing) { const k = key(t); if (!seen.has(k)) { seen.add(k); out.push(t); } }
  for (const t of incoming) { const k = key(t); if (!seen.has(k)) { seen.add(k); out.push(t); } }
  out.sort((a, b) => a.time - b.time);
  const cutoff = now - maxAgeMs;
  const fresh = out.filter((t) => t.time >= cutoff);
  return fresh.length > cap ? fresh.slice(fresh.length - cap) : fresh;
}

/** How much time the buffer spans, in ms. */
export function tapeWindow(trades: Trade[]): number {
  if (trades.length < 2) return 0;
  return trades[trades.length - 1].time - trades[0].time;
}

/** Backoff for reconnects: 1s, 2s, 4s, 8s, then every 15s. */
export function backoffMs(attempt: number): number {
  if (attempt <= 0) return 1000;
  return Math.min(15000, 1000 * Math.pow(2, Math.min(attempt, 4)));
}

/** OKX swap prints are sized in contracts, so the contract value is needed to reach coin size. */
export async function fetchCtVal(coin: string): Promise<number | null> {
  try {
    const r = await fetch(`https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${coin}-USDT-SWAP`);
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const v = Number(j?.data?.[0]?.ctVal);
    // Null means "we do not know", and the panels must say so. Returning 1 here
    // used to turn every contract count into a coin count that looked measured.
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

/**
 * One OKX print size in coins. Without a contract value the raw contract count is
 * the only true number, so it is passed through and the panel names the unit.
 */
export function printSize(raw: number, ctVal: number | null): number {
  return ctVal === null || !Number.isFinite(ctVal) || ctVal <= 0 ? raw : raw * ctVal;
}

/** What the sizes on a panel are counting. */
export function sizeUnit(ctVal: number | null): "coins" | "contracts" {
  return ctVal === null || !Number.isFinite(ctVal) || ctVal <= 0 ? "contracts" : "coins";
}

export interface TapeStatus { connected: boolean; venue: string; reconnects: number; gapFilled: number; note: string | null }
export interface TapeHandle { close: () => void }

/** Which venue a print came from. */
export type TapeVenue = "OKX" | "BITGET";

/**
 * One OKX swap trades frame, in coins. Rows without a positive price and a finite size and time are skipped
 * rather than guessed at.
 */
export function parseOkxTrades(rows: unknown, ctVal: number | null): Trade[] {
  if (!Array.isArray(rows)) return [];
  const out: Trade[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const price = Number(r?.px), sz = Number(r?.sz), time = Number(r?.ts);
    if (!(price > 0) || !Number.isFinite(sz) || !Number.isFinite(time)) continue;
    out.push({ id: Number(r?.tradeId ?? time), price, qty: printSize(sz, ctVal), time, isSell: r?.side === "sell", venue: "OKX" });
  }
  return out;
}

/**
 * One Bitget v2 public trade frame, in coins. Bitget reports the base-coin size already, so no contract value is
 * applied here; applying OKX's contract value to it would inflate every Bitget size.
 *
 * A print whose aggressor side is missing is dropped, not assumed. Guessing the side from the tick direction or
 * from price against the mid would corrupt every buy and sell bucket the print touches, and the cell would still
 * look like a measurement. The page counts what Bitget actually delivered with a side.
 */
export function parseBitgetTrades(rows: unknown): Trade[] {
  if (!Array.isArray(rows)) return [];
  const out: Trade[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const price = Number(r?.price), size = Number(r?.size), time = Number(r?.ts);
    const side = r?.side;
    if (side !== "buy" && side !== "sell") continue;
    if (!(price > 0) || !Number.isFinite(size) || !Number.isFinite(time)) continue;
    out.push({ id: time * 1000 + out.length, price, qty: size, time, isSell: side === "sell", venue: "BITGET" });
  }
  return out;
}

/** The websocket address and subscribe frame for a venue's public trade channel. */
export function streamSpec(venue: TapeVenue, coin: string): { url: string; subscribe: unknown } {
  if (venue === "BITGET") {
    return {
      url: "wss://ws.bitget.com/v2/ws/public",
      subscribe: { op: "subscribe", args: [{ instType: "USDT-FUTURES", channel: "trade", instId: `${coin}USDT` }] },
    };
  }
  return {
    url: "wss://ws.okx.com:8443/ws/v5/public",
    subscribe: { op: "subscribe", args: [{ channel: "trades", instId: `${coin}-USDT-SWAP` }] },
  };
}

/**
 * Open a live trade stream for one perp on one venue and hand every print batch to `onPrints`. Each print carries
 * its venue. OKX backfills the gap from its REST history on reconnect; Bitget has no backfill here, so its prints
 * start when the stream does and the page says so rather than implying a covered window.
 */
export function openTradeStream(
  venue: TapeVenue,
  coin: string,
  ctVal: number | null,
  onPrints: (batch: Trade[]) => void,
  onStatus: (s: TapeStatus) => void,
): TapeHandle {
  let ws: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let timer: number | null = null;
  let reconnects = 0;
  let gapFilled = 0;
  const label = venue === "BITGET" ? "Bitget" : "OKX";
  const status = (s: Partial<TapeStatus>) => onStatus({ connected: false, venue: label, reconnects, gapFilled, note: null, ...s });

  const backfill = async () => {
    if (venue !== "OKX") return;
    try {
      const r = await fetchPerpTrades(coin);
      if (r.trades.length) { gapFilled += r.trades.length; onPrints(r.trades.map((t) => ({ ...t, venue: "OKX" as const }))); }
    } catch { /* the panel keeps saying how far the buffer reaches */ }
  };

  const retry = () => {
    if (closed) return;
    reconnects += 1;
    const wait = backoffMs(attempt++);
    status({ note: `reconnecting in ${Math.round(wait / 1000)}s` });
    timer = window.setTimeout(() => { void backfill(); connect(); }, wait);
  };

  const spec = streamSpec(venue, coin);

  const connect = () => {
    if (closed) return;
    try { ws = new WebSocket(spec.url); }
    catch (e) { status({ note: `socket failed: ${String((e as Error).message || e).slice(0, 40)}` }); retry(); return; }
    ws.onopen = () => {
      attempt = 0;
      ws?.send(JSON.stringify(spec.subscribe));
      status({ connected: true });
    };
    ws.onmessage = (ev) => {
      try {
        const j = JSON.parse(String(ev.data));
        const batch = venue === "BITGET" ? parseBitgetTrades(j?.data) : parseOkxTrades(j?.data, ctVal);
        if (batch.length) onPrints(batch);
      } catch { /* a malformed frame is skipped, never guessed at */ }
    };
    ws.onclose = () => { if (!closed) { status({ note: "stream closed" }); retry(); } };
    ws.onerror = () => { if (!closed) status({ note: "stream error" }); };
  };

  connect();
  return { close: () => { closed = true; if (timer) window.clearTimeout(timer); try { ws?.close(); } catch { /* already gone */ } } };
}

/** The OKX perp tape on its own. The chart opens exactly this one. */
export function openPerpTape(
  coin: string,
  ctVal: number | null,
  onPrints: (batch: Trade[]) => void,
  onStatus: (s: TapeStatus) => void,
): TapeHandle {
  return openTradeStream("OKX", coin, ctVal, onPrints, onStatus);
}
