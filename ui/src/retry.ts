// Shared provider-retry policy and disclosure tone.
//
// A panel that fails a provider call has to do two things, and both live here so the next panel that gains a
// provider gets them without inventing its own: say what failed in words a visitor can act on, and keep trying
// on its own rather than waiting for the visitor to reload the page or toggle a filter. The first attempts come
// fast, so a one-off 429 clears in seconds; after that it backs off, so a provider that is really down is not
// hammered from every open tab.
import { useCallback, useEffect, useRef, useState } from "react";

export const RETRY_BACKOFF_MS = [3_000, 8_000, 20_000, 45_000, 90_000, 180_000];

/** Delay before the next automatic attempt. Attempt 0 is the first retry, so it is the shortest. */
export function backoffMs(attempt: number): number {
  const i = Math.min(Math.max(0, Math.floor(attempt)), RETRY_BACKOFF_MS.length - 1);
  return RETRY_BACKOFF_MS[i];
}

/** How loud a partial failure should be. A few dead sources under a panel that still rendered its data get one
 *  quiet line, because shouting about them makes a working panel look broken. Once most of them are down the
 *  panel is mostly empty and the failure is the story, so it gets the full line with each source and its error. */
export function failureTone(failed: number, total: number): "loud" | "quiet" {
  if (failed <= 0) return "quiet";
  if (total <= 0) return "loud";
  return failed * 2 > total ? "loud" : "quiet";
}

export type Retry = { attempt: number; nextInS: number | null; retryNow: () => void };

/** Retry state for one provider call. Pass whether the last read failed and a reload that re-runs it; the hook
 *  schedules the next attempt while the failure stands and clears itself the moment a read succeeds. */
export function useProviderRetry(failed: boolean, reload: () => void): Retry {
  const [attempt, setAttempt] = useState(0);
  const [dueAt, setDueAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    if (!failed) {
      setAttempt(0);
      setDueAt(null);
    }
  }, [failed]);

  useEffect(() => {
    if (!failed) return;
    const due = Date.now() + backoffMs(attempt);
    setDueAt(due);
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const fire = window.setTimeout(() => {
      setAttempt((a) => a + 1);
      reloadRef.current();
    }, backoffMs(attempt));
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(fire);
    };
  }, [failed, attempt]);

  const retryNow = useCallback(() => {
    setDueAt(null);
    setAttempt((a) => a + 1);
    reloadRef.current();
  }, []);

  const nextInS = failed && dueAt !== null ? Math.max(0, Math.ceil((dueAt - now) / 1000)) : null;
  return { attempt, nextInS, retryNow };
}
