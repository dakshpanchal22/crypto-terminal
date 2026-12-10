import { useEffect, useMemo, useState } from "react";
import { HISTORY_API } from "./hosted";
import { applyPayload, buildPayload, getCode, newCode, setCode, validCode } from "./cloud";

type Health = { ok: boolean; snapshots: number; first: number | null; last: number | null; lastRun?: { ts: number; ok: number; failed: number; errors?: string[] }; symbols: string[]; source: string };
type Point = { ts: number; price: number; vol24h: number; change24h: number };
const fmtT = (ts: number) => new Date(ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtP = (n: number) => (n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toPrecision(4));

function StoredHistory() {
  const [health, setHealth] = useState<Health | null>(null);
  // Two reads, two states: a dead health check must not claim the history read failed, and a history read that
  // returns an error payload must not look like an empty window.
  const [healthErr, setHealthErr] = useState<string | null>(null);
  const [histErr, setHistErr] = useState<string | null>(null);
  const [sym, setSym] = useState("BTC");
  const [hours, setHours] = useState(24);
  const [pts, setPts] = useState<Point[] | null>(null);
  useEffect(() => { fetch(`${HISTORY_API}/api/health`).then((r) => r.json()).then((j) => { setHealth(j); setHealthErr(null); }).catch((e) => setHealthErr(String(e?.message ?? e))); }, []);
  useEffect(() => {
    let dead = false; setPts(null); setHistErr(null);
    fetch(`${HISTORY_API}/api/history?symbol=${encodeURIComponent(sym)}&hours=${hours}`)
      .then((r) => r.json())
      .then((j) => {
        if (dead) return;
        if (typeof j?.error === "string") { setHistErr(j.error); return; }
        setPts(Array.isArray(j.points) ? j.points : []);
      })
      .catch((e) => { if (!dead) setHistErr(String(e?.message ?? e)); });
    return () => { dead = true; };
  }, [sym, hours]);
  const W = 640, H = 180;
  const path = useMemo(() => {
    if (!pts || pts.length < 2) return null;
    const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts, lo = Math.min(...pts.map((p) => p.price)), hi = Math.max(...pts.map((p) => p.price)), span = hi - lo || 1;
    return { d: pts.map((p, i) => `${i ? "L" : "M"}${(((p.ts - t0) / (t1 - t0 || 1)) * (W - 70)).toFixed(1)},${(H - 10 - ((p.price - lo) / span) * (H - 24)).toFixed(1)}`).join(" "), lo, hi };
  }, [pts]);
  const first = pts?.[0], last = pts?.[pts.length - 1];
  return (
    <div className="panel">
      <div className="row" style={{ gap: 8, marginBottom: 6 }}>
        <b>STORED HISTORY</b>
        <select aria-label="Stored symbol" value={sym} onChange={(e) => setSym(e.target.value)}>{(health?.symbols ?? ["BTC"]).map((s) => <option key={s}>{s}</option>)}</select>
        <select aria-label="Window" value={hours} onChange={(e) => setHours(Number(e.target.value))}>{[6, 24, 72, 168].map((h) => <option key={h} value={h}>{h}h</option>)}</select>
      </div>
      <div className="dim small" style={{ marginBottom: 6 }}>Snapshots of Coinbase Exchange 24h stats (USD pairs), written every 5 minutes by our own Cloudflare Worker into a D1 database. Not exchange-grade candles. Coverage starts at the first snapshot below.</div>
      {healthErr && <div className="small warn">The Worker's health check did not answer ({healthErr}), so the stored totals below are unknown. The chart is read separately.</div>}
      {histErr && <div className="small warn">Could not read the stored history for {sym} over {hours}h: {histErr}. Nothing here says the window is empty, only that this read failed.</div>}
      {health && <div className="small">Stored: {health.snapshots} snapshot rows across {health.symbols.length} symbols, from {health.first ? fmtT(health.first) : "n/a"} to {health.last ? fmtT(health.last) : "n/a"}.{health.lastRun && <> Last run stored {health.lastRun.ok} symbols, {health.lastRun.failed} failed{health.lastRun.errors?.length ? ` (${health.lastRun.errors.join(", ")})` : ""}.</>}</div>}
      {pts === null && !histErr && <div className="dim">reading the saved workspace...</div>}
      {pts && pts.length < 2 && <div className="dim">Not enough stored points for {sym} in the last {hours}h yet. Nothing is filled in.</div>}
      {path && first && last && (<>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxWidth: W, background: "var(--bg2, #0b0b0b)", border: "1px solid var(--line)", marginTop: 6 }} role="img" aria-label={`${sym} stored price history`}>
          <path d={path.d} fill="none" stroke="currentColor" strokeWidth="1.5" transform="translate(4,0)" style={{ color: last.price >= first.price ? "#19e3a1" : "#ff5c5c" }} />
          <text x={W - 64} y={14} fill="currentColor" fontSize="11">{fmtP(path.hi)}</text><text x={W - 64} y={H - 4} fill="currentColor" fontSize="11">{fmtP(path.lo)}</text>
        </svg>
        <div className="small">{sym}: {fmtP(first.price)} at {fmtT(first.ts)} to {fmtP(last.price)} at {fmtT(last.ts)} ({(((last.price / first.price) - 1) * 100).toFixed(2)}%), {pts!.length} points. Gaps appear where the cron did not run.</div>
      </>)}
    </div>
  );
}

