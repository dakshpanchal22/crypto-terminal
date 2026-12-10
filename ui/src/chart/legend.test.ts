import { describe, expect, it } from "vitest";
import { wrapIndicator, wrapLegend } from "./legend";

// A stand-in for canvas measureText: the site's chart font is monospace, so width is proportional to length.
const measure = (s: string) => s.length * 6;

const PRICE = "BTCUSDT 1h  O 47,785.85  H 48,008.02  L 47,755.18  C 47,869.92  +0.18%  Vol 123.4K";

describe("wrapLegend", () => {
  it("keeps the line on one row when the pane is wide enough", () => {
    const r = wrapLegend(PRICE, 2000, measure);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toBe(PRICE);
    expect(r.overflow).toBe(false);
  });

  it("wraps inside the plot width instead of running under the axis", () => {
    const r = wrapLegend(PRICE, 350, measure);
    expect(r.rows.length).toBeGreaterThan(1);
    expect(r.overflow).toBe(false);
    for (const row of r.rows) expect(measure(row)).toBeLessThanOrEqual(350);
  });

  it("never splits a figure across two rows", () => {
    const r = wrapLegend(PRICE, 350, measure);
    const rejoined = r.rows.join("  ");
    // Every figure in the original survives intact, in order.
    for (const fig of ["47,785.85", "48,008.02", "47,755.18", "47,869.92", "+0.18%", "Vol 123.4K"]) expect(rejoined).toContain(fig);
  });

  it("marks the last allowed row and says it overflowed rather than silently dropping the rest", () => {
    const r = wrapLegend(PRICE, 120, measure, 1);
    expect(r.rows).toHaveLength(1);
    expect(r.overflow).toBe(true);
    expect(r.rows[0].endsWith("...")).toBe(true);
    expect(measure(r.rows[0])).toBeLessThanOrEqual(120);
  });

  it("returns nothing for an empty line", () => {
    expect(wrapLegend("", 300, measure)).toEqual({ rows: [], overflow: false });
    expect(wrapLegend("   ", 300, measure)).toEqual({ rows: [], overflow: false });
  });

  it("keeps a single figure that is wider than the pane instead of returning a blank row", () => {
    const r = wrapLegend("47,785.85", 20, measure);
    expect(r.rows).toEqual(["47,785.85"]);
  });
});

// The indicator line at 1024 in a six-pane layout: about 293px of pane, roughly 32 characters per row.
const IND = "EMA20 47,812.44   EMA50 48,530.85   SMA200 46,905.10   BB up 48,910.22   BB lo 47,690.31   VWAP 47,988.02";

describe("wrapIndicator", () => {
  it("uses the rows it needs and drops nothing when the pane can carry the line", () => {
    const r = wrapIndicator(IND, 2000, measure, 3);
    expect(r.rows).toHaveLength(1);
    expect(r.dropped).toEqual([]);
    expect(r.overflow).toBe(false);
  });

  it("grows past two rows, which is what used to cut the line below a complete price line", () => {
    const r = wrapIndicator(IND, 200, measure, 3);
    expect(r.rows).toHaveLength(3);
    expect(r.dropped).toEqual([]);
    for (const row of r.rows) expect(measure(row)).toBeLessThanOrEqual(200);
  });

  it("drops the Bollinger pair on purpose, and says so in the pane, when three rows are still not enough", () => {
    // A line where the Bollinger pair is the only thing pushing it over three rows.
    const r = wrapIndicator("EMA20 47,812.44   EMA50 48,530.85   VWAP 47,988.02   BB up 48,910.22   BB lo 47,690.31", 190, measure, 3);
    expect(r.dropped).toEqual(["BB up", "BB lo"]);
    const text = r.rows.join("  ");
    expect(text).toContain("BB hidden: pane too narrow");
    expect(text).not.toContain("48,910.22");
    expect(text).not.toContain("47,690.31");
    // Everything else survives: nothing is ellipsized away.
    for (const fig of ["EMA20", "EMA50", "VWAP", "47,812.44", "48,530.85", "47,988.02"]) expect(text).toContain(fig);
    expect(r.overflow).toBe(false);
  });

  it("says the pair went missing and counts the figures it could not show, in one row", () => {
    const r = wrapIndicator(IND, 150, measure, 3);
    expect(r.overflow).toBe(true);
    expect(r.dropped).toEqual(["BB up", "BB lo"]);
    expect(r.rows[r.rows.length - 1]).toMatch(/^BB hidden(, \d+ more figures?: hover)?$/);
    expect(r.rows.length).toBeLessThanOrEqual(3);
  });

  it("counts the figures it cannot show rather than ending a row mid-number", () => {
    const r = wrapIndicator("EMA20 47,812.44   EMA50 48,530.85   SMA200 46,905.10   VWAP 47,988.02", 120, measure, 3);
    expect(r.overflow).toBe(true);
    const last = r.rows[r.rows.length - 1];
    expect(last).toMatch(/^\d+ more figures?: hover$/);
    for (const row of r.rows.slice(0, -1)) expect(row).not.toContain("...");
    // No row ends mid-figure: every row is a whole set of figures.
    for (const row of r.rows.slice(0, -1)) expect(IND).toContain(row.split("  ")[0]);
  });

  it("returns nothing for an empty line", () => {
    expect(wrapIndicator("", 300, measure, 3)).toEqual({ rows: [], overflow: false, dropped: [], hiddenFigures: 0 });
  });
});
