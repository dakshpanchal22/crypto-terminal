// Splash screen control. The splash itself is plain HTML in index.html so it paints
// instantly; this module moves its progress bar with real readiness and fades it out.
// Rule: show it long enough to feel intentional (MIN_MS), never longer than MAX_MS.

// The brand moment is short on purpose: the intro is the first paint, not a gate. It leaves as soon as the chart is
// ready and never blocks a visitor, who can click or press a key to leave at once. MAX_MS is a trap-preventer, not a
// target: on a slow connection the app cannot be ready before its own bundle arrives, so dropping the intro early
// would only show a blank page. The inline failsafe in index.html says "still loading" instead of going blank.
export const MIN_MS = 900; // measured from page navigation start, so a slow load does not wait extra
export const MAX_MS = 12000; // a trap-preventer, not a target: see the note above

export interface BootStage {
  progress: number; // 0..1
  label: string;
}

/** What to show for the current state of the app. */
export function bootStage(connected: boolean, hasCandles: boolean): BootStage {
  if (connected && hasCandles) return { progress: 1, label: "Ready" };
  if (connected) return { progress: 0.7, label: "Loading charts" };
  if (hasCandles) return { progress: 0.55, label: "Connecting to live markets" };
  return { progress: 0.3, label: "Connecting to live markets" };
}

/** Dismiss once everything is ready and the minimum time passed, or when the maximum time is reached. */
export function canDismiss(elapsedMs: number, ready: boolean, minMs = MIN_MS, maxMs = MAX_MS): boolean {
  if (elapsedMs >= maxMs) return true;
  return ready && elapsedMs >= minMs;
}

export function updateBoot(stage: BootStage): void {
  if (typeof document === "undefined") return;
  const fill = document.getElementById("boot-fill");
  const step = document.getElementById("boot-step");
  if (fill) (fill as HTMLElement).style.transform = `scaleX(${Math.min(1, Math.max(0.05, stage.progress))})`;
  if (step) step.textContent = stage.label;
}

export function dismissBoot(): void {
  if (typeof document === "undefined") return;
  const el = document.getElementById("boot");
  if (!el || el.classList.contains("done")) return;
  if (typeof performance !== "undefined" && !performance.getEntriesByName("ks-intro-dismissed").length) {
    performance.mark("ks-intro-dismissed");
  }
  el.classList.add("done");
  setTimeout(() => el.remove(), 600);
}

/** The intro never traps a visitor: a click, a tap or any key press leaves it at once. */
export function dismissOnFirstInput(): () => void {
  if (typeof window === "undefined") return () => {};
  const done = () => dismissBoot();
  window.addEventListener("pointerdown", done, { once: true, capture: true });
  window.addEventListener("keydown", done, { once: true, capture: true });
  window.addEventListener("touchstart", done, { once: true, capture: true, passive: true });
  return () => {
    window.removeEventListener("pointerdown", done, { capture: true } as EventListenerOptions);
    window.removeEventListener("keydown", done, { capture: true } as EventListenerOptions);
    window.removeEventListener("touchstart", done, { capture: true } as EventListenerOptions);
  };
}

/** Marks the first paint of a chart, once, so the cost of the intro is measurable from the page itself. */
export function markChartVisible(): void {
  if (typeof performance === "undefined") return;
  if (performance.getEntriesByName("ks-chart-visible").length) return;
  performance.mark("ks-chart-visible");
}
