// Basis and carry: the perp-versus-spot gap and the funding you would collect
// holding one against the other.
//
// Everything here is measured public data with its timestamps attached. The
// fee figure is an assumption and is labelled as one. Nothing here is a trade
// recommendation: it is arithmetic over two quotes and a funding rate.
//
// Two things this deliberately does not model, because they cannot be measured
// from a ticker: execution (you get the price you get, and the basis can move
// while you are filling two legs) and the fact that funding flips.

export interface SpotLeg {
  venue: string; // "OKX", "Bitget", "Gate", "Kraken", "Coinbase"
  last: number | null;
  at: number; // ms since 1970, when this quote was read
  quoteCcy: "USDT" | "USD"; // USD and USDT are different assets, so they are not interchangeable
}

export interface PerpLeg {
  venue: string; // "Binance", "OKX", "Bitget", "Bybit"
  mark: number | null;
  fundingRate: number | null; // per funding interval, as a fraction
  intervalHours: number; // the venue's own funding interval: 8h and 1h are not comparable
  at: number;
  error: string | null; // why the venue gave nothing at all: blocked, refused, timed out
}

export interface CarryRow {
  perpVenue: string;
  /** The browser's own error text, kept for a tooltip: the panel speaks in its own voice, the tooltip keeps the detail. */
  rawError?: string | null;
  spotVenue: string;
  sameVenue: boolean; // true when both legs came from one exchange's own books
  spotCcy: "USDT" | "USD" | null; // the spot leg's quote currency, against a USDT-quoted perp
  ccyMismatch: boolean; // true when the only spot quote available is USD, not USDT
  perp: number | null;
  perpAt: number | null;
  spot: number | null;
  spotAt: number | null;
  basisBps: number | null; // (perp - spot) / spot, in basis points
  fundingRate: number | null;
  intervalHours: number;
  fundingApr: number | null; // annualised funding as a fraction, signed
  feeDragApr: number; // annualised cost of the round trip, from the stated assumption
  carryApr: number | null; // fundingApr - feeDragApr
  carryNote: string; // plain words for what the carry column means on this row
  error: string | null; // why this row could not be computed
}

/** Assumed taker fee per leg. Four legs (spot in, perp short, then out of both) = 0.20%. */
export const FEE_PER_LEG = 0.0005;
export const ROUND_TRIP_FEE = FEE_PER_LEG * 4;
/** Holding period the one-off fee is spread over, in days. */
export const HOLD_DAYS = 30;

/** Funding per interval, scaled to a year. An 8-hour and a 1-hour rate are only comparable after this. */
export function annualiseFunding(rate: number, intervalHours: number): number {
  if (!Number.isFinite(rate) || !Number.isFinite(intervalHours) || intervalHours <= 0) return NaN;
  return rate * (24 / intervalHours) * 365;
}

/** Perp premium over spot in basis points. Null when either leg is missing or the spot is not positive. */
export function basisBps(perp: number | null, spot: number | null): number | null {
  if (perp === null || spot === null || !Number.isFinite(perp) || !Number.isFinite(spot) || spot <= 0) return null;
  return ((perp - spot) / spot) * 10_000;
}

/** The one-off round trip, spread over the stated hold, as an annual rate. */
export function feeDragApr(roundTripFee = ROUND_TRIP_FEE, holdDays = HOLD_DAYS): number {
  if (!Number.isFinite(holdDays) || holdDays <= 0) return NaN;
  return roundTripFee * (365 / holdDays);
}

/**
 * Pick the spot leg to price a perp against: the same exchange's own quote when
 * it publishes one, otherwise the freshest quote available, and the row says
 * which it was so a cross-venue basis is never mistaken for a same-venue one.
 */
export function pickSpot(perpVenue: string, spot: SpotLeg[]): SpotLeg | null {
  const usable = spot.filter((s) => s.last !== null && Number.isFinite(s.last) && (s.last as number) > 0);
  if (usable.length === 0) return null;
  // The perp is quoted in USDT, so a USDT spot leg is the only like-for-like
  // comparison. USD is a different asset: it is used only when nothing else
  // exists, and the row then says so rather than quietly mixing them.
  const likeForLike = usable.filter((s) => s.quoteCcy === "USDT");
  const pool = likeForLike.length > 0 ? likeForLike : usable;
  const same = pool.find((s) => s.venue.toLowerCase() === perpVenue.toLowerCase());
  if (same) return same;
  return [...pool].sort((a, b) => b.at - a.at)[0];
}

