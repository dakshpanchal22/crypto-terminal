import { useState } from "react";
import { HISTORY_API } from "./hosted";

const EXAMPLES = ["What does the data say about trend and momentum right now?", "Is RSI overbought or oversold on this chart?", "Summarize the last candle and the recent range."];

export function AssistantPanel({ context, symbol }: { context: string; symbol: string }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [a, setA] = useState<{ q: string; text: string; model?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await fetch(`${HISTORY_API}/api/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: question.slice(0, 400), context: context.slice(0, 6000) }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setErr(j.error ?? `The assistant returned HTTP ${r.status}.`); else setA({ q: question, text: String(j.answer ?? ""), model: j.model });
    } catch (e) { setErr(`Could not reach the assistant: ${String(e)}`); }
    setBusy(false);
  };
  return (
    <div className="panel">
      <b>ASSISTANT</b> <span className="dim small">for {symbol}</span>
      <div className="dim small" style={{ margin: "6px 0" }}>Answers only from the numbers below, which are computed from the chart already on your screen. It cannot see news, other pairs or the internet, and it is told not to give trading advice. It can still be wrong: check the figures against the chart. Runs on Cloudflare Workers AI (free tier, a small daily limit).</div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 6 }}>{EXAMPLES.map((e) => <button key={e} onClick={() => { setQ(e); void ask(e); }} disabled={busy}>{e}</button>)}</div>
      <div className="row" style={{ gap: 6 }}>
        <input aria-label="Question" value={q} maxLength={400} placeholder="Ask about the data on this chart" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void ask(q); }} style={{ flex: 1, minWidth: 0 }} />
        <button onClick={() => void ask(q)} disabled={busy || !q.trim()}>{busy ? "Thinking..." : "Ask"}</button>
      </div>
      {err && <div className="warn" style={{ marginTop: 6 }}>{err}</div>}
      {a && <div style={{ marginTop: 8 }}><div className="dim small">Q: {a.q}</div><div style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{a.text}</div><div className="dim small" style={{ marginTop: 4 }}>AI generated{a.model ? ` by ${a.model}` : ""}. Not financial advice.</div></div>}
      <details style={{ marginTop: 8 }}><summary className="dim small">Exactly what the assistant is given</summary><pre className="small" style={{ whiteSpace: "pre-wrap" }}>{context}</pre></details>
    </div>
  );
}
