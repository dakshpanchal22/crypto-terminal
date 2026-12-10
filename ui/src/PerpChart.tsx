// The perp chart: the same engine the spot terminal uses, pointed at perpetual candles and the perp trade tape,
// so footprint, volume profile, cumulative delta, big prints, event markers and replay all work on perps too.
// Plus perp order book depth and a futures watchlist. Public free endpoints only, measured data only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartCanvas } from "./chart/ChartCanvas";
import { mergeCandles } from "./chart/math";
import { cumulativeDepth, sharePct } from "./orderflow";
import { DEFAULT_IND } from "./workspace";
import { CHART_TYPES, type ChartType } from "./chartTools";
import { useTheme } from "./theme";
import type { Candle, Depth, Trade } from "./types";
import { PERP_COINS, PERP_INTERVALS, fetchOlderPerpCandles, fetchPerpCandles, fetchPerpDepth, fetchPerpTickers, fetchPerpTrades, type PerpTicker } from "./perp";
import { fetchCtVal, mergePrints, openPerpTape, tapeWindow as spanMs, type TapeStatus } from "./perpTape";
import { appendTape, hydrateTape, tapeStoreAvailable } from "./tapeStore";
import { num0, pct } from "./format";

// Two perp venues are missing from this chart. Why they are missing is measured here rather than remembered: the
// endpoints are probed once when the chart mounts, and the sentence below is written from what came back. A browser
// reports one failure for a region block and for a cross-origin refusal alike, so it reports the failure, not a cause.
const OMITTED_PERP = [
  { venue: "Binance futures", url: "https://fapi.binance.com/fapi/v1/ping" },
  { venue: "Bybit", url: "https://api.bybit.com/v5/market/time" },
];

