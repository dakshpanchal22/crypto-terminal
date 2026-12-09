// Saved workspaces, watchlists, panel visibility and theme. Stored only in this browser (localStorage).
import { CHART_TYPES, isPair, type ChartType } from "./chartTools";

export type Indicators = { ema20: boolean; ema50: boolean; sma200: boolean; bb: boolean; vwap: boolean; vprofile: boolean; supertrend: boolean; donchian: boolean; keltner: boolean; ichimoku: boolean; pivots: boolean; atr: boolean; stoch: boolean; obv: boolean; adx: boolean; cci: boolean; willr: boolean; mfi: boolean; roc: boolean; srsi: boolean; cmf: boolean; psar: boolean; sessions: boolean; patterns: boolean; vpsetups: boolean; hma: boolean; volume: boolean; delta: boolean; bigprints: boolean; events: boolean; rsi: boolean; macd: boolean };
export const DEFAULT_IND: Indicators = { ema20: true, ema50: true, sma200: false, bb: true, vwap: false, vprofile: false, supertrend: false, donchian: false, keltner: false, ichimoku: false, pivots: false, atr: false, stoch: false, obv: false, adx: false, cci: false, willr: false, mfi: false, roc: false, srsi: false, cmf: false, psar: false, sessions: false, patterns: false, vpsetups: false, hma: false, volume: true, delta: false, bigprints: false, events: false, rsi: false, macd: false };
export const IND_LABELS: Record<keyof Indicators, string> = { ema20: "EMA20", ema50: "EMA50", sma200: "SMA200", bb: "Bollinger", vwap: "VWAP", vprofile: "Vol profile", supertrend: "Supertrend", donchian: "Donchian", keltner: "Keltner", ichimoku: "Ichimoku", pivots: "Pivots", atr: "ATR", stoch: "Stoch", obv: "OBV", adx: "ADX", cci: "CCI", willr: "Williams %R", mfi: "MFI", roc: "ROC", srsi: "Stoch RSI", cmf: "CMF", psar: "Parabolic SAR", sessions: "Session levels", patterns: "Candle patterns", vpsetups: "VP setups", hma: "HMA21", volume: "Volume", delta: "Cum delta", bigprints: "Big prints", events: "Events", rsi: "RSI", macd: "MACD" };

export const PANELS = ["watchlist", "signal", "alerts", "paper", "orderbook", "trades", "derivatives", "liquidations", "spot", "news", "screener", "risk", "forward"] as const;
export type PanelId = (typeof PANELS)[number];
export type PanelState = Record<PanelId, boolean>;
export const DEFAULT_PANELS: PanelState = { watchlist: true, signal: true, alerts: true, paper: false, orderbook: true, trades: true, derivatives: true, liquidations: true, spot: true, news: true, screener: true, risk: true, forward: false };

export type Workspace = { name: string; symbol: string; interval: string; chartType: ChartType; ind: Indicators; compare: string[]; panels: PanelState };
export const INTERVALS = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "3d", "1w", "1M"];

const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
export function sanitizeInd(v: unknown): Indicators {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const r = { ...DEFAULT_IND };
  for (const k of Object.keys(r) as (keyof Indicators)[]) r[k] = bool(o[k], r[k]);
  return r;
}
export function sanitizePanels(v: unknown): PanelState {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const r = { ...DEFAULT_PANELS };
  for (const k of PANELS) r[k] = bool(o[k], r[k]);
  return r;
}
/** Accepts anything read from storage and returns a safe workspace or null. */
export function sanitizeWorkspace(v: unknown): Workspace | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 40) : "";
  if (!name) return null;
  const symbol = typeof o.symbol === "string" && isPair(o.symbol) ? o.symbol : "BTCUSDT";
  const interval = typeof o.interval === "string" && INTERVALS.includes(o.interval) ? o.interval : "5m";
  const chartType = CHART_TYPES.some((c) => c.id === o.chartType) ? (o.chartType as ChartType) : "candles";
  const compare = (Array.isArray(o.compare) ? o.compare : typeof o.compare === "string" ? [o.compare] : []).filter((s): s is string => typeof s === "string" && isPair(s)).slice(0, 3);
  return { name, symbol, interval, chartType, ind: sanitizeInd(o.ind), compare, panels: sanitizePanels(o.panels) };
}
export function upsertWorkspace(list: Workspace[], w: Workspace): Workspace[] {
  return [...list.filter((x) => x.name !== w.name), w].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 30);
}

export type Watchlists = Record<string, string[]>;
export const DEFAULT_LISTS: Watchlists = { Main: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"] };
export function sanitizeLists(v: unknown): Watchlists {
  const out: Watchlists = {};
  if (v && typeof v === "object") {
    for (const [name, syms] of Object.entries(v as Record<string, unknown>)) {
      if (!name.trim() || !Array.isArray(syms)) continue;
      out[name.trim().slice(0, 30)] = [...new Set(syms.filter((s): s is string => typeof s === "string" && isPair(s)))].slice(0, 40);
    }
  }
  return Object.keys(out).length ? out : { ...DEFAULT_LISTS };
}

function read<T>(key: string, fallback: T): unknown {
  try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : fallback; } catch { return fallback; }
}
function write(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked or full */ } }

export const loadWorkspaces = (): Workspace[] => { const r = read<unknown[]>("ks.workspaces.v1", []); return Array.isArray(r) ? r.map(sanitizeWorkspace).filter((w): w is Workspace => !!w) : []; };
export const saveWorkspaces = (l: Workspace[]) => write("ks.workspaces.v1", l);
export const loadLists = (): Watchlists => sanitizeLists(read("ks.watchlists.v1", DEFAULT_LISTS));
export const saveLists = (l: Watchlists) => write("ks.watchlists.v1", l);
export const loadPanels = (): PanelState => sanitizePanels(read("ks.panels.v1", {}));
export const savePanels = (p: PanelState) => write("ks.panels.v1", p);
