import { describe, expect, it } from "vitest";
import { applyPayload, buildPayload, newCode, validCode } from "./cloud";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("cloud workspace sync", () => {
  it("makes url-safe codes that pass validation", () => { const c = newCode(new Uint8Array(18).fill(251)); expect(c).toMatch(/^[A-Za-z0-9_-]+$/); expect(validCode(c)).toBe(true); expect(validCode("short")).toBe(false); });
  it("round-trips drawings and drops junk", () => {
    const a = mem();
    a.setItem("ks.draw.v1", JSON.stringify({ BTCUSDT: [{ id: "1", kind: "hline", a: { t: 1, p: 2 }, b: { t: 1, p: 2 }, color: "#fff" }, { id: "x", kind: "evil", a: 1 }] }));
    const p = buildPayload(a); expect(p.drawings.BTCUSDT).toHaveLength(1);
    const b = mem(); const r = applyPayload(JSON.parse(JSON.stringify(p)), b); expect(r.drawings).toBe(1);
    expect(JSON.parse(b.getItem("ks.draw.v1")!).BTCUSDT[0].kind).toBe("hline");
  });
  it("ignores bad symbol keys and garbage input", () => {
    const b = mem(); expect(applyPayload({ drawings: { "<script>": [{ id: "1", kind: "hline", a: { t: 1, p: 2 }, b: { t: 1, p: 2 }, color: "#fff" }] }, workspaces: "no" }, b)).toEqual({ workspaces: 0, drawings: 0 });
    expect(applyPayload(null, b).workspaces).toBe(0);
  });
});
