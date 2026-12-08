import { useSyncExternalStore } from "react";
export type Theme = "dark" | "light";
const KEY = "ks.theme.v1";
let current: Theme = "dark";
const subs = new Set<() => void>();
export function normalizeTheme(v: unknown): Theme { return v === "light" ? "light" : "dark"; }
export function initTheme() {
  try { current = normalizeTheme(new URLSearchParams(location.search).get("theme") ?? localStorage.getItem(KEY)); } catch { current = "dark"; }
  document.documentElement.dataset.theme = current;
}
export function setTheme(t: Theme) {
  current = t;
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
export function useTheme(): Theme {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
}
export const CHART_COLORS: Record<Theme, { bg: string; text: string; grid: string; border: string; up: string; down: string; a: string; b: string; c: string; mute: string }> = {
  dark: { bg: "#000000", text: "#a89f8a", grid: "#15110a", border: "#3a2f17", up: "#3ddc84", down: "#ff4b4b", a: "#ffa21f", b: "#19e3c8", c: "#e9e2d0", mute: "#6b6249" },
  light: { bg: "#ffffff", text: "#4a4538", grid: "#eee8d8", border: "#cfc5aa", up: "#0f9d58", down: "#d93025", a: "#c46a00", b: "#00897b", c: "#222222", mute: "#9a9072" },
};
