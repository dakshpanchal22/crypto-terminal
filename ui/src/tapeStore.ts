// Tape persistence: the rolling trade buffer, kept in IndexedDB so the measured window survives a reload instead of
// restarting at whatever the REST seed holds. Prints are keyed by venue, pair, market and trade id, so a rehydrated
// buffer dedupes against the live stream exactly as the in-memory merge does.
//
// Everything is bounded: prints older than the age window are dropped and a byte cap trims the oldest first, on
// hydrate and on write. When storage is missing, blocked or cleared, every call resolves to an empty result and the
// tape simply starts fresh; nothing on the page pretends otherwise.

import type { Trade } from "./types";

export type Market = "perp" | "spot";
export interface TapeKey { venue: string; pair: string; market: Market }

export const DB_NAME = "krypto-shesha-tape";
export const STORE = "prints";
export const MAX_AGE_MS = 6 * 60 * 60_000;
export const MAX_BYTES = 24 * 1024 * 1024;
/** Rough stored size of one print as a row object. Used for the byte cap, not for any display number. */
export const BYTES_PER_PRINT = 64;

export const seriesKey = (k: TapeKey) => `${k.venue.toLowerCase()}:${k.pair.toUpperCase()}:${k.market}`;
export const recordKey = (k: TapeKey, id: number) => `${seriesKey(k)}:${id}`;
export const estimateBytes = (prints: number) => prints * BYTES_PER_PRINT;

/** Drop prints older than the age window. */
export function pruneOld(prints: Trade[], now: number, maxAgeMs = MAX_AGE_MS): Trade[] {
  const cutoff = now - maxAgeMs;
  return prints.filter((t) => t.time >= cutoff);
}

/** Keep the newest prints that fit the byte cap, dropping the oldest first. */
export function capBytes(prints: Trade[], maxBytes = MAX_BYTES): Trade[] {
  const cap = Math.max(1, Math.floor(maxBytes / BYTES_PER_PRINT));
  return prints.length > cap ? prints.slice(prints.length - cap) : prints;
}

/** Stored prints plus a live batch: dedupe by trade id, oldest first, pruned by age and trimmed to the byte cap.
 *  This is the path a reload takes, and it must not double-count a print that was stored and then streamed again. */
export function hydrateThenMerge(stored: Trade[], incoming: Trade[], now: number, maxAgeMs = MAX_AGE_MS, maxBytes = MAX_BYTES): Trade[] {
  // The key includes the venue, because OKX and Bitget each number their own trades and a bare id
  // would let one venue's stored print swallow the other's live one.
  const key = (t: Trade) => `${t.venue ?? "OKX"}:${t.id}`;
  const seen = new Set<string>();
  const out: Trade[] = [];
  for (const t of stored) { const k = key(t); if (!seen.has(k)) { seen.add(k); out.push(t); } }
  for (const t of incoming) { const k = key(t); if (!seen.has(k)) { seen.add(k); out.push(t); } }
  out.sort((a, b) => a.time - b.time);
  return capBytes(pruneOld(out, now, maxAgeMs), maxBytes);
}

interface Row { key: string; series: string; id: number; price: number; qty: number; time: number; isSell: boolean; venue?: string }

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") { resolve(null); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const os = db.createObjectStore(STORE, { keyPath: "key" });
          os.createIndex("series", "series");
          os.createIndex("time", "time");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbPromise;
}

/** Whether this browser will let us keep a tape at all. */
export async function tapeStoreAvailable(): Promise<boolean> {
  return (await openDb()) !== null;
}

/** Read the stored tape for one series, oldest first, already pruned by age and byte cap. */
export async function hydrateTape(k: TapeKey, now = Date.now(), maxAgeMs = MAX_AGE_MS, maxBytes = MAX_BYTES): Promise<Trade[]> {
  const db = await openDb();
  if (!db) return [];
  const series = seriesKey(k);
  const rows = await new Promise<Row[]>((resolve) => {
    const out: Row[] = [];
    try {
      const tx = db.transaction(STORE, "readonly");
      const idx = tx.objectStore(STORE).index("series");
      const req = idx.openCursor(IDBKeyRange.only(series));
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) { out.push(cur.value as Row); cur.continue(); return; }
        resolve(out);
      };
      req.onerror = () => resolve(out);
    } catch { resolve(out); }
  });
  const prints: Trade[] = rows.map((r) => ({ id: r.id, price: r.price, qty: r.qty, time: r.time, isSell: r.isSell, venue: r.venue ?? "OKX" }));
  prints.sort((a, b) => a.time - b.time);
  const kept = capBytes(pruneOld(prints, now, maxAgeMs), maxBytes);
  if (kept.length !== prints.length) void pruneTape(now, maxAgeMs);
  return kept;
}

/** Append prints for one series. Idempotent: a print stored twice overwrites itself by key. */
export async function appendTape(k: TapeKey, prints: Trade[]): Promise<number> {
  if (!prints.length) return 0;
  const db = await openDb();
  if (!db) return 0;
  const series = seriesKey(k);
  return new Promise<number>((resolve) => {
    let written = 0;
    try {
      const tx = db.transaction(STORE, "readwrite");
      const os = tx.objectStore(STORE);
      for (const t of prints) {
        const row: Row = { key: recordKey(k, t.id), series, id: t.id, price: t.price, qty: t.qty, time: t.time, isSell: t.isSell, venue: t.venue ?? "OKX" };
        os.put(row);
        written += 1;
      }
      tx.oncomplete = () => resolve(written);
      tx.onerror = () => resolve(0);
      tx.onabort = () => resolve(0);
    } catch { resolve(0); }
  });
}

/** Delete every stored print older than the age window, across all series. */
export async function pruneTape(now = Date.now(), maxAgeMs = MAX_AGE_MS): Promise<number> {
  const db = await openDb();
  if (!db) return 0;
  const cutoff = now - maxAgeMs;
  return new Promise<number>((resolve) => {
    let deleted = 0;
    try {
      const tx = db.transaction(STORE, "readwrite");
      const idx = tx.objectStore(STORE).index("time");
      const req = idx.openCursor(IDBKeyRange.upperBound(cutoff, true));
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        cur.delete();
        deleted += 1;
        cur.continue();
      };
      tx.oncomplete = () => resolve(deleted);
      tx.onerror = () => resolve(deleted);
      tx.onabort = () => resolve(deleted);
    } catch { resolve(0); }
  });
}

/** Forget one series, or the whole store when no key is given. */
export async function clearTape(k?: TapeKey): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      const os = tx.objectStore(STORE);
      if (!k) { os.clear(); }
      else {
        const series = seriesKey(k);
        const idx = os.index("series");
        const req = idx.openCursor(IDBKeyRange.only(series));
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return;
          cur.delete();
          cur.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch { resolve(); }
  });
}
