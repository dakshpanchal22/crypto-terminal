import { describe, expect, it } from "vitest";
import { autoSlippage, depthFor, runModelNote, sizeFieldText, topOfBook, walkBook, walkProvenance, wholeBookSize } from "./bookWalk";
import { slippageFromSpread } from "./costs";
import type { Depth } from "./types";

const book = (bids: [string, string][], asks: [string, string][]): Depth => ({ bids, asks });

// mid = 100.00
const normal = book(
  [["99.9", "2"], ["99.8", "3"], ["99.7", "5"]],
  [["100.1", "2"], ["100.2", "3"], ["100.3", "5"]],
);

describe("topOfBook", () => {
  it("finds the mid from the best bid and ask", () => {
    expect(topOfBook(normal)).toEqual({ bid: 99.9, ask: 100.1, mid: 100 });
  });

  it("refuses a one-sided or crossed book", () => {
    expect(topOfBook(book([["99.9", "1"]], []))).toBeNull();
    expect(topOfBook(book([], [["100.1", "1"]]))).toBeNull();
    expect(topOfBook(book([["101", "1"]], [["100", "1"]]))).toBeNull();
    expect(topOfBook(null)).toBeNull();
  });
});

describe("walkBook", () => {
  it("prices a buy inside the best level at half the spread", () => {
    const r = walkBook(normal, "buy", 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // one unit at 100.1 against a mid of 100 is 10 bps
    expect(r.walk.bps).toBeCloseTo(10, 9);
    expect(r.walk.avgPrice).toBeCloseTo(100.1, 9);
    expect(r.walk.levels).toBe(1);
  });

  it("walks past the best level and averages the fill, never interpolating", () => {
    const r = walkBook(normal, "buy", 4); // 2 at 100.1, 2 at 100.2
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.walk.avgPrice).toBeCloseTo((2 * 100.1 + 2 * 100.2) / 4, 9);
    expect(r.walk.levels).toBe(2);
    expect(r.walk.bps).toBeCloseTo(((100.15 - 100) / 100) * 1e4, 9);
  });

  it("lands exactly on a level boundary without spilling into the next level", () => {
    const r = walkBook(normal, "buy", 2); // exactly the first ask
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.walk.levels).toBe(1);
    expect(r.walk.avgPrice).toBeCloseTo(100.1, 9);
  });

  it("refuses a size larger than the whole book instead of extrapolating", () => {
    const r = walkBook(normal, "buy", 11); // the asks hold 10
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain("holds 10");
    expect(r.reason).toContain("asked for 11");
  });

  it("prices a sell against the bids, symmetrically", () => {
    const r = walkBook(normal, "sell", 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.walk.avgPrice).toBeCloseTo(99.9, 9);
    expect(r.walk.bps).toBeCloseTo(10, 9);
  });

  it("handles a book with a single level", () => {
    const thin = book([["99", "1"]], [["101", "1"]]);
    const one = walkBook(thin, "buy", 1);
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.walk.levels).toBe(1);
    expect(one.walk.bps).toBeCloseTo(100, 9); // 101 against a mid of 100
    const tooBig = walkBook(thin, "buy", 2);
    expect(tooBig.ok).toBe(false);
  });

  it("refuses a thin book and a missing book rather than guessing", () => {
    expect(walkBook(book([["99.9", "0.1"]], [["100.1", "0.1"]]), "buy", 1).ok).toBe(false);
    expect(walkBook(null, "buy", 1).ok).toBe(false);
    expect(walkBook(normal, "buy", 0).ok).toBe(false);
    expect(walkBook(normal, "buy", Number.NaN).ok).toBe(false);
  });

  it("counts what the held book could fill", () => {
    expect(depthFor(normal, "buy")).toBeCloseTo(10, 9);
    expect(depthFor(normal, "sell")).toBeCloseTo(10, 9);
    expect(depthFor(null, "buy")).toBe(0);
  });

  it("names the book and the time it was read", () => {
    const r = walkBook(normal, "buy", 4);
    if (!r.ok) throw new Error("expected a walk");
    const line = walkProvenance(r.walk, "Binance", 1700000000000);
    expect(line).toContain("Binance");
    expect(line).toContain("2 levels");
    expect(line).toContain("average fill 100.15");
  });
});

