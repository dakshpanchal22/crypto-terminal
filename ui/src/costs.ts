// What a trade actually costs, for the backtester.
//
// Two separate things live here, and they are measured differently on purpose:
//
//   FEES come from each venue's own published schedule. They are read off the venue's page, dated, and stored as
//   presets. Your real rate depends on your tier and on whether the order rests in the book (maker) or takes what
//   is there (taker), so every preset can be overridden in the panel. A preset is a starting point, not a truth.
//
//   SLIPPAGE is not a constant here. It is half the tightest spread the venues are quoting right now, read live
//   when the test runs. That is still an assumption (it does not model size walking the book, and today's spread
//   is not the spread during the test window), but it is an assumption with a number and a source attached rather
//   than a guessed 5 bps. When no venue answers, the panel says the number is a stated fallback, not a measurement.

import { VENUES, parseBitgetSpot, parseCoinbaseSpot, parseGateSpot, parseKrakenSpot, parseOkxSpot, type SpotQuote } from "./spotVenues";

/** The day every fee below was read from the venue's own page. */
export const FEES_CHECKED = "2026-12-10";

export interface FeePreset {
  id: string;
  venue: string;
  /** Percent of notional, so 0.1 means 0.1%. */
  makerPct: number;
  takerPct: number;
  /** Where the number came from, in words the panel can print. */
  source: string;
}

// Standard (lowest-tier) spot rates, read from each venue's own fee page on FEES_CHECKED.
// Coinbase is deliberately absent: its Advanced Trade fee table is behind a sign-in, so there is no public
// number to quote and inventing one would be worse than leaving it out.
export const FEE_PRESETS: FeePreset[] = [
  { id: "okx", venue: "OKX", makerPct: 0.08, takerPct: 0.1, source: "OKX published fee tiers, regular user" },
  { id: "bitget", venue: "Bitget", makerPct: 0.1, takerPct: 0.1, source: "Bitget VIP 0 (0.08% with the BGB discount)" },
  { id: "gate", venue: "Gate", makerPct: 0.1, takerPct: 0.1, source: "Gate VIP0 (0.09% with GT)" },
  { id: "kraken", venue: "Kraken", makerPct: 0.4, takerPct: 0.8, source: "Kraken spot Tier 1, $0+ 30-day volume" },
];

export type FeeMode = "taker" | "maker";

/** Fee in basis points for a preset, or null when the preset does not exist. */
export function feeBpsFor(presetId: string, mode: FeeMode): number | null {
  const p = FEE_PRESETS.find((x) => x.id === presetId);
  if (!p) return null;
  return (mode === "maker" ? p.makerPct : p.takerPct) * 100;
}

export interface SpreadReading {
  venue: string;
  /** Bid-ask spread in basis points of the mid. */
  spreadBps: number;
}

