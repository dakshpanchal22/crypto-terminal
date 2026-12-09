// AI news brief: Workers AI reads the headlines the Worker just fetched and writes the analysis.
// Everything in this panel is model output. The panel says so on every section and shows the reasoning
// the model gave, so a reader can disagree with it. It is not a prediction and not advice.

import { useEffect, useState } from "react";
import { ago, fetchBrief, type BriefPayload } from "./news";
import { downloadPdf, downloadXlsx } from "./exporters";
import { HISTORY_API } from "./hosted";

const biasClass = (b: string) => (b === "bullish" ? "up" : b === "bearish" ? "down" : "dim");

export function NewsBrief({ onClose, initial }: { onClose: () => void; initial?: BriefPayload | null }) {
  const [data, setData] = useState<BriefPayload | null>(initial ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [ex, setEx] = useState<{ kind: "pdf" | "xlsx"; busy: boolean; name?: string; bytes?: number; err?: string } | null>(null);

  useEffect(() => {
    if (initial) return;
    let dead = false;
    fetchBrief(HISTORY_API)
      .then((p) => { if (dead) return; setData(p); setErr(p.error); })
      .catch((e) => { if (!dead) setErr(String((e as Error)?.message ?? e).slice(0, 120)); });
    return () => { dead = true; };
  }, [initial]);

  const runExport = async (kind: "pdf" | "xlsx") => {
    if (!data) return;
    setEx({ kind, busy: true });
    try {
      const res = kind === "pdf" ? await downloadPdf(data) : await downloadXlsx(data);
      setEx({ kind, busy: false, name: res.name, bytes: res.bytes });
    } catch (e) {
      setEx({ kind, busy: false, err: String((e as Error)?.message ?? e).slice(0, 90) });
    }
  };

  const r = data?.report ?? null;
  const byId = new Map((data?.items ?? []).map((i) => [i.id, i]));

  return (
    <div className="news-overlay" role="dialog" aria-label="AI news brief" onClick={onClose}>
      <div className="news-detail brief" onClick={(e) => e.stopPropagation()}>
        <div className="news-detail-top">
          <span className="news-src">AI news brief</span>
          {data?.model && <span className="dim small">model: {data.model}</span>}
          {data?.generated && <span className="dim small">· {ago(data.generated)}</span>}
          {data && (r || data.raw) && (
            <>
              <button className="news-export" disabled={!!ex?.busy} onClick={() => runExport("pdf")}>{ex?.busy && ex.kind === "pdf" ? "building..." : "Export PDF"}</button>
              <button className="news-export" disabled={!!ex?.busy} onClick={() => runExport("xlsx")}>{ex?.busy && ex.kind === "xlsx" ? "building..." : "Export XLSX"}</button>
            </>
          )}
          <button className="news-close" onClick={onClose}>close</button>
        </div>

        {!data && !err && <p className="small dim">Asking the model to read the headlines... this takes a few seconds.</p>}
        {err && <p className="small down">{err}</p>}

        {data && !data.parsed && data.raw && (
          <div>
            <p className="small down">The model answered, but not in the shape the terminal asked for. Shown as raw model text.</p>
            <pre className="brief-raw">{data.raw}</pre>
          </div>
        )}

        {r && (
          <>
            <h4>Overview</h4>
            <p className="small">{r.overview || "The model returned no overview."}</p>

            {r.themes.length > 0 && (
              <>
                <h4>Themes</h4>
                <ul className="brief-list">
                  {r.themes.map((t, i) => (
                    <li key={i} className="small">
                      <b>{t.name}</b>{t.evidence ? `: ${t.evidence}` : ""}
                      {t.ids.length > 0 && (
                        <span className="dim"> (from {t.ids.map((id) => byId.get(id)?.source).filter(Boolean).join(", ") || "the items below"})</span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}

            {r.stories.length > 0 && (
              <>
                <h4>Per-story analysis</h4>
                <ul className="brief-list">
                  {r.stories.map((s) => {
                    const ref = byId.get(s.id);
                    return (
                      <li key={s.id} className="small">
                        <b>{ref ? ref.title : `item ${s.id}`}</b>
                        {ref && <span className="dim"> · {ref.source}, {ago(ref.published)}</span>}
                        {s.whatHappened && <div>What happened: {s.whatHappened}</div>}
                        {s.whyItMatters && <div>Why it matters: {s.whyItMatters}</div>}
                        {s.whatToWatch && <div className="dim">What to watch: {s.whatToWatch}</div>}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            {r.marketRead && (
              <>
                <h4>Forward read <span className="dim small">(model reading of what the news implies, not a forecast)</span></h4>
                <p className="small">
                  <span className={biasClass(r.marketRead.bias)}>{r.marketRead.bias}</span>
                  <span className="dim"> · confidence {r.marketRead.confidence} · horizon {r.marketRead.horizon}</span>
                </p>
                {r.marketRead.reasoning && <p className="small">Reasoning: {r.marketRead.reasoning}</p>}
                {r.marketRead.risks && <p className="small dim">Risks it named: {r.marketRead.risks}</p>}
              </>
            )}

            {r.limits && <p className="small dim">What the model said it could not support: {r.limits}</p>}
          </>
        )}

        {ex && !ex.busy && (
          <p className="small">
            {ex.err ? <span className="down">Export failed: {ex.err}</span> : <span className="up">Exported {ex.name} ({(Number(ex.bytes) / 1024).toFixed(0)} KB)</span>}
            <span className="dim"> Contains the same text as this panel, including the model label and its limits line.</span>
          </p>
        )}

        {data && (
          <p className="small dim">
            Written by {data.model || "the model"} from {data.items.length} headlines and summaries, and nothing else.
            It never saw the full articles. Model output can be wrong or repeat a headline's own bias, which is why the
            reasoning is shown next to it. Not advice, not a prediction stated as fact.
          </p>
        )}
      </div>
    </div>
  );
}
