// Private cloud workspace sync. A random code is the only key: anyone with the code can read and overwrite it, so it is a secret link, not an account.
import { sanitizeInd, sanitizeLists, sanitizePanels, sanitizeWorkspace, type Workspace } from "./workspace";
import { sanitizeDrawings, type Drawing } from "./chart/drawings";

export type CloudPayload = { v: 1; workspaces: Workspace[]; lists: unknown; panels: unknown; drawings: Record<string, Drawing[]>; ind?: unknown };
type Store = Pick<Storage, "getItem" | "setItem">;
const K = { ws: "ks.workspaces.v1", lists: "ks.watchlists.v1", panels: "ks.panels.v1", draw: "ks.draw.v1", code: "ks.cloud.code.v1" };

const parse = (s: Store, key: string): unknown => { try { return JSON.parse(s.getItem(key) || "null"); } catch { return null; } };

export function newCode(bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(18))): string {
  let bin = ""; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const validCode = (c: string) => /^[A-Za-z0-9_-]{16,64}$/.test(c);

export function buildPayload(s: Store): CloudPayload {
  const ws = parse(s, K.ws), dr = parse(s, K.draw) as Record<string, unknown> | null;
  const drawings: Record<string, Drawing[]> = {};
  if (dr && typeof dr === "object") for (const [sym, list] of Object.entries(dr)) { const d = sanitizeDrawings(list); if (d.length) drawings[sym] = d; }
  return { v: 1, workspaces: Array.isArray(ws) ? (ws.map(sanitizeWorkspace).filter(Boolean) as Workspace[]) : [], lists: sanitizeLists(parse(s, K.lists)), panels: sanitizePanels(parse(s, K.panels)), drawings };
}

/** Writes a downloaded payload into storage after sanitizing every part. Returns a short summary. */
export function applyPayload(raw: unknown, s: Store): { workspaces: number; drawings: number } {
  const p = (raw ?? {}) as Partial<CloudPayload>;
  const workspaces = Array.isArray(p.workspaces) ? (p.workspaces.map(sanitizeWorkspace).filter(Boolean) as Workspace[]) : [];
  const drawings: Record<string, Drawing[]> = {};
  if (p.drawings && typeof p.drawings === "object") for (const [sym, list] of Object.entries(p.drawings)) { if (/^[A-Z0-9]{3,20}$/.test(sym)) { const d = sanitizeDrawings(list); if (d.length) drawings[sym] = d; } }
  s.setItem(K.ws, JSON.stringify(workspaces)); s.setItem(K.lists, JSON.stringify(sanitizeLists(p.lists))); s.setItem(K.panels, JSON.stringify(sanitizePanels(p.panels))); s.setItem(K.draw, JSON.stringify(drawings));
  return { workspaces: workspaces.length, drawings: Object.values(drawings).reduce((n, l) => n + l.length, 0) };
}
export const getCode = (s: Store = localStorage) => { const c = s.getItem(K.code) || ""; return validCode(c) ? c : ""; };
export const setCode = (c: string, s: Store = localStorage) => s.setItem(K.code, c);
void sanitizeInd;
