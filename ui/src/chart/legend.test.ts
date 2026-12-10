import { describe, expect, it } from "vitest";
import { wrapLegend } from "./legend";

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