describe("autoSlippage", () => {
  const readings = [
    { venue: "Bitget", spreadBps: 0.002 },
    { venue: "Gate", spreadBps: 0.04 },
  ];
  const failed: string[] = [];

  it("returns exactly the spread model's figure when no size is given", () => {
    // The guarantee that nothing already on the page moves: the default path is the old path.
    const spread = slippageFromSpread(readings, 5, failed);
    const auto = autoSlippage({ readings, failed, depth: normal, size: 0 });
    expect(auto.kind).toBe("spread");
    if (auto.kind !== "spread") return;
    expect(auto.why).toBe("no-size");
    expect(auto.bps).toBe(spread.bps);
  });

  it("falls back to the spread model when no book is held for the pair", () => {
    const spread = slippageFromSpread(readings, 5, failed);
    const auto = autoSlippage({ readings, failed, depth: null, size: 4 });
    expect(auto.kind).toBe("spread");
    if (auto.kind !== "spread") return;
    expect(auto.why).toBe("no-book");
    expect(auto.bps).toBe(spread.bps);
  });

  it("walks the book when a size and a book are both there", () => {
    const auto = autoSlippage({ readings, failed, depth: normal, size: 4 });
    expect(auto.kind).toBe("walk");
    if (auto.kind !== "walk") return;
    expect(auto.bps).toBeCloseTo(15, 9);
  });

  it("refuses instead of falling back when the size is bigger than the book", () => {
    const auto = autoSlippage({ readings, failed, depth: normal, size: 11 });
    expect(auto.kind).toBe("refused");
  });
});

describe("wholeBookSize", () => {
  it("never asks for more than the book holds, so the button cannot trip the refusal", () => {
    const d = book([["100", "0.123456789"]], [["100.02", "0.987654321"], ["100.05", "0.5"]]);
    const s = wholeBookSize(d, "buy");
    expect(s).not.toBe(null);
    expect(s!).toBeLessThanOrEqual(depthFor(d, "buy"));
    const w = walkBook(d, "buy", s!);
    expect(w.ok).toBe(true);
    if (w.ok) expect(w.walk.levels).toBe(2);
  });

  it("uses the side the order would hit", () => {
    const d = book([["99", "2"]], [["101", "0.5"]]);
    expect(wholeBookSize(d, "sell")).toBe(2);
    expect(wholeBookSize(d, "buy")).toBe(0.5);
  });

  it("is null when that side holds nothing, rather than offering a zero size", () => {
    expect(wholeBookSize(book([["100", "1"]], []), "buy")).toBe(null);
    expect(wholeBookSize(null, "buy")).toBe(null);
  });
});

describe("sizeFieldText", () => {
  it("holds the size the run used rather than the live book that moved after it", () => {
    expect(sizeFieldText(0.157, 1.2542, "")).toBe("0.157");
  });
  it("tracks the book when no run has happened yet", () => {
    expect(sizeFieldText(null, 1.2542, "")).toBe("1.2542");
  });
  it("shows what the visitor typed when neither applies", () => {
    expect(sizeFieldText(null, null, "0.5")).toBe("0.5");
  });
});

describe("runModelNote", () => {
  const spread = "Slippage is half the tightest usable live spread: 0.002 bps on Bitget, so 0.001 bps per execution. It does not model order size walking the book.";
  it("says nothing about the spread model when the run walked the book", () => {
    const note = runModelNote({ walkLine: "Slippage walked 0.157 through 20 levels.", spreadBasis: spread, size: 0.157, noBook: false });
    expect(note).toBe("Slippage walked 0.157 through 20 levels.");
    expect(note).not.toContain("half the tightest live spread");
    expect(note).not.toContain("does not model order size");
  });
  it("does not blame the visitor for a size the panel switched off", () => {
    const note = runModelNote({ walkLine: null, spreadBasis: spread, size: null, noBook: false, spreadChosen: true });
    expect(note).toContain("half the tightest usable live spread");
    // The panel chose the model, so the sentence that implies an empty field must not be there.
    expect(note).not.toContain("No order size entered");
  });
  it("explains the spread model when that is what ran, and says the size was not used", () => {
    const note = runModelNote({ walkLine: null, spreadBasis: spread, size: null, noBook: false });
    expect(note).toContain("half the tightest live spread");
    expect(note).toContain("No order size entered");
  });
  it("states the fallback when a size was asked for but no book was held", () => {
    const note = runModelNote({ walkLine: null, spreadBasis: spread, size: 2, noBook: true });
    expect(note).toContain("not holding a book");
  });
});
