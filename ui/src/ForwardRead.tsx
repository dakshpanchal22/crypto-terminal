// Forward read: what the news implies, as written by Workers AI. This panel exists so the reading has its
// own place instead of hiding inside the brief. It is model output, cached with the time it was made, and it
// says so on every line that matters: not a forecast, not advice, and the reasoning is shown so it can be argued with.

import { useEffect, useState } from "react";
import { ago, fetchBrief, type BriefPayload } from "./news";
import { HISTORY_API } from "./hosted";

const KEY = "ct-forward-read-v1";
interface Cached { at: number; payload: BriefPayload }

export function ForwardRead() {
  const [data, setData] = useState<Cached | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    try { const raw = localStorage.getItem(KEY); if (raw) setData(JSON.parse(raw) as Cached); } catch { /* a broken cache is not worth a message */ }
  }, []);

  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const p = await fetchBrief(HISTORY_API);
      // No raw error text from the service: what it said in its own words is not something a reader can act on, and
      // the useful fact is that no reading came back.
      if (p.error) { setErr("The model service did not return a reading. That is an unanswered request, not an empty one, and nothing here is current."); return; }
      const c: Cached = { at: p.generated ?? Date.now(), payload: p };
      setData(c);
      try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* full storage just means no cache */ }
    } catch (e) {
      setErr("The reading did not come back. Nothing here is current, and that is not the same as a model with nothing to say.");
    } finally { setBusy(false); }
  };

  const m = data?.payload.report?.marketRead ?? null;
  const themes = data?.payload.report?.themes ?? [];
  const biasCls = m?.bias === "bullish" ? "up" : m?.bias === "bearish" ? "down" : "dim";

  return (
    <div className="panel forward">
      <h3>Forward read <span className="dim">(model output, not a forecast)</span></h3>
      <div className="toolbar">
        <button onClick={run} disabled={busy}>{busy ? "Asking the model..." : data ? "Regenerate" : "Generate reading"}</button>
      </div>
      {err && (
        <p className="small warn">
          {err} <button onClick={run} disabled={busy}>Try again</button>
        </p>
      )}
      {!data && !busy && !err && <p className="small dim">No reading yet. Generate one: the model reads the current headlines and writes what they imply, with its confidence and its reasoning.</p>}
      {m && (
        <div className="small" style={{ display: "grid", gap: 4 }}>
          <p className={biasCls} style={{ fontSize: 15, margin: "2px 0" }}>
            {m.bias} <span className="dim small">· confidence {m.confidence} · horizon {m.horizon}</span>
          </p>
          {m.reasoning && <p style={{ margin: 0 }}>Reasoning: {m.reasoning}</p>}
          {m.risks && <p className="dim" style={{ margin: 0 }}>Risks it named: {m.risks}</p>}
          {themes.length > 0 && (
            <ul className="brief-list" style={{ marginTop: 2 }}>
              {themes.slice(0, 4).map((t, i) => (
                <li key={i} className="small"><b>{t.name}</b>{t.evidence ? <span className="dim">: {t.evidence}</span> : null}</li>
              ))}
            </ul>
          )}
          {data?.payload.report?.limits && <p className="dim" style={{ margin: 0 }}>What it said it could not support: {data.payload.report.limits}</p>}
        </div>
      )}
      {data && (
        <p className="small dim">
          Written by {data.payload.model || "the model"} from {data.payload.items.length} headlines, {ago(data.at)}.
          This is a reading of what the news implies, with the model's own confidence and horizon. It is not a
          measurement, not a forecast, and not a trade signal: the reasoning is printed so you can judge it.
        </p>
      )}
    </div>
  );
}