/** One row per perp venue: basis against the chosen spot leg, annualised funding, carry net of fees. */
export function carryRows(perp: PerpLeg[], spot: SpotLeg[], opts: { roundTripFee?: number; holdDays?: number } = {}): CarryRow[] {
  const drag = feeDragApr(opts.roundTripFee ?? ROUND_TRIP_FEE, opts.holdDays ?? HOLD_DAYS);
  return perp.map((p) => {
    const s = pickSpot(p.venue, spot);
    const spotPx = s?.last ?? null;
    const ccyMismatch = s !== null && s.quoteCcy !== "USDT";
    const bps = basisBps(p.mark, spotPx);
    const apr = p.fundingRate === null ? null : annualiseFunding(p.fundingRate, p.intervalHours);
    const fundingApr = apr === null || Number.isNaN(apr) ? null : apr;
    // Carry needs both legs: a funding rate on a venue whose mark or spot leg is
    // missing is not a carry you could have held, so it stays blank.
    const carryApr = fundingApr === null || p.mark === null || spotPx === null ? null : fundingApr - drag;
    // Two different failures, kept apart on purpose: a venue that refused from
    // this network is our environment, a venue that answered without a price is
    // our parser. Only the second one is ours to fix.
    let error: string | null = null;
    if (p.mark === null) {
      error = p.error
        ? "this venue did not answer from this browser on this network"
        : "this venue answered but returned no mark price";
    } else if (spotPx === null) error = "no spot quote to compare against";
    else if (ccyMismatch) error = "spot leg quotes USD, not USDT: this basis mixes two assets";
    return {
      perpVenue: p.venue,
      spotVenue: s?.venue ?? "-",
      sameVenue: s !== null && s.venue.toLowerCase() === p.venue.toLowerCase(),
      spotCcy: s?.quoteCcy ?? null,
      ccyMismatch,
      perp: p.mark,
      // A leg that produced no price has no read time to report: the attempt was made, but "now" would say a quote
      // is fresh when there is no quote at all.
      perpAt: p.mark !== null ? p.at : null,
      spot: spotPx,
      spotAt: spotPx !== null ? s?.at ?? null : null,
      basisBps: bps,
      fundingRate: p.fundingRate,
      intervalHours: p.intervalHours,
      fundingApr,
      feeDragApr: drag,
      carryApr,
      carryNote: carryNote(fundingApr, carryApr),
      error,
      rawError: p.error ?? null,
    };
  });
}

/**
 * What the carry number means on this row, in plain words. A negative carry is
 * not one thing: funding can be paying the wrong side, or funding can be fine
 * and the fees still eat it. Saying which keeps the column honest.
 */
export function carryNote(fundingApr: number | null, carryApr: number | null): string {
  if (fundingApr === null) return "this venue gave no funding rate";
  if (fundingApr < 0) return "funding is negative here, so a short perp pays instead of collecting";
  if (carryApr === null) return "";
  if (carryApr < 0) return "funding is positive but the fee assumption outweighs it";
  return "positive funding, above the fee assumption";
}

/**
 * Best carry first. Rows that could not be computed go last rather than
 * pretending to be zero, and ties break on the larger basis.
 */
export function rankCarry(rows: CarryRow[]): CarryRow[] {
  return [...rows].sort((a, b) => {
    if (a.carryApr === null && b.carryApr === null) return (b.basisBps ?? -Infinity) - (a.basisBps ?? -Infinity);
    if (a.carryApr === null) return 1;
    if (b.carryApr === null) return -1;
    if (b.carryApr !== a.carryApr) return b.carryApr - a.carryApr;
    return (b.basisBps ?? 0) - (a.basisBps ?? 0);
  });
}

/** Age of the older leg, in ms, so a stale quote cannot be read as a live basis. */
export function oldestLegAge(row: CarryRow, now: number): number | null {
  const stamps = [row.perpAt, row.spotAt].filter((t): t is number => typeof t === "number");
  if (stamps.length === 0) return null;
  return now - Math.min(...stamps);
}
