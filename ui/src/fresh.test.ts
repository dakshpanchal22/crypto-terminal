import { describe, expect, it } from "vitest";
import { freshness, hhmmss } from "./format";

describe("panel freshness", () => {
  it("says nothing was read yet rather than showing a fake time", () => {
    expect(freshness(null, Date.now())).toEqual({ text: "reading...", stale: false });
  });
  it("prints the read time, the refresh cadence and flags a stalled panel", () => {
    const at = Date.UTC(2026, 11, 9, 20, 58, 34);
    const fresh = freshness(at, at + 30_000, { every: "every minute", staleAfterMs: 180_000 });
    expect(fresh.stale).toBe(false);
    expect(fresh.text).toContain("refreshes every minute");
    const stale = freshness(at, at + 400_000, { every: "every minute", staleAfterMs: 180_000 });
    expect(stale.stale).toBe(true);
    expect(stale.text).toContain("stale");
  });
  it("formats the clock consistently", () => {
    expect(hhmmss(Date.UTC(2026, 11, 9, 20, 5, 4))).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });
});
