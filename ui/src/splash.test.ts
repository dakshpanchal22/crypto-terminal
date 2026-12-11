import { describe, expect, it } from "vitest";
import { bootStage, canDismiss, MAX_MS, MIN_MS } from "./splash";

describe("bootStage", () => {
  it("moves forward as the app gets ready", () => {
    const a = bootStage(false, false);
    const b = bootStage(true, false);
    const c = bootStage(true, true);
    expect(a.progress).toBeLessThan(b.progress);
    expect(b.progress).toBeLessThan(c.progress);
    expect(c).toEqual({ progress: 1, label: "Ready" });
  });
  it("has a label for every state", () => {
    for (const x of [bootStage(false, false), bootStage(true, false), bootStage(false, true), bootStage(true, true)]) {
      expect(x.label.length).toBeGreaterThan(0);
      expect(x.progress).toBeGreaterThan(0);
      expect(x.progress).toBeLessThanOrEqual(1);
    }
  });
});

describe("canDismiss", () => {
  it("waits for the minimum time even when ready early", () => {
    expect(canDismiss(300, true)).toBe(false);
    expect(canDismiss(MIN_MS, true)).toBe(true);
  });
  it("waits for readiness after the minimum", () => {
    expect(canDismiss(MIN_MS + 1000, false)).toBe(false);
  });
  it("always gives up at the maximum", () => {
    expect(canDismiss(MAX_MS, false)).toBe(true);
    expect(canDismiss(MAX_MS + 5000, false)).toBe(true);
  });
  it("min is shorter than max", () => {
    expect(MIN_MS).toBeLessThan(MAX_MS);
  });
  it("keeps the brand moment short and treats the maximum as a trap-preventer", () => {
    expect(MIN_MS).toBeLessThanOrEqual(1200);
    // The maximum is only there so a broken app cannot trap a visitor; on a slow connection the intro should stay
    // until the app is ready rather than drop to a blank page, so it is not a two second target.
    expect(MAX_MS).toBeGreaterThanOrEqual(8000);
    expect(MAX_MS).toBeLessThanOrEqual(15000);
    expect(canDismiss(MAX_MS, false)).toBe(true);
  });
});
