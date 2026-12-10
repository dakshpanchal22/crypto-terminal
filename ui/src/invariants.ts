// The three shapes of a fake value, written down once so the next one is caught by rule rather than by a screenshot.
//
// 1. An empty field is not zero. Number("") is 0, so a blank input passed through Number() becomes a real-looking
//    zero: an "order size" of 0, a slippage of 0, a stop at 0. Blank means "not given" and stays null all the way to
//    the render, where it prints as nothing or a dash. See numberOrNull below and BacktestPanel's size field.
//
// 2. A value the panel computed is not an input. A stored run's inputs are the choices the visitor made. Anything
//    the panel derived (a slippage it resolved, a size it read off the book) is pinned separately and never matched
//    against a later visit's fields as though the visitor had typed it. See sample.ts: StoredRun.inputs versus
//    resolvedSlippageBps, and sameInputs comparing only the former.
//
// 3. A refusal is not a result. When a source declines, cannot be reached, or has no value to give, the panel says
//    so and prints no number: not a zero, not a last-known value dressed as current, not a blank cell that reads as
//    0. See Basis's "this venue did not answer from this browser on this network" and Options' maxPain returning
//    null when the chain has no open interest.
//
// The adjacent trap is a placeholder that looks like data. "Loading", "n/a" and an empty cell are not values
// either, so a panel that has not read yet must not be indistinguishable from one that read and found nothing.

/** A typed field's value, or null when the field is empty. Blank is never 0: Number("") is 0, and a field showing 0
 *  reads as a choice the visitor actually made. A non-numeric entry still comes back as NaN, so callers keep
 *  checking Number.isFinite, as BacktestPanel does. */
export function numberOrNull(raw: string): number | null {
  return raw.trim() === "" ? null : Number(raw);
}
