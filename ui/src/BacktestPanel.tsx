// The backtest panel: fit the rule on part of the past, then run that one rule once on the part it never saw.
//
// The order of what is shown matters as much as the numbers. The held-back result is the headline, gross and net
// sit side by side so the cost gap is visible, and when a rule only worked where it was fitted the panel says so
// in words instead of leaving the reader to compare two percentages.

import { fmtDateTime, fmtDay } from "./format";
import { numberOrNull } from "./invariants";
import { useEffect, useRef, useState } from "react";
import { runBacktest, splitAndFit, walkForward, costSensitivity, BacktestResult, FoldResult, SplitResult } from "./backtest";
import { pinSample, sampleLine, loadRun, saveRun, sameInputs, inputDrift, type CostRow, type RunInputs, type SampleIdentity } from "./sample";
import { Candle } from "./types";
import { fetchCandles } from "./hosted";
import { FEE_PRESETS, FEES_CHECKED, baseOf, feeBpsFor, fmtBps, readLiveSpreads, slippageFromSpread, type FeeMode, type SlippageModel } from "./costs";
import { runModelNote, sizeFieldText, walkBook, walkProvenance, wholeBookSize } from "./bookWalk";
import type { Depth } from "./types";
import { BookCompare } from "./BookCompare";
import { ReadFailed } from "./Fresh";
import { useProviderRetry } from "./retry";

const fmt = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "-");
const day = (sec: number) => fmtDay(sec * 1000);

function EquityCurve({ equity }: { equity: number[] }) {
  const w = 260;
  const h = 60;
  const min = Math.min(...equity);
  const max = Math.max(...equity);
  const span = max - min || 1e-9;
  const points = equity
    .map((e, i) => `${((i / (equity.length - 1)) * w).toFixed(1)},${(h - 3 - ((e - min) / span) * (h - 6)).toFixed(1)}`)
    .join(" ");
  const up = equity[equity.length - 1] >= equity[0];
  return (
    <svg width={w} height={h} className="equity">
      <polyline points={points} fill="none" stroke={up ? "#3ddc84" : "#ff4b4b"} strokeWidth="1.5" />
      <line x1="0" x2={w} y1={h - 3 - ((1 - min) / span) * (h - 6)} y2={h - 3 - ((1 - min) / span) * (h - 6)} stroke="#555" strokeDasharray="3 3" strokeWidth="0.7" />
    </svg>
  );
}

