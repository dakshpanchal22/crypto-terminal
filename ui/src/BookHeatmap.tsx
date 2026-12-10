import { qtyShort } from "./format";
// Liquidity heatmap for the Order Flow desk: resting size by price band over time,
// polled from a public perp order book. Measured only: the page states its window.

import { useEffect, useMemo, useState } from "react";
import { BookSnap, buildHeat, persistence, walls } from "./bookHistory";

const POLL_MS = 6000;
const MAX_SNAPS = 200; // 20 minutes at 6s
const span = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)}m` : `${Math.max(1, Math.round(ms / 1000))}s`);
const px = (v: number) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
// One formatter for sizes everywhere: the local copy compared the signed value, so a zero or a negative fell
// through to five decimals (0.00000) and printed beside a k-scaled neighbour.
const size = (v: number) => qtyShort(v);

async function fetchBook(coin: string): Promise<BookSnap | null> {
  const t = Date.now();
  try {
    const r = await fetch(`https://api.bitget.com/api/v2/mix/market/merge-depth?productType=USDT-FUTURES&symbol=${coin}USDT&limit=50`);
    const j = await r.json();
    const d = j?.data;
    if (j?.code === "00000" && d?.bids?.length && d?.asks?.length) {
      const norm = (xs: [string, string][]) => xs.map(([p, q]) => [Number(p), Number(q)] as [number, number]).filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0);
      return { t, venue: "Bitget", bids: norm(d.bids), asks: norm(d.asks) };
    }
  } catch {
    /* fall through to the second venue */
  }
  try {
    const r = await fetch(`https://www.okx.com/api/v5/market/books?instId=${coin}-USDT-SWAP&sz=50`);
    const j = await r.json();
    const d = j?.data?.[0];
    if (j?.code === "0" && d?.bids?.length && d?.asks?.length) {
      const norm = (xs: string[][]) => xs.map((x) => [Number(x[0]), Number(x[1])] as [number, number]).filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0);
      return { t, venue: "OKX", bids: norm(d.bids), asks: norm(d.asks) };
    }
  } catch {
    /* both venues refused: the panel says so rather than drawing an empty picture */
  }
  return null;
}

export function BookHeatmap({ coin }: { coin: string }) {
  const [snaps, setSnaps] = useState<BookSnap[]>([]);
  const [fails, setFails] = useState(0);

  useEffect(() => {
    let dead = false;
    setSnaps([]);
    setFails(0);
    const tick = () => {
      fetchBook(coin).then((s) => {
        if (dead) return;
        if (!s) {
          setFails((f) => f + 1);
          return;
        }
        setFails(0);
        setSnaps((prev) => [...prev, s].slice(-MAX_SNAPS));
      });
    };
    tick();
    const id = window.setInterval(tick, POLL_MS);
    return () => {
      dead = true;
      window.clearInterval(id);
    };
  }, [coin]);

  const heat = useMemo(() => buildHeat(snaps), [snaps]);
  const wallRows = useMemo(() => (heat ? walls(heat, 3) : []), [heat]);
  const W = 640;
  const H = 200;
  const cellW = heat ? W / Math.max(1, heat.cols.length) : 0;
  const cellH = heat ? H / heat.rows.length : 0;
  const mid = snaps.length ? (snaps[snaps.length - 1].bids[0][0] + snaps[snaps.length - 1].asks[0][0]) / 2 : null;
  const windowMs = snaps.length > 1 ? snaps[snaps.length - 1].t - snaps[0].t : 0;

  return (
    <div className="panel">
      <h3>Liquidity heatmap <small>resting size by price, from this browser's own polls</small></h3>
      {!heat && <p className="dim">Waiting for the first order book read{fails > 0 ? ` (the venues refused ${fails} time${fails === 1 ? "" : "s"}; Bitget then OKX are tried)` : "..."}</p>}
      {heat && (
        <>
          <svg viewBox={`0 0 ${W + 58} ${H + 18}`} className="heatmap" style={{ width: "100%", height: "auto" }} role="img" aria-label="resting order book size by price band over time">
            {heat.cols.map((c, x) =>
              heat.rows.map((r, y) => {
                const b = c.bid[y];
                const a = c.ask[y];
                if (b <= 0 && a <= 0) return null;
                const isBid = b >= a;
                const v = Math.max(b, a) / heat.max;
                const alpha = 0.08 + 0.85 * Math.sqrt(v);
                const row = heat.rows.length - 1 - y; // price increases upward
                return (
                  <rect
                    key={`${x}-${y}`}
                    x={x * cellW}
                    y={row * cellH}
                    width={Math.max(1, cellW)}
                    height={Math.max(1, cellH)}
                    fill={isBid ? "var(--up, #19e3a1)" : "var(--down, #ff5c5c)"}
                    opacity={alpha}
                  >
                    <title>{`${px(r.lo)} to ${px(r.hi)} at ${new Date(c.t).toLocaleTimeString("en-GB")}: ${isBid ? "bid" : "ask"} ${size(Math.max(b, a))}`}</title>
                  </rect>
                );
              }),
            )}
            {wallRows.map((w) => {
              const i = heat.rows.findIndex((r) => r.lo === w.lo);
              if (i < 0) return null;
              const row = heat.rows.length - 1 - i;
              return <line key={w.lo} x1={0} x2={W} y1={row * cellH} y2={row * cellH} stroke="var(--amber, #f0a63c)" strokeDasharray="3 3" strokeWidth="0.8" />;
            })}
            {heat.rows.map((r, i) => {
              if (i % 6 !== 0) return null;
              const row = heat.rows.length - 1 - i;
              return (
                <text key={r.lo} x={W + 4} y={row * cellH + cellH / 2 + 3} fontSize="9" fill="#7a8794">
                  {px(r.lo)}
                </text>
              );
            })}
            <text x={2} y={H + 14} fontSize="9" fill="#7a8794">{snaps.length} reads over {span(windowMs)}</text>
            <text x={W - 2} y={H + 14} fontSize="9" fill="#7a8794" textAnchor="end">band {px(heat.step)} of price, {px(heat.low)} to {px(heat.high)}</text>
          </svg>
          <div className="small">
            {mid !== null && <>Mid {px(mid)}. </>}
            Brightest bands:{" "}
            {wallRows.map((w, k) => (
              <span key={w.lo} className={w.side === "bid" ? "up" : "down"}>
                {k > 0 ? ", " : ""}
                {px(w.lo)} to {px(w.hi)} ({w.side}, {size(w.avg)} avg, held {Math.round(persistence(heat, heat.rows.findIndex((r) => r.lo === w.lo)))}% of reads)
              </span>
            ))}
          </div>
          <p className="dim small">
            Measured, not modelled: {snaps.length} depth reads from {snaps[0].venue} at {POLL_MS / 1000}s intervals, so the window is {span(windowMs)} and nothing before you opened this page is drawn.
            Each column is one read, each band is {px(heat.step)} of price, green is resting bid size and red is resting ask size, brightness is size within the window's own peak.
            Dashed lines mark the three heaviest bands. Order book depth can be pulled or spoofed, so a wall is a thing that was on the book, not a promise it will trade.
            {fails > 0 ? ` The venues refused ${fails} read${fails === 1 ? "" : "s"} in a row just now, so the right edge may be stale.` : ""}
          </p>
        </>
      )}
    </div>
  );
}
