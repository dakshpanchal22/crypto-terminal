import { useEffect, useState } from "react";

// A stranger lands on the terminal, sees a chart and a wall of controls, and never finds the backtester, the
// multi-chart layouts, the alerts, the news panels or the Order Flow footprint. This strip points at them once,
// then gets out of the way for good. It is one line tall, it never covers the chart, and every entry is a real
// jump into something that already works.
export const TOUR_KEY = "krypto-shesha-tour-dismissed";

export type TourEntry = { label: string; hint: string; go: () => void };

function dismissed(): boolean {
  try { return window.localStorage.getItem(TOUR_KEY) === "1"; } catch { return false; }
}

export function Tour({ entries }: { entries: TourEntry[] }) {
  const [gone, setGone] = useState(dismissed);
  const [open, setOpen] = useState(false);
  // The nav button is the permanent way back in, so it opens the same list even after the strip is dismissed.
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener("ks:open-tour", onOpen);
    return () => window.removeEventListener("ks:open-tour", onOpen);
  }, []);
  if (!entries.length) return null;
  return (
    <div className="tour">
      {!gone && (
        <div className="tour-line">
          <span className="dim small tour-lead">New here? Six things worth finding:</span>
          {/* The phone gets the same invitation in one short phrase: the strip is hidden on a phone only because it
              was long, and a cold visitor there had nothing but a search box. */}
          <span className="dim small tour-short">Six things worth finding</span>
          <button className="tourbtn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Hide the list" : "Show the list"}</button>
          <button className="tourx" aria-label="Dismiss this introduction for good" onClick={() => { setGone(true); setOpen(false); try { window.localStorage.setItem(TOUR_KEY, "1"); } catch { /* storage blocked: the strip simply returns next visit */ } }}>x</button>
        </div>
      )}
      {open && (
        <ul className="tour-list">
          {entries.map((e) => (
            <li key={e.label}>
              <button onClick={() => { setOpen(false); e.go(); }}>{e.label}</button>
              <span className="dim small">{e.hint}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
