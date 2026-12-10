import { useState } from "react";
import { browserStore, readControlsOpen, writeControlsOpen } from "./controlsPref";
import { CHART_TYPES, cleanPair, isPair, type ChartType } from "./chartTools";
import { indLabel, useParams } from "./chart/params";
import { IND_LABELS, PANELS, upsertWorkspace, type Indicators, type PanelId, type PanelState, type Workspace } from "./workspace";

const PANEL_LABELS: Record<PanelId, string> = { watchlist: "Watchlist", signal: "Signal", alerts: "Alerts", paper: "Paper (fake money)", orderbook: "Order book", trades: "Trades", derivatives: "Funding & OI", liquidations: "Liquidations", spot: "Spot", news: "News", screener: "Screener", risk: "Risk", forward: "Forward read" };

type Props = {
  chartType: ChartType; setChartType: (t: ChartType) => void;
  ind: Indicators; setInd: (i: Indicators) => void;
  compare: string[]; setCompare: (s: string[]) => void;
  panels: PanelState; setPanels: (p: PanelState) => void;
  workspaces: Workspace[]; setWorkspaces: (w: Workspace[]) => void;
  current: () => Workspace; apply: (w: Workspace) => void;
};

export function ChartControls(p: Props) {
  const prm = useParams();
  const [cmp, setCmp] = useState("");
  const [cmpErr, setCmpErr] = useState<string | null>(null);
  const [sel, setSel] = useState("");
  const [name, setName] = useState("");
  // This stack is eleven chart types, twenty-two indicators and a workspace row, about 450px before the chart
  // even starts. Below 1600px it collapses behind one control, because on a laptop that is most of the fold and on
  // a projector it is the whole of it. Above 1600px the toggle is hidden and everything stays open. The visitor's
  // choice is remembered in storage, so opening it to show someone something survives a reload or a section change.
  const [open, setOpen] = useState(() => readControlsOpen(browserStore()));
  const toggle = () => setOpen((v) => { const next = !v; writeControlsOpen(browserStore(), next); return next; });

  function addCompare() {
    const s = cleanPair(cmp);
    if (!isPair(s)) { setCmpErr("Use a pair like ETHUSDT."); return; }
    if (p.compare.includes(s)) { setCmpErr(`${s} is already compared.`); return; }
    if (p.compare.length >= 3) { setCmpErr("Up to 3 compare symbols."); return; }
    setCmpErr(null); p.setCompare([...p.compare, s]); setCmp("");
  }
  return (
    <div className="controls">
      <button className="ctl-toggle" aria-expanded={open} onClick={toggle}>{open ? "Hide chart and panel controls" : "Chart and panel controls"}</button>
      <div className={"ctl-body" + (open ? " open" : "")}>
      <div className="toolbar">
        <span className="dim small">Type</span>
        {CHART_TYPES.map((c) => <button key={c.id} className={p.chartType === c.id ? "active" : ""} onClick={() => p.setChartType(c.id)}>{c.label}</button>)}
        <span className="dim small" style={{ marginLeft: 10 }}>Compare</span>
        {p.compare.map((s) => <button key={s} className="active" onClick={() => p.setCompare(p.compare.filter((x) => x !== s))} title={`Stop comparing ${s}`}>{s} x</button>)}
        {p.compare.length < 3 && <><input aria-label="Compare with pair" placeholder="ETHUSDT" value={cmp} onChange={(e) => setCmp(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCompare()} style={{ width: 90 }} /><button onClick={addCompare}>add</button></>}
        {p.compare.length > 0 && <button onClick={() => p.setCompare([])} title="Clear all comparisons">clear</button>}
        {cmpErr && <span className="down small">{cmpErr}</span>}
      </div>
      <div className="toolbar">
        <span className="dim small">Indicators</span>
        {(Object.keys(IND_LABELS) as (keyof Indicators)[]).map((k) => <label key={k} className="chip"><input type="checkbox" checked={p.ind[k]} onChange={(e) => p.setInd({ ...p.ind, [k]: e.target.checked })} />{indLabel(k, IND_LABELS[k], prm)}</label>)}
      </div>
      <div className="toolbar">
        <span className="dim small">Workspace</span>
        <select aria-label="Saved workspaces" value={sel} onChange={(e) => { setSel(e.target.value); const w = p.workspaces.find((x) => x.name === e.target.value); if (w) p.apply(w); }}>
          <option value="">(none selected)</option>{p.workspaces.map((w) => <option key={w.name}>{w.name}</option>)}
        </select>
        <input aria-label="Workspace name" placeholder="name" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 110 }} />
        <button onClick={() => { const n = (name || sel).trim(); if (!n) return; p.setWorkspaces(upsertWorkspace(p.workspaces, { ...p.current(), name: n })); setSel(n); setName(""); }}>save</button>
        <button disabled={!sel} onClick={() => { p.setWorkspaces(p.workspaces.filter((w) => w.name !== sel)); setSel(""); }}>delete</button>
        <details className="menu"><summary>Panels</summary>
          <div className="menubody">{PANELS.map((id) => <label key={id} className="chip"><input type="checkbox" checked={p.panels[id]} onChange={(e) => p.setPanels({ ...p.panels, [id]: e.target.checked })} />{PANEL_LABELS[id]}</label>)}</div>
        </details>
      </div>
      </div>
    </div>
  );
}
