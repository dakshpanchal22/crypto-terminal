import { useEffect, useState } from "react";
import { freshness } from "./format";

/** The site's single way of showing how old a panel is. Re-renders itself so a panel that stopped
 *  refreshing turns into a visible warning instead of quietly looking current. */
export function Fresh({ at, every, staleAfterMs = 180_000, failedAt = null }: { at: number | null; every?: string; staleAfterMs?: number; failedAt?: number | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, []);
  const f = freshness(at, Date.now(), { every, staleAfterMs, failedAt });
  return <p className={`small ${f.stale ? "warn" : "dim"}`}>{f.text}.</p>;
}

/** A first read that failed. Panels use this instead of leaving "reading..." on screen forever: it says what
 *  could not be read, why, and offers a retry, so a dead feed never looks like a slow one. */
export function ReadFailed({ what, why, onRetry }: { what: string; why?: string | null; onRetry: () => void }) {
  const reason = (why ?? "").trim();
  return (
    <p className="small warn">
      Could not read {what}{reason ? `: ${reason}` : "."}{" "}
      <button onClick={onRetry}>Retry</button>
    </p>
  );
}
