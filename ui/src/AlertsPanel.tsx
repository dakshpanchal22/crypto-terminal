// Alerts panel: create rules, see what fired. Rules are checked on every data
// refresh and are edge-triggered (fire once per crossing, not every tick).
// With your permission, fired alerts also appear as browser notifications.

import { useEffect, useRef, useState } from "react";
import { AlertContext, AlertEvent, AlertRule, describeRule, evaluateRules, newId, notify, RuleType } from "./alerts";

const STORE_KEY = "ct-alert-rules-v1";
const LOG_KEY = "ct-alert-log-v1";

function loadRules(): AlertRule[] {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function AlertsPanel({ ctx }: { ctx: AlertContext }) {
  const [rules, setRules] = useState<AlertRule[]>(loadRules);
  const [log, setLog] = useState<AlertEvent[]>(() => { try { const v = JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]"); return Array.isArray(v) ? v.slice(0, 50) : []; } catch { return []; } });
  const [type, setType] = useState<RuleType>("price_above");
  const [threshold, setThreshold] = useState("");
  const [verdict, setVerdict] = useState("LEAN LONG");
  const [flipTo, setFlipTo] = useState("positive");
  const [notifAsked, setNotifAsked] = useState(false);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  // Check rules whenever the incoming data changes.
  useEffect(() => {
    const { events, rules: updated } = evaluateRules(rules, ctx, Date.now());
    if (events.length > 0) {
      setLog((l) => [...events, ...l].slice(0, 50));
      events.forEach(notify);
      setRules(updated);
    } else if (updated.some((r, i) => r.armed !== rules[i].armed)) {
      setRules(updated); // silent re-arm
    }
  }, [ctx]);

  useEffect(() => localStorage.setItem(STORE_KEY, JSON.stringify(rules)), [rules]);
  useEffect(() => { try { localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(0, 50))); } catch { /* storage blocked */ } }, [log]);

  const add = () => {
    const noNumber = type === "signal_is" || type === "funding_flip";
    const t = noNumber ? 0 : Number(threshold);
    if (!noNumber && (!Number.isFinite(t) || threshold === "")) return;
    setRules([...rules, { id: newId(), type, threshold: t, verdict: type === "funding_flip" ? flipTo : verdict, armed: true, enabled: true }]);
    setThreshold("");
  };

  const askNotifications = () => {
    setNotifAsked(true);
    if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
  };

  return (
    <div className="panel alerts">
      <h3>Alerts <span className="dim">(checked locally, fire once per crossing)</span></h3>
      <div className="alert-form">
        <select value={type} onChange={(e) => setType(e.target.value as RuleType)}>
          <option value="price_above">price above</option>
          <option value="price_below">price below</option>
          <option value="move_24h_above">24h move over %</option>
          <option value="funding_above">funding above</option>
          <option value="funding_below">funding below</option>
          <option value="funding_flip">funding flips sign</option>
          <option value="oi_above">open interest above $</option>
          <option value="oi_below">open interest below $</option>
          <option value="signal_is">signal becomes</option>
        </select>
        {type === "funding_flip" ? (
          <select value={flipTo} onChange={(e) => setFlipTo(e.target.value)}>
            <option value="positive">to positive</option>
            <option value="negative">to negative</option>
          </select>
        ) : type === "signal_is" ? (
          <select value={verdict} onChange={(e) => setVerdict(e.target.value)}>
            <option>LEAN LONG</option>
            <option>LEAN SHORT</option>
          </select>
        ) : (
          <input value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder={type.startsWith("funding") ? "e.g. 0.0001" : type.startsWith("oi") ? "USD, e.g. 1500000000" : "level"} />
        )}
        <button onClick={add}>Add</button>
      </div>
      {!notifAsked && <button className="link" onClick={askNotifications}>Enable browser notifications</button>}
      {rules.length > 0 && (
        <ul className="alert-rules">
          {rules.map((r) => (
            <li key={r.id}>
              <label className="chip" title="Switch this rule off without deleting it"><input type="checkbox" checked={r.enabled !== false} onChange={(e) => setRules(rules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} />on</label>
              <span>{describeRule(r)}</span>
              <span className={"dim small"}>{r.enabled === false ? "off" : r.armed ? "armed" : "fired, waiting to re-arm"}</span>
              <button className="link" onClick={() => setRules(rules.filter((x) => x.id !== r.id))}>x</button>
            </li>
          ))}
        </ul>
      )}
      {log.length > 0 && (
        <div className="alert-log">
          <div style={{ display: "flex", justifyContent: "space-between" }}><b className="small">Fired (kept in this browser)</b><button className="link small" onClick={() => setLog([])}>clear</button></div>
          {log.slice(0, 8).map((e, i) => (
            <div key={e.ruleId + e.time + i} className="alert-row">
              <span className="dim">{new Date(e.time).toLocaleTimeString()}</span> {e.message}
            </div>
          ))}
        </div>
      )}
      <p className="dim small">Alerts only work while this tab is open. Research tool, never trades.</p>
    </div>
  );
}
