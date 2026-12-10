export const usdShort = (n: number | null): string => (n === null ? "n/a" : n >= 1e12 ? `$${(n / 1e12).toFixed(2)}T` : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(2)}`);
/** An already-percentage value (0-100 in, no plus sign). For a fraction use sharePct in orderflow.ts, which multiplies by 100. */
export const pctOf = (n: number | null, d = 1): string => (n === null || !Number.isFinite(n) ? "-" : `${n.toFixed(d)}%`);
export const pct = (n: number | null): string => (n === null ? "n/a" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`);

/** Local wall-clock time, seconds included, so a reader can see how old a panel is. */
/** One date format everywhere: 07 Dec 2026. Day, month name, year: no locale can read it two ways. */
export const fmtDay = (ms: number): string => {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return "-";
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return `${String(d.getDate()).padStart(2, "0")} ${m} ${d.getFullYear()}`;
};

/** Date and time together, in the same order everywhere: 07 Dec 2026 14:32. */
export const fmtDateTime = (ms: number): string => {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return "-";
  return `${fmtDay(ms)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** The visitor's own zone, named, with its real offset so a half-hour zone reads correctly (GMT+5:30, not GMT+5).
 *  A chart axis full of bare clock times never says whose clock it is, so this is what the chart prints beside them. */
export function localZoneLabel(d: Date = new Date()): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
  const off = -d.getTimezoneOffset();
  const abs = Math.abs(off);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${tz} (GMT${off >= 0 ? "+" : "-"}${h}${m ? ":" + String(m).padStart(2, "0") : ""})`;
}

export const hhmmss = (ms: number): string => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export interface Freshness { text: string; stale: boolean }

/** How old a read is, in words. A wall-clock time makes the reader do the subtraction, and a headline feed that is
 *  an hour old reads as current until someone does it. */
export function ageWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/** One rule for saying how old a panel's data is, used by every panel that shows a read time.
 *  staleAfterMs is the point where the panel stops pretending to be current: past it the text says so. */
export function freshness(
  at: number | null,
  now: number,
  opts: { every?: string; staleAfterMs?: number; failedAt?: number | null; showAge?: boolean } = {},
): Freshness {
  if (at === null) return { text: "reading...", stale: false };
  // A failed read must never be dressed up as a successful one: the time shown is the last read that landed,
  // and a newer failed attempt is named with its own time.
  const failed = opts.failedAt != null && opts.failedAt > at ? opts.failedAt : null;
  const stale = failed !== null || (opts.staleAfterMs !== undefined && now - at > opts.staleAfterMs);
  const parts = [`read ${hhmmss(at)} local`];
  if (opts.showAge) parts.push(`${ageWords(now - at)} ago`);
  if (opts.every) parts.push(`refreshes ${opts.every}`);
  if (failed !== null) parts.push(`the read at ${hhmmss(failed)} local did not land, so this is the last good read`);
  if (opts.staleAfterMs !== undefined && now - at > opts.staleAfterMs && failed === null) parts.push("stale: the last refresh has not landed");
  return { text: parts.join(", "), stale };
}

/** The site's one price rule: two decimals at or above 1000, four decimals above 1, six below, dash when missing.
 *  Prices of the same coin must read the same on every tab, so panels use this instead of their own rounding. */
export const price = (n: number | null): string => (n === null ? "-" : n >= 1000 ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toFixed(n >= 1 ? 4 : 6));

/** Whole numbers with thousands separators, the site's rule for counts and quantities (open interest, trades,
 *  holders, blocks). Panels must not each pick their own digit count. */
export const num0 = (n: number | null): string => (n === null ? "-" : n.toLocaleString("en-US", { maximumFractionDigits: 0 }));

/** Two decimals with thousands separators, for money amounts that are not compacted. */
export const num2 = (n: number | null): string => (n === null ? "-" : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** The base asset of a pair as this site names it: BTCUSDT -> BTC. */
export const baseOf = (symbol: string): string => symbol.replace(/USDT$/, "");

/** Colour for a signed number: up for a gain, down for a loss, and dim for a value nobody read. A missing change is
 *  not a flat one, so it must not borrow the gain colour. */
export const dirClass = (n: number | null | undefined): string =>
  n === null || n === undefined || !Number.isFinite(n) ? "dim" : n >= 0 ? "up" : "down";

/**
 * A size or a signed delta at a readable precision. The thresholds are on the magnitude, so a negative delta
 * gets the same number of decimals as its positive twin: comparing the signed value made every negative fall
 * through to five decimals, which is how a column ended up printing -349.20510 next to +515.
 */
export const qtyShort = (v: number | null): string => {
  if (v === null || !Number.isFinite(v)) return "-";
  // Zero is a number, not a precision problem: without this it fell through to five decimals and printed 0.00000
  // beside a scale label of -2.6k.
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (a >= 10) return v.toFixed(0);
  if (a >= 1) return v.toFixed(1);
  if (a >= 0.01) return v.toFixed(3);
  return v.toFixed(5);
};

/** What a failed request should say to a reader. A browser's AbortError carries the message "signal is aborted
 *  without reason", which is JavaScript talking to itself: nobody visiting a page asked about signals. Timeouts and
 *  aborts become "no answer before the timeout"; anything else keeps its own short message. */
export function failureText(e: unknown, max = 60): string {
  const err = e as { name?: string; message?: unknown } | null | undefined;
  const msg = String(err?.message ?? e ?? "");
  if (err?.name === "AbortError" || /abort/i.test(msg)) return "no answer before the timeout";
  return msg.slice(0, max);
}