export function BacktestPanel({ symbol, interval, depth, venueName }: { symbol: string; interval: string; depth: Depth | null; venueName: string }) {
  const [venue, setVenue] = useState(FEE_PRESETS[0].id);
  const [mode, setMode] = useState<FeeMode>("taker");
  const [feeBps, setFeeBps] = useState(() => feeBpsFor(FEE_PRESETS[0].id, "taker") ?? 10);
  const [feeTouched, setFeeTouched] = useState(false);
  const [slipOverride, setSlipOverride] = useState<number | null>(null);
  // Slippage mode and order size. The default is auto-from-the-book, but with no size entered there is nothing to
  // walk, so the figure stays exactly what this panel printed before the field existed.
  const [sizeMode, setSizeMode] = useState<"book" | "spread">("book");
  const [size, setSize] = useState("");
  // "The whole book" is a mode, not a one-off number: the book moves every tick, and a size copied from one
  // snapshot is over the next one within a second, which turns an honest affordance into an accidental refusal.
  const [wholeBookMode, setWholeBookMode] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [walkUsed, setWalkUsed] = useState<{ bps: number; line: string } | null>(null);
  // What the result on screen was actually computed with. The inputs can change after a run, and a percentage
  // sitting under different inputs reads as theirs unless it says otherwise.
  const [ranAt, setRanAt] = useState<{ size: number | null; bps: number; feeBps: number; walk: boolean } | null>(null);
  // The size the last run used. The field holds this until the visitor edits it or presses again, so the number
  // on screen and the field under it can never be describing different orders.
  const [frozen, setFrozen] = useState<number | null>(null);
  const depthAt = useRef<number | null>(null);
  useEffect(() => { if (depth) depthAt.current = Date.now(); }, [depth]);
  const [slip, setSlip] = useState<SlippageModel | null>(null);
  const [splitPct, setSplitPct] = useState(70);
  const [split, setSplit] = useState<SplitResult | null>(null);
  const [legacy, setLegacy] = useState<BacktestResult | null>(null);
  const [foldResults, setFoldResults] = useState<FoldResult[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The sample the result belongs to, and whether that result is a stored one rather than a fresh run.
  const [sample, setSample] = useState<SampleIdentity | null>(null);
  const [storedAt, setStoredAt] = useState<number | null>(null);
  // The choices that run was taken with, and the slippage it actually used, so the banner can name both.
  const [storedInputs, setStoredInputs] = useState<RunInputs | null>(null);
  const [storedSlip, setStoredSlip] = useState<number | null>(null);
  const [costRows, setCostRows] = useState<CostRow[]>([]);
  const [keptNote, setKeptNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // A ref as well as the state flag: a second press in the same tick, before React re-renders, must not start a
  // second fetch. The state drives the label; the ref is what actually refuses the press.
  const busyRef = useRef(false);

  const preset = FEE_PRESETS.find((p) => p.id === venue) ?? null;

  const pickVenue = (id: string) => {
    setVenue(id);
    const bps = feeBpsFor(id, mode);
    if (bps !== null && !feeTouched) setFeeBps(bps);
  };
  const pickMode = (m: FeeMode) => {
    setMode(m);
    const bps = feeBpsFor(venue, m);
    if (bps !== null && !feeTouched) setFeeBps(bps);
  };

  const held = wholeBookSize(depth, "buy");
  const lastHeld = useRef<number | null>(null);
  if (held !== null) lastHeld.current = held;
  const tracking = wholeBookMode ? held ?? lastHeld.current : null;
  // What the field holds, and what the next press would actually use. They differ in whole-book mode, where the
  // press re-reads the book rather than reusing the frozen size, so the preview must show the press's size and not
  // the last run's: a refusal about the next press sitting above a result it did not refuse reads as a lie.
  // An empty field is empty, not zero. Number("") is 0, and a field labelled "order size" showing 0 reads as an
  // order of zero BTC rather than as nothing entered, which is the same fake-zero the disabled state had.
  const typedSize = numberOrNull(size);
  const fieldSize = frozen ?? tracking ?? typedSize;
  const pressPreview = wholeBookMode ? held ?? lastHeld.current ?? fieldSize : fieldSize;
  const sizeShown = sizeFieldText(frozen, tracking, size);
  const wantWalk = slipOverride === null && sizeMode === "book" && pressPreview !== null && Number.isFinite(pressPreview) && pressPreview > 0;
  const preview = wantWalk ? walkBook(depth, "buy", pressPreview) : null;
  // One click that sizes the order to everything resting on the side a buy would hit: the market's size, not ours.
  const wholeBook = held;

  const run = () => {
    if (busyRef.current) {
      console.debug("[backtest] press ignored: a run is already in flight");
      return;
    }
    // In whole-book mode the size is read off the book at the moment of the press, not from the render before it,
    // so the press prices what is actually resting there rather than a snapshot the stream has already moved past.
    const pressSize = wholeBookMode ? wholeBookSize(depth, "buy") ?? pressPreview : fieldSize;
    if (pressSize === null) { setRefusal(null); }
    // Refuse before anything is fetched: a size the held book cannot fill has no number, and printing one anyway
    // is the failure this field exists to prevent.
    const walk = wantWalk && pressSize !== null ? walkBook(depth, "buy", pressSize) : null;
    if (walk && !walk.ok) {
      setRefusal(walk.reason);
      setStatus(null);
      return;
    }
    setRefusal(null);
    // Freeze the size only when a walk actually used one: with no size the field stays as the visitor left it.
    setFrozen(walk && walk.ok ? pressSize : null);
    busyRef.current = true;
    const started = Date.now();
    console.debug(`[backtest] run start ${symbol} ${interval} fee=${feeBps} slip=${slipOverride ?? "auto"} split=${splitPct}%`);
    setBusy(true);
    setErr(null);
    setStatus("Reading candles and live spreads...");
    setSplit(null);
    setLegacy(null);
    setFoldResults([]);
    setCostRows([]);
    setSample(null);
    setStoredAt(null);
    setStoredInputs(null);
    setStoredSlip(null);
    setKeptNote(null);
    const base = baseOf(symbol);
    Promise.all([
      fetchCandles(symbol, interval, 1000),
      readLiveSpreads(base).catch(() => ({ readings: [], failed: ["every venue (the request failed)"] })),
    ])
      .then(([c, spreads]) => {
        // Pin the sample before anything is computed: the last candle the exchange sends is still forming, and a
        // result that included it would change under the reader while sitting on the screen.
        const { candles, sample: pinned } = pinSample(symbol, interval, c as Candle[], Date.now());
        setSample(pinned);
        const model = slippageFromSpread(spreads.readings, 5, spreads.failed);
        setSlip(model);
        // A walk wins over the spread when there is one; the spread is the stated fallback, never a silent one.
        const used = walk && walk.ok && pressSize !== null
          ? { bps: walk.walk.bps, line: walkProvenance(walk.walk, venueName, depthAt.current) }
          : null;
        setWalkUsed(used);
        const costs = { feeBps, slippageBps: used ? used.bps : slipOverride ?? model.bps };
        setRanAt({ size: used ? pressSize : null, bps: costs.slippageBps, feeBps, walk: used !== null });
        // Only what the visitor chose is an input. The slippage the panel measured is pinned beside the result
        // instead: with auto-slippage it moves between two presses with nothing touched, so matching on it would
        // mean a stored run almost never restores, and a banner that never fires is worse than none.
        const inputs: RunInputs = { feeBps, splitPct, size: used ? pressSize : null };
        // A run already taken on this sample with these choices is shown rather than re-run. Recomputing would
        // print the same numbers with a fresher timestamp and imply the test had just been taken again.
        const stored = loadRun(pinned);
        if (stored && sameInputs(stored.inputs, inputs)) {
          setSplit(stored.split);
          setLegacy(stored.legacy);
          setFoldResults(stored.folds);
          setCostRows(stored.costRows);
          setStoredAt(stored.takenAtMs);
          setStoredInputs(stored.inputs);
          setStoredSlip(stored.resolvedSlippageBps);
          setRanAt({ size: stored.inputs.size, bps: stored.resolvedSlippageBps, feeBps: stored.inputs.feeBps, walk: stored.inputs.size !== null });
          setStatus(null);
          console.debug(`[backtest] restored the run stored at ${new Date(stored.takenAtMs).toISOString()} for series ${pinned.seriesHash}`);
          return;
        }
        const r = splitAndFit(candles, { ...costs, splitPct });
        setSplit(r);
        // The number this panel used to print: one pass over the whole window at two votes, nothing held back.
        const legacyRun = runBacktest(candles, { ...costs, threshold: 2, longOnly: false });
        setLegacy(legacyRun);
        const folds = r.ok && r.chosen
          ? walkForward(candles, 4, { ...costs, threshold: r.chosen.threshold, longOnly: r.chosen.longOnly })
          : [];
        setFoldResults(folds);
        const rows = r.ok && r.chosen
          ? costSensitivity(candles, { ...costs, splitPct }, { threshold: r.chosen.threshold, longOnly: r.chosen.longOnly })
          : [];
        setCostRows(rows);
        setStoredAt(null);
        setStoredInputs(null);
        setStoredSlip(null);
        const kept = saveRun({ v: 2, sample: pinned, takenAtMs: Date.now(), inputs, resolvedSlippageBps: costs.slippageBps, split: r, legacy: legacyRun, folds, costRows: rows });
        setKeptNote(kept ? null : "This run could not be kept in this browser (storage is full or blocked), so it will not be here next time.");
        setStatus(r.ok ? null : r.reason);
        console.debug(`[backtest] run settled in ${Date.now() - started}ms`);
      })
      .catch((e) => {
        const why = String((e as Error)?.message ?? e);
        console.debug(`[backtest] run failed after ${Date.now() - started}ms: ${why}`);
        setErr(why);
        setStatus(null);
      })
      .finally(() => {
        busyRef.current = false;
        setBusy(false);
      });
  };

  // Retry is the same module the other panels use: the panel says what failed, offers RETRY, and re-runs on the
  // shared backoff, so a dead provider never needs a page reload.
  const runRef = useRef(run);
  runRef.current = run;
  const retry = useProviderRetry(!!err, () => runRef.current());

  const cls = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "dim");
  const presetBps = preset ? (mode === "maker" ? preset.makerPct : preset.takerPct) * 100 : null;
  const usingOwnFee = presetBps === null || Math.abs(presetBps - feeBps) > 1e-9;
  const costGap = split?.ok && split.outGross && split.outSample && split.outGross.totalReturnPct > 0 && split.outSample.totalReturnPct <= 0;

  return (
    <div className="panel backtest">
      <h3>Backtest <span className="dim">(fitted on part of the past, then tested on what it never saw)</span></h3>
      <div className="bt-controls">
        <label>venue
          <select value={venue} onChange={(e) => pickVenue(e.target.value)}>
            {FEE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.venue}</option>)}
            <option value="custom">custom</option>
          </select>
        </label>
        <label>fee side
          <select value={mode} onChange={(e) => pickMode(e.target.value as FeeMode)}>
            <option value="taker">taker (crosses the spread)</option>
            <option value="maker">maker (rests in the book)</option>
          </select>
        </label>
        <label>fee (bps)
          <input type="number" value={feeBps} min={0} step={0.5}
            onChange={(e) => { setFeeTouched(true); setFeeBps(Number(e.target.value)); }} />
        </label>
        <label>slippage (bps)
          <input type="number" value={slipOverride ?? ""} placeholder="auto" min={0} step={0.1}
            onChange={(e) => setSlipOverride(Number(e.target.value))} />
        </label>
        <label>slippage from
          <select value={sizeMode} onChange={(e) => {
            const m = e.target.value as "book" | "spread";
            setSizeMode(m);
            if (m === "spread") { setWholeBookMode(false); setFrozen(null); }
            setRefusal(null);
          }}>
            <option value="book">auto: walk the book</option>
            <option value="spread">auto: half the spread</option>
          </select>
        </label>
        <label>order size ({baseOf(symbol)}){sizeMode === "spread" && <span className="dim small"> off: half-spread model</span>}
          {/* A disabled field holding a number reads as that number. In half-spread mode the field is off, so it is
              empty and says "off" rather than showing a zero the panel is not using. */}
          <input type="number" className="bt-size" value={sizeMode === "spread" ? "" : sizeShown} min={0} step="any"
            placeholder={sizeMode === "spread" ? "off" : "none"}
            disabled={sizeMode === "spread"}
            onChange={(e) => { setWholeBookMode(false); setFrozen(null); setSize(e.target.value); setRefusal(null); }} />
        </label>
        {sizeMode === "book" && (wholeBook !== null || wholeBookMode) && (
          <button type="button" className={wholeBookMode ? "bt-whole on" : "bt-whole"}
            onClick={() => { setWholeBookMode(!wholeBookMode); setFrozen(null); setRefusal(null); }}>
            {wholeBookMode
              ? `stop following the book (it holds ${wholeBook ?? lastHeld.current} ${baseOf(symbol)} right now)`
              : `use the whole book (it holds ${wholeBook} ${baseOf(symbol)} right now)`}
          </button>
        )}
        <label>fit on (%)
          <input type="number" value={splitPct} min={50} max={90} step={5}
            onChange={(e) => setSplitPct(Number(e.target.value))} />
        </label>
        <button onClick={run} disabled={busy || (!wholeBookMode && preview !== null && !preview.ok)}>{busy ? "Running..." : "Run backtest"}</button>
      </div>
      <p className="dim small">
        {preset
          ? `${preset.venue} ${mode} preset is ${presetBps} bps (${preset.source}, read ${FEES_CHECKED}).` +
            (usingOwnFee ? ` This run uses ${feeBps} bps instead, because you changed it.` : "")
          : "Custom fee: enter what your venue charges you, in basis points."}
        {" "}Coinbase has no preset here: its Advanced fee table is behind a sign-in, so there is no public number to quote.
        {slipOverride !== null && <> Slippage is overridden to {slipOverride} bps by you.</>}
        {sizeMode === "spread" && <> The half-spread model has no order size, so the size field is off while it is selected.</>}
        {ranAt
          ? <> {runModelNote({ walkLine: ranAt.walk ? walkUsed?.line ?? null : null, spreadBasis: slip?.basis ?? null, size: ranAt.size, noBook: !ranAt.walk && sizeMode === "book" && ranAt.size !== null, spreadChosen: sizeMode === "spread" })}</>
          : <span className="dim"> Nothing has been run yet: with no order size this uses half the tightest live spread, and with a size it walks the book.</span>}
      </p>
      {(refusal ?? (preview && !preview.ok ? preview.reason : null)) && (
        <div className="warn small">
          {refusal ?? (preview && !preview.ok ? preview.reason : "")} Nothing is printed for a size the depth held here cannot fill.
          {ranAt && ranAt.size !== null && <> This is about the next press: the result below was run at {ranAt.size} {baseOf(symbol)}.</>}
        </div>
      )}
      {preview && preview.ok && !refusal && (
        <p className="dim small">
          {wholeBookMode ? "The book now: " : "Preview: "}{fmtBps(preview.walk.bps)} bps for {pressPreview} {baseOf(symbol)}: {walkProvenance(preview.walk, venueName, depthAt.current)}
        </p>
      )}
      <p className="dim small">
        The book walked here is today's top levels as this browser holds them for {symbol}, not the book during the
        test window, so a historical backtest still cannot know what it would really have paid. The walk is taken on
        the ask side; a sell pays the bid side, which is its mirror. This also does nothing about the fill at the
        candle close, which is a separate assumption.
      </p>
      {sample && (
        <p className="dim small bt-sample">
          Sample: {sampleLine(sample)}
          {sample.droppedForming > 0
            ? ` · ${sample.droppedForming} candle${sample.droppedForming === 1 ? " was" : "s were"} still forming and left out`
            : " · every candle in it had closed before the run"}.
        </p>
      )}
      {storedAt !== null && storedInputs && storedSlip !== null && (
        <div className="bt-verdict stored">
          <b>Showing the run stored at {fmtDateTime(storedAt)}, not a new one.</b>
          <div className="small">
            The same sample, run then and kept in this browser, so the numbers below are the ones taken at that time.
            It was computed with fee {fmt(storedInputs.feeBps, 2)} bps, slippage {fmtBps(storedSlip)} bps
            (measured then and pinned with the result), fit {storedInputs.splitPct}%
            {storedInputs.size !== null ? `, size ${storedInputs.size} ${baseOf(symbol)}` : ", no order size"}.
            {slipOverride !== null && Math.abs(slipOverride - storedSlip) > 1e-9
              ? ` You have since typed ${fmtBps(slipOverride)} bps slippage; these figures use the ${fmtBps(storedSlip)} bps this run was taken with.`
              : ""}
            {inputDrift(storedInputs, { feeBps, splitPct, size: storedInputs.size }).length > 0
              ? ` The controls now read ${inputDrift(storedInputs, { feeBps, splitPct, size: storedInputs.size }).join(", ")}; these figures belong to the stored run.`
              : ""}
            {" "}Press Run to run it again now.
          </div>
        </div>
      )}
      {keptNote && <p className="warn small">{keptNote}</p>}
      {status && <p className="dim">{status}</p>}
      {err && <ReadFailed what="the candles for this test" why={err} onRetry={retry.retryNow} retry={retry} />}

      {!split?.ok && split && split.verdict.kind !== "unknown" && (
        <div className={"bt-verdict " + split.verdict.kind}>
          <b>{split.verdict.headline}</b>
          <div className="small">{split.verdict.detail}</div>
        </div>
      )}

      {split?.ok && split.outSample && split.inSample && split.chosen && (
        <div style={refusal ? { opacity: 0.45 } : undefined}>
          <div className="bt-headline">
            <div className="dim small">Held-back result, net of fees and slippage</div>
            <div className={"bt-headline-num " + cls(split.outSample.totalReturnPct)}>{fmt(split.outSample.totalReturnPct)}%</div>
            {ranAt && (
              <div className="dim small bt-ran-at">
                Run at {ranAt.size !== null ? `${ranAt.size} ${baseOf(symbol)}, walked through the book` : "no order size: half the tightest live spread"},
                {" "}slippage {fmtBps(ranAt.bps)} bps, fee {ranAt.feeBps} bps. This figure belongs to those inputs only.
              </div>
            )}
            <div className="dim small">
              Chosen on the first {fmt(split.inPct, 0)}% of the window ({day(split.inFromTime)} to {day(split.inToTime)}, {split.inBars} candles),
              then run once on the last {fmt(100 - split.inPct, 0)}% it never saw ({day(split.outFromTime)} to {day(split.outToTime)}, {split.outBars} candles).
              The fit picked {split.chosen.threshold} net {split.chosen.threshold === 1 ? "vote" : "votes"} to open a position,
              {" "}{split.chosen.longOnly ? "long only" : "long and short"}.
              {split.clamped && " The split was pulled in from your setting so both parts keep enough candles."}
            </div>
          </div>

          <p className="dim small bt-fill">
            A signal read from a candle close is filled at that same close here, which is not a fill anyone could have got:
            real execution lands after the close, and at a worse price more often than a better one.
          </p>

          <div className={"bt-verdict " + split.verdict.kind}>
            <b>{split.verdict.headline}</b>
            <div className="small">{split.verdict.detail}</div>
          </div>

          {costGap && (
            <div className="bt-verdict cost">
              <b>Costs are the whole story here.</b>
              <div className="small">
                On the held-back part this rule made {fmt(split.outGross!.totalReturnPct)}% before fees and slippage and{" "}
                {fmt(split.outSample.totalReturnPct)}% after. Same trades, same candles; the costs were the difference.
              </div>
            </div>
          )}

          <table className="bt-metrics bt-split">
            <thead>
              <tr><th></th><th className="r">Gross</th><th className="r">Net</th><th className="r">Cost drag</th><th className="r">Buy &amp; hold</th><th className="r">Trades</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>Fitted part <span className="dim">({fmt(split.inPct, 0)}%)</span></td>
                <td className={"r " + cls(split.inGross!.totalReturnPct)}>{fmt(split.inGross!.totalReturnPct)}%</td>
                <td className={"r " + cls(split.inSample.totalReturnPct)}>{fmt(split.inSample.totalReturnPct)}%</td>
                <td className="r dim">{fmt(split.inGross!.totalReturnPct - split.inSample.totalReturnPct)} pp</td>
                <td className={"r " + cls(split.inSample.buyHoldPct)}>{fmt(split.inSample.buyHoldPct)}%</td>
                <td className="r">{split.inSample.trades}</td>
              </tr>
              <tr>
                <td>Held back <span className="dim">({fmt(100 - split.inPct, 0)}%)</span></td>
                <td className={"r " + cls(split.outGross!.totalReturnPct)}>{fmt(split.outGross!.totalReturnPct)}%</td>
                <td className={"r " + cls(split.outSample.totalReturnPct)}>{fmt(split.outSample.totalReturnPct)}%</td>
                <td className="r dim">{fmt(split.outGross!.totalReturnPct - split.outSample.totalReturnPct)} pp</td>
                <td className={"r " + cls(split.outSample.buyHoldPct)}>{fmt(split.outSample.buyHoldPct)}%</td>
                <td className="r">{split.outSample.trades}</td>
              </tr>
            </tbody>
          </table>
          {costRows.length > 0 && (
            <>
              <h4>What the result owes to the cost</h4>
              <table className="bt-folds bt-cost">
                <thead><tr><th>Cost multiplier</th><th className="r">Fee (bps)</th><th className="r">Slippage (bps)</th><th className="r">Held-back net</th><th className="r">Trades</th></tr></thead>
                <tbody>
                  {costRows.map((r) => (
                    <tr key={r.mult} className={r.mult === 1 ? "sel" : ""}>
                      <td>{r.mult}×</td>
                      <td className="r">{fmt(r.feeBps, 2)}</td>
                      <td className="r">{fmt(r.slippageBps, 2)}</td>
                      <td className={"r " + cls(r.netPct ?? 0)}>{r.netPct === null ? "n/a" : `${fmt(r.netPct)}%`}</td>
                      <td className="r">{r.trades ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="dim small">
                The base these multiply is {fmt(feeBps, 2)} bps fee and {fmtBps(ranAt?.bps ?? 0)} bps slippage per side,
                the same inputs as the result above. The rule is held fixed across all three rows, so only the cost
                changes and the difference is what the cost is worth. At 0.5× this rule would need to pay half what
                this browser measured, which is the assumption to check before believing the top row.
              </p>
            </>
          )}

          <p className="dim small">
            Max drawdown {fmt(split.outSample.maxDrawdownPct)}% on the held-back part, win rate {fmt(split.outSample.winRatePct, 0)}%,
            profit factor {fmt(split.outSample.profitFactor)}. The fitted part carries {fmt(split.inSample.maxDrawdownPct)}% and {split.inSample.trades} trades.
          </p>

          <details className="bt-cands">
            <summary className="dim small">What the fit searched ({split.candidates.length} combinations, on the fitted part only)</summary>
            <table className="bt-folds">
              <thead><tr><th>Votes to open</th><th>Sides</th><th className="r">Net on the fitted part</th><th className="r">Trades</th></tr></thead>
              <tbody>
                {split.candidates.slice().sort((a, b) => b.netPct - a.netPct).map((c) => (
                  <tr key={`${c.threshold}-${c.longOnly}`} className={c === split.chosen || (c.threshold === split.chosen!.threshold && c.longOnly === split.chosen!.longOnly) ? "sel" : ""}>
                    <td>{c.threshold}</td>
                    <td className="dim">{c.longOnly ? "long only" : "long and short"}</td>
                    <td className={"r " + cls(c.netPct)}>{fmt(c.netPct)}%</td>
                    <td className="r">{c.trades}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      )}

      {legacy && (
        <>
          <h4>The number this panel printed before <span className="dim">(whole window, one pass, 2 votes, nothing held back)</span></h4>
          <table className="bt-metrics bt-legacy">
            <tbody>
              <tr><td>Strategy return</td><td className={"r " + cls(legacy.metrics.totalReturnPct)}>{fmt(legacy.metrics.totalReturnPct)}%</td>
                  <td>Buy &amp; hold</td><td className={"r " + cls(legacy.metrics.buyHoldPct)}>{fmt(legacy.metrics.buyHoldPct)}%</td></tr>
              <tr><td>Max drawdown</td><td className="r down">{fmt(legacy.metrics.maxDrawdownPct)}%</td>
                  <td>Win rate</td><td className="r">{fmt(legacy.metrics.winRatePct, 0)}%</td></tr>
              <tr><td>Profit factor</td><td className="r">{fmt(legacy.metrics.profitFactor)}</td>
                  <td>Sharpe (ann.)</td><td className="r">{fmt(legacy.metrics.sharpe)}</td></tr>
              <tr><td>Trades</td><td className="r">{legacy.metrics.trades}</td>
                  <td className="bt-eq">Equity curve</td><td className="r bt-eq"><EquityCurve equity={legacy.equity} /></td></tr>
            </tbody>
          </table>
          <p className="dim small">
            That figure covers every candle, including the stretch the split test now holds back, and it is the one a
            rule looks best on. The held-back number above is the one to believe.
          </p>

          {foldResults.length > 0 && (
            <>
              <h4>Walk-forward <span className="dim">(the chosen rule on {foldResults.length} sequential slices)</span></h4>
              <table className="bt-folds">
                <thead><tr><th>Slice</th><th>From</th><th>To</th><th className="r">Return</th><th className="r">Max DD</th><th className="r">Trades</th></tr></thead>
                <tbody>
                  {foldResults.map((f) => (
                    <tr key={f.fold}>
                      <td>{f.fold}</td>
                      <td className="dim">{fmtDay(f.fromTime * 1000)}</td>
                      <td className="dim">{fmtDay(f.toTime * 1000)}</td>
                      <td className={"r " + cls(f.metrics.totalReturnPct)}>{fmt(f.metrics.totalReturnPct)}%</td>
                      <td className="r down">{fmt(f.metrics.maxDrawdownPct)}%</td>
                      <td className="r">{f.metrics.trades}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <BookCompare symbol={symbol} interval={interval} />
          <div className="warn">
            Past results do not promise future results. This assumes every fill happened at the close with the
            slippage shown, ignores funding, order size and news, and the four rules are unproven textbook ideas.
            Fees and slippage are the only costs modelled. Research only, not advice.
          </div>
        </>
      )}
    </div>
  );
}
