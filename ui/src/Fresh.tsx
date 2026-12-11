import { useEffect, useState } from "react";
import { freshness } from "./format";
import type { Retry } from "./retry";
import { Reading } from "./states";

/** The site's single way of showing how old a panel is. Re-renders itself so a panel that stopped
 *  refreshing turns into a visible warning instead of quietly looking current. */
export function Fresh({ at, every, staleAfterMs = 180_000, failedAt = null, showAge = false, waiting, onRetry }: { at: number | null; every?: string; staleAfterMs?: number; failedAt?: number | null; showAge?: boolean; waiting?: string; onRetry?: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, []);
  // No read yet: say what is being waited for when the panel names it, and print nothing otherwise, so a state line
  // above is never doubled by a second "reading..." underneath it.
  if (at === null) return waiting ? <Reading what={waiting} onRetry={onRetry} /> : null;
  const f = freshness(at, Date.now(), { every, staleAfterMs, failedAt, showAge });
  return <p className={`small ${f.stale ? "warn" : "dim"}`}>{f.text}.</p>;
}

/** A first read that failed. Panels use this instead of leaving "reading..." on screen forever: it says what
 *  could not be read, why, and offers a retry, so a dead feed never looks like a slow one. Pass `retry` (from
 *  useProviderRetry) and the panel also retries on its own, with a countdown, so a visitor who does nothing is
 *  never stuck in a dead panel. */
export function ReadFailed({ what, onRetry, retry }: { what: string; why?: string | null; onRetry: () => void; retry?: Retry }) {
  return (
    <p className="small warn">
      Could not read {what}. The request did not come back, so nothing here is current and nothing is a zero.{" "}
      <button onClick={retry ? retry.retryNow : onRetry}>Retry</button>
      {retry && retry.nextInS !== null && (
        <span className="dim"> retrying in {retry.nextInS}s{retry.attempt > 0 ? ` (attempt ${retry.attempt + 1})` : ""}</span>
      )}
    </p>
  );
}