function Workspaces() {
  const [code, setC] = useState(getCode);
  const [input, setInput] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const hashCode = useMemo(() => { const m = location.hash.match(/ws=([A-Za-z0-9_-]{16,64})/); return m ? m[1] : ""; }, []);
  useEffect(() => { if (hashCode) setInput(hashCode); }, [hashCode]);
  const link = code ? `${location.origin}${location.pathname}#ws=${code}` : "";
  const save = async () => {
    let c = code; if (!c) { c = newCode(); setCode(c); setC(c); }
    setMsg("Saving...");
    try {
      const r = await fetch(`${HISTORY_API}/api/workspace/${c}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(buildPayload(localStorage)) });
      const j = await r.json().catch(() => ({})); setMsg(r.ok ? "Saved to your private workspace." : `Save failed: ${j.error ?? r.status}`);
    } catch (e) { setMsg(`Save failed: ${String(e)}`); }
  };
  const load = async () => {
    const c = input.trim(); if (!validCode(c)) { setMsg("That is not a valid code (16 to 64 letters, digits, - or _)."); return; }
    if (!window.confirm("Loading replaces your saved workspaces, watchlists, panel layout and drawings in this browser with the cloud copy. Continue?")) return;
    setMsg("Loading...");
    try {
      const r = await fetch(`${HISTORY_API}/api/workspace/${c}`); const j = await r.json();
      if (!r.ok) { setMsg(r.status === 404 ? "No workspace saved under that code." : `Load failed: ${j.error ?? r.status}`); return; }
      const s = applyPayload(j.data, localStorage); setCode(c); setMsg(`Loaded ${s.workspaces} workspaces and ${s.drawings} drawings. Reloading...`); setTimeout(() => { location.hash = ""; location.reload(); }, 600);
    } catch (e) { setMsg(`Load failed: ${String(e)}`); }
  };
  return (
    <div className="panel">
      <b>PRIVATE WORKSPACE SYNC</b>
      <div className="dim small" style={{ margin: "6px 0" }}>Saves your workspaces, watchlists, panel layout and chart drawings to our Cloudflare Worker under a random secret code. There are no accounts: anyone who has the code can read and overwrite that copy, so treat the link like a password. Never put keys or secrets in a workspace. Up to 64 KB.</div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button onClick={save}>{code ? "Save to cloud" : "Create private code and save"}</button>
        {code && <button onClick={() => { if (window.confirm("Forget this code in this browser? The cloud copy stays reachable by anyone who has the code.")) { localStorage.removeItem("ks.cloud.code.v1"); setC(""); setMsg("Code forgotten here."); } }}>Forget code</button>}
      </div>
      {code && <div className="small" style={{ marginTop: 6, wordBreak: "break-all" }}>Your private link: <a href={link}>{link}</a></div>}
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <input aria-label="Workspace code" placeholder="paste a workspace code" value={input} onChange={(e) => setInput(e.target.value)} style={{ width: 300 }} />
        <button onClick={load}>Load from code</button>
      </div>
      {hashCode && <div className="small" style={{ marginTop: 4 }}>A code from the link you opened is filled in above. Press Load to use it.</div>}
      {msg && <div className="small" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}

export function CloudPanel() { return (<div style={{ display: "grid", gap: 8 }}><StoredHistory /><Workspaces /></div>); }
