import { describe, expect, it } from "vitest";
import { CONTROLS_KEY, readControlsOpen, writeControlsOpen } from "./controlsPref";

function fakeStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, v), dump: () => Object.fromEntries(m) };
}

describe("chart control stack preference", () => {
  it("starts closed for a visitor who never opened it", () => {
    expect(readControlsOpen(fakeStore())).toBe(false);
  });

  it("remembers that the visitor opened it", () => {
    const s = fakeStore();
    writeControlsOpen(s, true);
    expect(s.dump()[CONTROLS_KEY]).toBe("1");
    expect(readControlsOpen(s)).toBe(true);
  });

  it("remembers that the visitor closed it again", () => {
    const s = fakeStore({ [CONTROLS_KEY]: "1" });
    writeControlsOpen(s, false);
    expect(readControlsOpen(s)).toBe(false);
  });

  it("survives storage that throws instead of taking the page down with it", () => {
    const bad = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readControlsOpen(bad)).toBe(false);
    expect(() => writeControlsOpen(bad, true)).not.toThrow();
  });

  it("treats no storage at all as closed", () => {
    expect(readControlsOpen(null)).toBe(false);
    expect(() => writeControlsOpen(null, true)).not.toThrow();
  });
});
