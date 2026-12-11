// The three states every panel has to have, in one place so they look and read the same everywhere:
//   first load  - says what it is waiting for, and stops saying "reading" after a cap rather than pretending forever
//   failure     - ReadFailed in Fresh.tsx: plain words, what could not be read, and a Retry that re-fetches
//   empty       - the source answered and had nothing, which is not a failure and must not wear the failure styling
import { useEffect, useState } from "react";

/** First load. Names what it is waiting for; after `capS` it stops looking like progress and offers a retry. */
export function Reading({ what, onRetry, capS = 12 }: { what: string; onRetry?: () => void; capS?: number }) {
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setWaited((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (waited < capS) return <p className="small dim">Reading {what}...</p>;
  return (
    <p className="small warn">
      Still waiting on {what} after {capS}s. It may be slow, or blocked in this browser.{" "}
      {onRetry && <button onClick={onRetry}>Try again</button>}
    </p>
  );
}

/** Empty. The source answered and had nothing to report. Dim, never the warning styling, and it says which of the
 *  two it is so a quiet market does not read as a broken feed. */
export function EmptyNote({ what }: { what: string }) {
  return <p className="small dim">{what} answered and had nothing to report just now. That is an empty result, not a failure.</p>;
}