export interface SlippageModel {
  /** Basis points charged per execution by the test. */
  bps: number;
  /** True when bps came from a live spread; false when it is the stated fallback. */
  measured: boolean;
  /** True when the spread it came from is so tight that it only describes the top of the book. */
  implausiblyTight: boolean;
  /** Venues that gave a two-sided quote, tightest first. */
  readings: SpreadReading[];
  /** Venues that did not answer, with the reason. */
  failed: string[];
  /** One sentence for the panel: what was used and why. */
  basis: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A spread of 0.002 bps printed as "0 bps" reads as free trading, which is the one thing this model must never
 * look like. Below a hundredth of a basis point the number is shown with enough places to be visibly non-zero,
 * and below a thousandth it says so instead of rounding to zero.
 */
export function fmtBps(n: number): string {
  if (!Number.isFinite(n)) return "-";
  if (n === 0) return "0";
  if (n >= 0.01) return String(round2(n));
  if (n >= 0.001) return n.toFixed(3);
  return "<0.001";
}

/**
 * Half the tightest spread is what crossing the book costs once, assuming the mid is the fair price. This is the
 * narrowest honest reading of "slippage" and it is reported with the venue it came from, so nobody has to guess
 * where the number was born.
 */
/** Below this, the spread only describes one tick at the top of the book, not what a real order pays. */
export const TIGHT_SPREAD_BPS = 0.1;

export function slippageFromSpread(readings: SpreadReading[], fallbackBps = 5, failed: string[] = []): SlippageModel {
  // A spread of zero is not free trading: it is a rounded or stale quote. Taking it would let one degenerate
  // ticker set the cost of every fill to nothing, which silently flatters every result the panel prints. So the
  // reading is dropped and the next venue with a real spread is used instead.
  const good = readings.filter((r) => Number.isFinite(r.spreadBps) && r.spreadBps > 0).slice().sort((a, b) => a.spreadBps - b.spreadBps);
  if (!good.length) {
    // Free execution must not be reachable by accident, so this is a stated number with a reason, never zero.
    return {
      bps: fallbackBps,
      measured: false,
      implausiblyTight: false,
      readings: [],
      failed,
      basis:
        `No venue returned a usable two-sided quote (a bid equal to the ask is a rounded or stale quote, not a free trade), ` +
        `so this run charges a stated ${fallbackBps} bps rather than nothing. That is a conservative placeholder, not a measurement.`,
    };
  }
  const tightest = good[0];
  // Kept unrounded: rounding a sub-hundredth spread to two places turns a real number into a zero, which is the
  // free-execution reading this function exists to prevent.
  const bps = tightest.spreadBps / 2;
  const others = good.slice(1).map((r) => `${r.venue} ${fmtBps(r.spreadBps)} bps`);
  const tight = bps < TIGHT_SPREAD_BPS;
  return {
    bps,
    measured: true,
    implausiblyTight: tight,
    readings: good,
    failed,
    basis:
      `Slippage is half the tightest usable live spread: ${fmtBps(tightest.spreadBps)} bps on ${tightest.venue} when this test ran, so ${fmtBps(bps)} bps per execution` +
      (others.length ? ` (others: ${others.join(", ")}).` : ".") +
      (tight
        ? " That is under a tenth of a basis point, which is the top of the book only: it is the cost of one tick, not the cost of trading a real size, which pays more."
        : "") +
      " That is today's spread, not the spread during the test window, and it does not model order size walking the book.",
  };
}

const PARSERS: Record<string, (j: any, symbol: string, at: number) => SpotQuote> = {
  okx: parseOkxSpot,
  bitget: parseBitgetSpot,
  gate: parseGateSpot,
  kraken: parseKrakenSpot,
  coinbase: parseCoinbaseSpot,
};

/**
 * Read every venue's public ticker and turn it into a spread. Runs in the browser, so a venue that refuses this
 * origin simply shows up as failed rather than as a zero spread.
 */
export async function readLiveSpreads(base: string): Promise<{ readings: SpreadReading[]; failed: string[] }> {
  const at = Date.now();
  const rows = await Promise.all(
    VENUES.map(async (def) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const r = await fetch(def.url(base), { signal: ctrl.signal });
        if (!r.ok) throw new Error(`http ${r.status}`);
        const q = PARSERS[def.id](await r.json(), base, at);
        if (q.error) throw new Error(q.error);
        if (q.bid === null || q.ask === null || q.ask <= 0 || q.bid <= 0) throw new Error("no two-sided quote");
        const mid = (q.bid + q.ask) / 2;
        return { venue: def.name, spreadBps: ((q.ask - q.bid) / mid) * 10_000, error: null as string | null };
      } catch (e) {
        return { venue: def.name, spreadBps: NaN, error: String((e as Error)?.message ?? e).slice(0, 60) };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return {
    readings: rows.filter((r) => !r.error && Number.isFinite(r.spreadBps)).map((r) => ({ venue: r.venue, spreadBps: r.spreadBps })),
    failed: rows.filter((r) => r.error).map((r) => `${r.venue} (${r.error})`),
  };
}

/** Base asset of a pair, so BTCUSDT asks the venues about BTC. */
export function baseOf(symbol: string): string {
  return symbol.replace(/(USDT|USDC|USD|BUSD|TRY|EUR)$/i, "").toUpperCase();
}
