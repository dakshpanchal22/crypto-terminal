// Screener and heatmap over every OKX spot USDT pair (one public call, no keys).
// Volume is 24h turnover in USDT. Small coins move a lot on thin volume, so the
// default volume floor hides the noisiest ones. Research only.

export interface Row {
  symbol: string; // base coin, e.g. BTC
  last: number;
  changePct: number; // vs price 24h ago
  volUsd: number;
  rangePct: number; // (high - low) / low, percent: how wild the day was
  rangePos: number; // 0 = at the 24h low, 1 = at the 24h high
}

export type Preset = "gainers" | "losers" | "volume" | "nearHigh" | "nearLow" | "volatile";

export const PRESETS: [Preset, string][] = [
  ["gainers", "Top gainers"],
  ["losers", "Top losers"],
  ["volume", "Most volume"],
  ["nearHigh", "Near 24h high"],
  ["nearLow", "Near 24h low"],
  ["volatile", "Most volatile"],
];

// Stablecoins barely move, so they only add noise.
const STABLES = new Set(["USDC", "USDG", "DAI", "TUSD", "FDUSD", "USDD", "PYUSD", "USDE", "EURT", "USDT"]);

export function parseOkxSpot(j: any): Row[] {
  const out: Row[] = [];
  for (const d of j?.data ?? []) {
    const id = String(d?.instId ?? "");
    if (!id.endsWith("-USDT")) continue;
    const symbol = id.slice(0, -5);
    if (STABLES.has(symbol)) continue;
    const last = Number(d.last);
    const open = Number(d.open24h);
    const high = Number(d.high24h);
    const low = Number(d.low24h);
    const volUsd = Number(d.volCcy24h);
    if (![last, open, high, low].every((n) => Number.isFinite(n) && n > 0) || !Number.isFinite(volUsd) || volUsd < 0) continue;
    out.push({
      symbol,
      last,
      changePct: (last / open - 1) * 100,
      volUsd,
      rangePct: (high / low - 1) * 100,
      rangePos: high > low ? Math.min(1, Math.max(0, (last - low) / (high - low))) : 0.5,
    });
  }
  return out;
}

export function screen(rows: Row[], preset: Preset, minVolUsd: number, limit = 15): Row[] {
  const r = rows.filter((x) => x.volUsd >= minVolUsd);
  const by: Record<Preset, (a: Row, b: Row) => number> = {
    gainers: (a, b) => b.changePct - a.changePct,
    losers: (a, b) => a.changePct - b.changePct,
    volume: (a, b) => b.volUsd - a.volUsd,
    nearHigh: (a, b) => b.rangePos - a.rangePos || b.volUsd - a.volUsd,
    nearLow: (a, b) => a.rangePos - b.rangePos || b.volUsd - a.volUsd,
    volatile: (a, b) => b.rangePct - a.rangePct,
  };
  return [...r].sort(by[preset]).slice(0, limit);
}

/** Top coins by volume: the heatmap tiles. Tile weight is sqrt(volume) so BTC does not swallow the map. */
export function heatmap(rows: Row[], n = 30): { row: Row; weight: number }[] {
  const top = [...rows].sort((a, b) => b.volUsd - a.volUsd).slice(0, n);
  return top.map((row) => ({ row, weight: Math.sqrt(row.volUsd) }));
}

/** Red for down, green for up, strongest at +/-10%. Returns a CSS rgb string. */
export function heatColor(changePct: number): string {
  const k = Math.min(1, Math.abs(changePct) / 10);
  const base = 40; // dark neutral
  const strong = changePct >= 0 ? [30, 160, 90] : [200, 55, 60];
  const mix = (i: number) => Math.round(base + (strong[i] - base) * k);
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

export function formatUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
  return "$" + n.toFixed(0);
}

/** Share of the heatmap coins that are up: a rough market breadth read. */
export function breadth(rows: Row[]): { up: number; down: number; pctUp: number } {
  const up = rows.filter((r) => r.changePct > 0).length;
  const down = rows.filter((r) => r.changePct < 0).length;
  const total = up + down;
  return { up, down, pctUp: total ? (up / total) * 100 : 0 };
}

/** The venue answered, but not with the shape this panel reads. That is not an empty market. */
export class UnreadableAnswer extends Error {}

export async function fetchScreener(): Promise<Row[]> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch("https://www.okx.com/api/v5/market/tickers?instType=SPOT", { signal: ctrl.signal });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    if (!Array.isArray(j?.data)) throw new UnreadableAnswer("shape");
    return parseOkxSpot(j);
  } finally {
    clearTimeout(t);
  }
}
