// Alerts panel: create rules, see what fired. Rules are checked on every data
// refresh and are edge-triggered (fire once per crossing, not every tick).
// With your permission, fired alerts also appear as browser notifications.

import { useEffect, useRef, useState } from "react";
import { AlertContext, AlertEvent, AlertRule, describeRule, evaluateRules, newId, notify, RuleType } from "./alerts";

const STORE_KEY = "ct-alert-rules-v1";

function loadRules(): AlertRule[] {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function AlertsPanel({ ctx }: { ctx: AlertContext }) {
  const [rules, setRules] = useState<AlertRule[]>(loadRules);
  const [log, setLog] = useState<AlertEvent[]>([]);
  const [type, setType] = useState<RuleType>("price_above");
  const [threshold, setThreshold] = useState("");
  const [verdict, setVerdict] = useState("LEAN LONG");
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

  const add = () => {
    const t = type === "signal_is" ? 0 : Number(threshold);
    if (type !== "signal_is" && (!Number.isFinite(t) || threshold === "")) return;
    setRules([...rules, { id: newId(), type, threshold: t, verdict, armed: true }]);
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
          <option value="signal_is">signal becomes</option>
        </select>
        {type === "signal_is" ? (
          <select value={verdict} onChange={(e) => setVerdict(e.target.value)}>
            <option>LEAN LONG</option>
            <option>LEAN SHORT</option>
          </select>
        ) : (
          <input value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder={type.startsWith("funding") ? "e.g. 0.0001" : "level"} />
        )}
        <button onClick={add}>Add</button>
      </div>
      {!notifAsked && <button className="link" onClick={askNotifications}>Enable browser notifications</button>}
      {rules.length > 0 && (
        <ul className="alert-rules">
          {rules.map((r) => (
            <li key={r.id}>
              <span>{describeRule(r)}</span>
              <span className={"dim small"}>{r.armed ? "armed" : "fired, waiting to re-arm"}</span>
              <button className="link" onClick={() => setRules(rules.filter((x) => x.id !== r.id))}>x</button>
            </li>
          ))}
        </ul>
      )}
      {log.length > 0 && (
        <div className="alert-log">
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
