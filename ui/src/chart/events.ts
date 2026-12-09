// Events pinned to the candles: perpetual funding times and the headlines the site already ingests.
// Everything here is a real timestamp from a real source; nothing is placed by guesswork. A headline whose
// published time falls between two bars is pinned to the bar that contains it, and the chart says so.

import { matchSymbol, type NewsItem } from "../news";

export type EventKind = "funding" | "announcement" | "news";
export interface ChartEvent { time: number; kind: EventKind; label: string; link?: string }

const FUNDING_MS = 8 * 3600 * 1000; // perpetual funding settles every 8 hours, on the UTC clock

/** Funding settlements at 00:00, 08:00 and 16:00 UTC between two times (both in seconds). */
export function fundingTimes(fromSec: number, toSec: number): ChartEvent[] {
  if (!(toSec > fromSec)) return [];
  const first = Math.ceil(fromSec / (FUNDING_MS / 1000)) * (FUNDING_MS / 1000);
  const out: ChartEvent[] = [];
  for (let t = first; t <= toSec; t += FUNDING_MS / 1000) {
    const d = new Date(t * 1000);
    out.push({ time: t, kind: "funding", label: `Funding ${String(d.getUTCHours()).padStart(2, "0")}:00 UTC` });
  }
  return out;
}

/** Headlines for this pair's coin that fall inside the window, pinned to the bar that contains them. */
export function newsEvents(items: NewsItem[] | null | undefined, symbol: string, fromSec: number, toSec: number, max = 40): ChartEvent[] {
  const out: ChartEvent[] = [];
  for (const it of items ?? []) {
    if (!it.published || !Number.isFinite(it.published)) continue;
    const sec = Math.floor(it.published / 1000);
    if (sec < fromSec || sec > toSec) continue;
    if (!matchSymbol(it, symbol)) continue;
    const announcement = /announcement|status|listing/i.test(it.source);
    out.push({ time: sec, kind: announcement ? "announcement" : "news", label: it.title, link: it.link || undefined });
  }
  return out.sort((a, b) => b.time - a.time).slice(0, max);
}

/** Both kinds together, newest first, with one marker per kind per bar so the axis cannot flood. */
export function chartEvents(items: NewsItem[] | null | undefined, symbol: string, fromSec: number, toSec: number): ChartEvent[] {
  const all = [...fundingTimes(fromSec, toSec), ...newsEvents(items, symbol, fromSec, toSec)];
  const seen = new Set<string>();
  const out: ChartEvent[] = [];
  for (const e of all) {
    const key = `${e.kind}:${e.time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out.sort((a, b) => a.time - b.time);
}

export const EVENT_CODE: Record<EventKind, string> = { funding: "F", announcement: "A", news: "N" };
