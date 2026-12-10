// Whether the visitor has opened the chart-and-panel control stack.
//
// Below 1600px wide the stack starts collapsed, because 450px of controls above a 460px chart leaves the chart a
// sliver on a laptop and hides it completely on a projector. But opening it is a decision the visitor made to show
// something, so it is remembered in storage rather than in memory: it survives a reload, a section change and the
// resize between a laptop screen and a projector. It never closes itself.
export const CONTROLS_KEY = "ks-controls-open-v1";

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };

/** True only when the visitor opened the stack themselves. Nothing stored means they have not, so it starts closed. */
export function readControlsOpen(store: Store | null | undefined): boolean {
  if (!store) return false;
  try {
    return store.getItem(CONTROLS_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remember the visitor's choice. A storage that refuses (private mode, quota) costs them nothing but the memory. */
export function writeControlsOpen(store: Store | null | undefined, open: boolean): void {
  if (!store) return;
  try {
    store.setItem(CONTROLS_KEY, open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function browserStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
