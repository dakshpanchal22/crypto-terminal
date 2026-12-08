// Splash screen control. The splash itself is plain HTML in index.html so it paints
// instantly; this module moves its progress bar with real readiness and fades it out.
// Rule: show it long enough to feel intentional (MIN_MS), never longer than MAX_MS.

export const MIN_MS = 1500; // measured from page navigation start, so slow loads do not wait extra
export const MAX_MS = 6000;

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
  el.classList.add("done");
  setTimeout(() => el.remove(), 600);
}
