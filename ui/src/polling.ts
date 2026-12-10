// Background polling, and the screen it feeds.
//
// A hidden panel keeps its effects running. Shell hides the whole terminal with display:none while a
// section page is open, and the terminal's own tabs swap what is drawn without unmounting the page, so
// an effect that owns a timer keeps reading the exchanges for a panel nobody is looking at. Every poll
// that only feeds a panel asks this first.
import { createContext, useContext } from "react";

export const ScreenContext = createContext(true);

/** True when the panel around this component is actually drawn. */
export function useOnScreen(): boolean {
  return useContext(ScreenContext);
}

export const CHART_REFRESH_MS = 20_000;
export const BARS_ONLY_REFRESH_MS = 60_000;

export type TerminalTab = "chart" | "backtest" | "cloud" | "ai";

/**
 * How often the newest candles need re-reading, or null when nothing reads them.
 *
 * The chart is the only thing that needs the 20-second cadence. The signal panel and the alert rules
 * read the same candles and stay honest at a minute, and they are on screen on the Backtest tab and
 * keep working while another section is open, so a hidden chart drops to that minute rather than
 * stopping. With neither panel on there is no reader left and the timer stops; the first read after
 * the chart comes back runs immediately.
 */
export function candleRefreshMs(tab: TerminalTab, barsReaderOn: boolean, terminalVisible = true): number | null {
  // Only a chart that is actually on screen earns the fast read. A section page hides the panels too,
  // but the alert rules inside them keep running, so the bars they read keep coming at the slow cadence.
  if (terminalVisible && tab === "chart") return CHART_REFRESH_MS;
  return barsReaderOn ? BARS_ONLY_REFRESH_MS : null;
}