const fmt = (v: number | null, d = 2) => (v === null || !Number.isFinite(v) ? "-" : v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const usd = (v: number | null) => (v === null ? "-" : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${(v / 1e3).toFixed(0)}K`);

export function PerpChart({ coin, onCoin }: { coin: string; onCoin: (c: string) => void }) {
  const theme = useTheme();
  const [interval, setInterval] = useState("15m");
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candleVenue, setCandleVenue] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [omitted, setOmitted] = useState<{ venue: string; error: string | null }[] | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [tradeNote, setTradeNote] = useState<string | null>(null);
  // Without the contract value the tape sizes are contract counts, so the chart says so.
  const [ctVal, setCtVal] = useState<number | null>(null);

  useEffect(() => {
    let dead = false;
    Promise.all(OMITTED_PERP.map(async (o) => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 6000);
      try {
        const r = await fetch(o.url, { signal: ctl.signal });
        return { venue: o.venue, error: r.ok ? null : `http ${r.status}` };
      } catch (e) {
        return { venue: o.venue, error: String((e as Error)?.message ?? e).slice(0, 40) };
      } finally {
        clearTimeout(t);
      }
    })).then((r) => { if (!dead) setOmitted(r); });
    return () => { dead = true; };
  }, []);
  const [tapeWindow, setTapeWindow] = useState(0);
  const [tapeStatus, setTapeStatus] = useState<TapeStatus>({ connected: false, venue: "OKX", reconnects: 0, gapFilled: 0, note: null });
  const [depth, setDepth] = useState<Depth | null>(null);
  const [depthVenue, setDepthVenue] = useState("");
  const [depthErrors, setDepthErrors] = useState<string[]>([]);
  const good = useRef(false);
  const [tickers, setTickers] = useState<PerpTicker[]>([]);
  // An empty watchlist with no reason looks like a quiet market; name the feed that failed instead.
  const [tickErr, setTickErr] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reachedStart, setReachedStart] = useState(false);
  const [ind, setInd] = useState({ ...DEFAULT_IND, vprofile: true, delta: true, bigprints: true });
  const first = useRef<number | null>(null);
  const busy = useRef(false);

  // Candles for the pair and timeframe, refreshed every 20 seconds the way the spot chart is.
  useEffect(() => {
    let dead = false;
    setCandles([]); setErrors([]); setReachedStart(false); first.current = null; busy.current = false;
    fetchPerpCandles(coin, interval, 300)
      .then((r) => {
        if (dead) return;
        setCandles(r.candles); setCandleVenue(r.venue); setErrors(r.errors);
        first.current = r.candles[0]?.time ?? null;
      })
      .catch((e) => !dead && setErrors([String(e.message ?? e)]));
    const t = window.setInterval(() => {
      fetchPerpCandles(coin, interval, 60)
        .then((r) => { if (!dead && r.candles.length) setCandles((old) => (old.length ? mergeCandles(old, r.candles) : r.candles)); })
        .catch(() => {});
    }, 20_000);
    return () => { dead = true; window.clearInterval(t); };
  }, [coin, interval]);

  // Live trade tape: seeded from the newest REST prints, then grown by the venue's public trade websocket for as
  // long as this tab is open. The panel states the window the buffer actually holds.
  useEffect(() => {
    let dead = false;
    const buffer: Trade[] = [];
    const push = (batch: Trade[]) => {
      const merged = mergePrints(buffer.slice(), batch);
      buffer.length = 0;
      for (const t of merged) buffer.push(t);
      if (dead) return;
      setTrades(merged);
      setTapeWindow(spanMs(merged));
    };
    setTrades([]); setTapeWindow(0); setTradeNote(null);
    setTapeStatus({ connected: false, venue: "OKX", reconnects: 0, gapFilled: 0, note: "connecting" });
    let handle: { close: () => void } | null = null;
    let flushTimer: number | null = null;
    let flushedMs = 0;
    const key = { venue: "OKX", pair: coin, market: "perp" as const };
    void (async () => {
      // The tape this browser saved comes first, so the measured window continues across reloads.
      const available = await tapeStoreAvailable();
      if (dead) return;
      const saved = available ? await hydrateTape(key) : [];
      if (dead) return;
      if (saved.length) { push(saved); flushedMs = saved[saved.length - 1].time; }
      const cv = await fetchCtVal(coin);
      if (dead) return;
      setCtVal(cv);
      const seed = await fetchPerpTrades(coin).catch(() => ({ trades: [], windowMs: 0, errors: [] as string[] }));
      if (dead) return;
      if (seed.trades.length) push(seed.trades);
      if (seed.errors.length) setTradeNote(`Seed prints unavailable: ${seed.errors.join(", ")}. The buffer fills from the stream.`);
      handle = openPerpTape(coin, cv, push, (st: TapeStatus) => { if (!dead) setTapeStatus(st); });
      if (available) {
        flushTimer = window.setInterval(() => {
          const fresh = buffer.filter((t) => t.time > flushedMs);
          if (!fresh.length) return;
          flushedMs = fresh[fresh.length - 1].time;
          void appendTape(key, fresh);
        }, 3000);
      }
    })();
    return () => { dead = true; if (flushTimer) window.clearInterval(flushTimer); handle?.close(); };
  }, [coin]);

  // Book and watchlist.
  useEffect(() => {
    let dead = false;
    // A book belongs to one coin: drop the old one on a switch so a slow or failed read for the new coin can never
    // leave the previous coin's levels on screen under the new header.
    good.current = false;
    setDepth(null); setDepthVenue(""); setDepthErrors([]);
    const load = () => {
      fetchPerpDepth(coin, 400).then((r) => {
        if (dead) return;
        good.current = !!r.depth;
        setDepth(r.depth); setDepthVenue(r.venue); setDepthErrors(r.depth ? [] : r.errors);
      }).catch((e) => {
        if (dead) return;
        // Keep a book this coin already showed; only name the failure when there is nothing to show.
        if (!good.current) { setDepth(null); setDepthVenue(""); setDepthErrors([String((e as Error)?.message ?? e).slice(0, 60)]); }
      });
    };
    load();
    const t = window.setInterval(load, 5_000);
    return () => { dead = true; window.clearInterval(t); };
  }, [coin]);

  useEffect(() => {
    let dead = false;
    const load = () => fetchPerpTickers(PERP_COINS).then((r) => { if (!dead) { setTickers(r); setTickErr(null); } }).catch((e) => { if (!dead) setTickErr(String(e?.message ?? e)); });
    load();
    const t = window.setInterval(load, 30_000);
    return () => { dead = true; window.clearInterval(t); };
  }, []);

  const loadOlder = useCallback(() => {
    if (busy.current || first.current === null) return;
    const before = first.current;
    busy.current = true; setLoadingOlder(true);
    fetchOlderPerpCandles(coin, interval, before, 100)
      .then((older) => {
        if (!older.length) { setReachedStart(true); return; }
        setCandles((old) => { const m = mergeCandles(older, old); first.current = m[0]?.time ?? before; return m; });
        if (older.length < 100) setReachedStart(true);
      })
      .catch(() => {})
      .finally(() => { busy.current = false; setLoadingOlder(false); });
  }, [coin, interval]);

  const book = useMemo(() => cumulativeDepth(depth, 24), [depth]);
  const self = tickers.find((t) => t.coin === coin) ?? null;
  const toggle = (k: "vprofile" | "delta" | "bigprints" | "events") => setInd((x) => ({ ...x, [k]: !x[k] }));

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className="toolbar" style={{ flexWrap: "wrap" }}>
        <b className="small">Perp chart</b>
        {PERP_INTERVALS.map((i) => <button key={i} className={i === interval ? "active" : ""} onClick={() => setInterval(i)}>{i}</button>)}
        <span className="dim small">{coin}USDT perp, {candleVenue || "no venue"} candles, {trades.length} prints on the tape{tapeWindow ? ` covering the last ${tapeWindow >= 3_600_000 ? `${(tapeWindow / 3_600_000).toFixed(1)}h` : tapeWindow >= 60_000 ? `${Math.round(tapeWindow / 60_000)}m` : `${Math.round(tapeWindow / 1000)}s`}` : ""}, {tapeStatus.connected ? "live stream" : tapeStatus.note ?? "connecting"}</span>
      </div>

      <div className="toolbar" style={{ flexWrap: "wrap" }}>
        <span className="dim small">Type:</span>
        {CHART_TYPES.map((t) => <button key={t.id} className={t.id === chartType ? "active" : ""} onClick={() => setChartType(t.id)}>{t.label}</button>)}
      </div>

      <div className="toolbar" style={{ flexWrap: "wrap" }}>
        <span className="dim small">On chart:</span>
        <button className={ind.vprofile ? "active" : ""} onClick={() => toggle("vprofile")}>volume profile</button>
        <button className={ind.delta ? "active" : ""} onClick={() => toggle("delta")}>cumulative delta</button>
        <button className={ind.bigprints ? "active" : ""} onClick={() => toggle("bigprints")}>big prints</button>
        <button className={ind.events ? "active" : ""} onClick={() => toggle("events")}>events</button>
      </div>

      {errors.length > 0 && candles.length === 0 && <div className="warn small">No perp candles: {errors.join(", ")}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 230px", gap: 10, alignItems: "start" }}>
        <div style={{ minWidth: 0 }}>
          {candles.length === 0 && !errors.length ? <p className="dim small">Loading perp candles...</p> : (
            <ChartCanvas
              candles={candles}
              chartType={chartType}
              ind={ind}
              theme={theme}
              interval={interval}
              symbol={`${coin}USDT`}
              compare={null}
              compareSymbol={null}
              reachedStart={reachedStart}
              loadingOlder={loadingOlder}
              onNeedOlder={loadOlder}
              trades={trades}
              sourceNote={`Candles: ${candleVenue || "venue"} perpetual candles for ${coin}USDT at ${interval}, fetched by this browser from the exchange's own API. The newest candle refreshes every 20 seconds and scrolling left loads older pages from OKX history. Footprint, cumulative delta and big prints are built from the perp trade tape this page holds (${trades.length} prints now); bars the tape does not reach are drawn from candle volume and say so on screen. Volume profile here is measured from the tape where it reaches and modelled from candle volume elsewhere.`}
              compact
            />
          )}
          {tradeNote && <div className="dim small">{tradeNote}. The measured footprint and delta need the tape; without it the chart falls back to the model.</div>}
          {ctVal === null && <div className="warn small">Contract size could not be read from OKX, so print sizes on this chart are contract counts, not coins.</div>}
        </div>

        <div className="small" style={{ display: "grid", gap: 6 }}>
          <div>
            <b>Futures watchlist</b>
            <div className="dim" style={{ fontSize: 11 }}>perp last and 24h change, OKX or Bitget</div>
          </div>
          {tickers.length === 0 && (
            <div className="small dim">{tickErr ? `The perp tickers did not answer (${tickErr}), so this watchlist is empty rather than filled in.` : "Reading perp tickers..."}</div>
          )}
          {tickers.map((t) => (
            <button key={t.coin} onClick={() => onCoin(t.coin)} className={t.coin === coin ? "active" : ""} style={{ display: "flex", justifyContent: "space-between", gap: 6, textAlign: "left" }}>
              <span>{t.coin}</span>
              <span className="dim">{fmt(t.last)}</span>
              <span className={t.changePct === null ? "dim" : t.changePct >= 0 ? "up" : "down"}>{t.changePct === null ? "-" : pct(t.changePct)}</span>
            </button>
          ))}
          <div className="dim" style={{ fontSize: 11 }}>
            {self && self.volumeUsd !== null
              ? self.volumeCoin !== null
                ? `24h turnover ${usd(self.volumeUsd)} (${num0(Math.round(self.volumeCoin))} ${self.coin} at last price, ${self.venue} reports the volume in coin)`
                : `24h turnover ${usd(self.volumeUsd)}, USDT turnover as ${self.venue} reports it`
              : "24h turnover not published for this pair"}
          </div>

          <div style={{ borderTop: "1px solid #2a2a2a", paddingTop: 6 }}>
            <b>Perp book</b> <span className="dim" style={{ fontSize: 11 }}>{depthVenue ? `${depthVenue}, top 24 levels` : "unavailable"}</span>
            {depthErrors.length > 0 && !depth && <div className="dim" style={{ fontSize: 11 }}>{depthErrors.join(", ")}</div>}
            {book.mid !== null && (
              <div className="dim" style={{ fontSize: 11 }}>
                mid {fmt(book.mid)} · bids {sharePct(book.bids.length ? book.bids[book.bids.length - 1].cum / book.maxCum : null)} of visible depth
              </div>
            )}
            {depth && (
              <div style={{ display: "grid", gap: 1, marginTop: 4 }}>
                {book.asks.slice(0, 12).reverse().map((l) => (
                  <div key={`a${l.price}`} style={{ display: "grid", gridTemplateColumns: "62px 1fr", gap: 4 }}>
                    <span className="down">{fmt(l.price)}</span>
                    <span style={{ background: "linear-gradient(to left, rgba(220,60,60,0.35) " + Math.min(100, (l.cum / (book.maxCum || 1)) * 100) + "%, transparent 0)", height: 11 }} />
                  </div>
                ))}
                <div className="dim" style={{ textAlign: "center" }}>mid {fmt(book.mid)}</div>
                {book.bids.slice(0, 12).map((l) => (
                  <div key={`b${l.price}`} style={{ display: "grid", gridTemplateColumns: "62px 1fr", gap: 4 }}>
                    <span className="up">{fmt(l.price)}</span>
                    <span style={{ background: "linear-gradient(to left, rgba(40,190,120,0.35) " + Math.min(100, (l.cum / (book.maxCum || 1)) * 100) + "%, transparent 0)", height: 11 }} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="dim small">
        Perp candles and the trade tape come from OKX (Bitget as the fallback venue), measured, no smoothing. Footprint, volume profile,
        cumulative delta and big prints are built from those prints the same way the spot chart builds them, so a bar the tape does not
        reach is drawn from the model and labelled as such.
        {omitted === null ? " Checking whether Binance futures and Bybit answer this browser..." : (() => {
          const down = omitted.filter((o) => o.error);
          const up = omitted.filter((o) => !o.error);
          const downText = down.map((o) => `${o.venue} (${o.error})`).join(", ");
          if (!up.length) {
            return ` Binance futures and Bybit did not answer this browser when probed just now: ${downText}. So they are not offered here. A browser gets the same failure whether a region blocks the request or the venue refuses it cross-origin, so this page reports the failure and does not name a cause.`;
          }
          return ` Probed just now: ${up.map((o) => o.venue).join(", ")} answered this browser and ${up.length === 1 ? "is" : "are"} not offered by this chart yet; ${downText} did not answer.`;
        })()}
      </div>
    </div>
  );
}
