import { describe, expect, it } from "vitest";
import { RETRY_BACKOFF_MS, backoffMs, failureTone } from "./retry";

describe("retry backoff", () => {
  it("starts fast so a one-off 429 clears in seconds", () => {
    expect(backoffMs(0)).toBe(3_000);
  });

  it("never gets shorter as attempts pile up", () => {
    for (let i = 1; i < RETRY_BACKOFF_MS.length; i++) expect(backoffMs(i)).toBeGreaterThanOrEqual(backoffMs(i - 1));
  });

  it("caps at the last step instead of growing without bound", () => {
    const last = RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1];
    expect(backoffMs(RETRY_BACKOFF_MS.length)).toBe(last);
    expect(backoffMs(999)).toBe(last);
  });

  it("treats a nonsense attempt number as the first retry", () => {
    expect(backoffMs(-3)).toBe(3_000);
    expect(backoffMs(1.7)).toBe(8_000);
  });
});

describe("failure tone", () => {
  it("is quiet when nothing failed", () => {
    expect(failureTone(0, 9)).toBe("quiet");
  });

  it("is quiet when a few sources are down under data that still rendered", () => {
    expect(failureTone(3, 9)).toBe("quiet");
    expect(failureTone(1, 2)).toBe("quiet");
  });

  it("is loud once most sources are down", () => {
    expect(failureTone(5, 9)).toBe("loud");
    expect(failureTone(2, 3)).toBe("loud");
    expect(failureTone(9, 9)).toBe("loud");
  });

  it("is loud when the failure count arrives without a total", () => {
    expect(failureTone(1, 0)).toBe("loud");
  });
});
