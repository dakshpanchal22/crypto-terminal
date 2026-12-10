import { fmtDateTime, fmtDay } from "./format";
import { useEffect, useState } from "react";
import { registryStats, type Registry } from "./registry";
import { SOURCES, MODE_LABEL } from "./sources";
import { PROVIDERS, ping, classifyHealth, appendPing, summarize, loadHistory, saveHistory, ageLabel, type PingResult } from "./providers";

export function CoverageView({ reg, err }: { reg: Registry | null; err: string | null }) {
  const [hist, setHist] = useState<Record<string, PingResult[]>>(loadHistory);
  const [running, setRunning] = useState(false);
  const [now, setNow] = useState(Date.now());
  const stats = reg ? registryStats(reg) : null;

  async function run() {
    setRunning(true);
    const results = await Promise.all(PROVIDERS.filter((p) => p.pingUrl).map((p) => ping(p)));
    setHist((h) => {
      const n = { ...h };
      for (const r of results) n[r.id] = appendPing(n[r.id] ?? [], r);
      saveHistory(n);
      return n;
    });
    setNow(Date.now());
    setRunning(false);
  }
  useEffect(() => { void run(); }, []);

  return (
    <div className="page">
      <div className="panel">
        <h3>Coverage <small>what this build knows and what it does not</small></h3>
        <p className="warn">This terminal does not claim to cover every digital asset or every market. Numbers below are counts from specific snapshots and providers.</p>
        {err && <div className="warn">Registry snapshot unavailable: {err}</div>}
        {/* Before the snapshot lands this page was a heading and a warning with nothing under them, which reads as
            an empty result rather than a pending one. */}
        {!reg && !err && <div className="dim">Reading the registry snapshot...</div>}
        {stats && reg && (
          <table><tbody>
            <tr><td>Assets in registry snapshot</td><td><b>{stats.total.toLocaleString()}</b></td></tr>
            <tr><td>With at least one contract address</td><td>{stats.withContracts.toLocaleString()} across {stats.networks} networks</td></tr>
            <tr><td>Coins / tokens / unclassified</td><td>{stats.coins.toLocaleString()} / {stats.tokens.toLocaleString()} / {stats.unclassified.toLocaleString()}</td></tr>
            <tr><td>Active / inactive / activity unknown</td><td>{stats.active.toLocaleString()} / {stats.inactive.toLocaleString()} / {stats.unknownActivity.toLocaleString()}</td></tr>
            <tr><td>Cross-referenced to a second provider</td><td>{stats.withSecondSource.toLocaleString()} (exact name+ticker match, unverified)</td></tr>
            <tr><td>Snapshot generated</td><td>{fmtDay(Date.parse(reg.generatedAt))} ({ageLabel(Date.parse(reg.generatedAt), now)})</td></tr>
          </tbody></table>
        )}
        {reg && (
          <table><thead><tr><th>Snapshot source</th><th>Status</th><th>Records</th><th>Fetched</th></tr></thead><tbody>
            {reg.sources.map((s) => <tr key={s.id}><td>{s.id}</td><td className={s.ok ? "up" : "down"}>{s.ok ? "ok" : "failed: " + (s.error ?? "")}</td><td>{s.count.toLocaleString()}</td><td className="dim">{fmtDateTime(Date.parse(s.fetchedAt))}</td></tr>)}
          </tbody></table>
        )}
      </div>

      <div className="panel">
        <h3>Provider health <small>measured from this browser, now</small> <button onClick={() => void run()} disabled={running}>{running ? "checking..." : "re-check"}</button></h3>
        <table><thead><tr><th>Provider</th><th>Type</th><th>Status</th><th>Latency</th><th>Median</th><th>Error rate</th><th>Last OK</th><th>Note</th></tr></thead><tbody>
          {PROVIDERS.map((p) => {
            const h = hist[p.id] ?? [];
            const last = h[h.length - 1];
            const s = summarize(h);
            const st = p.pingUrl ? classifyHealth(last) : "not browser-accessible";
            const cls = st === "healthy" ? "up" : st === "down" || st === "rate-limited" ? "down" : "dim";
            return (
              <tr key={p.id}><td>{p.name}</td><td className="dim">{p.category}</td><td className={cls}>{st}</td>
                <td>{last?.ms != null ? last.ms + " ms" : ""}</td><td>{s.medianMs != null ? s.medianMs + " ms" : ""}</td>
                <td>{s.errorRate != null ? Math.round(s.errorRate * 100) + "% of " + s.checks : ""}</td>
                <td className="dim">{p.pingUrl ? ageLabel(s.lastOkAt, now) : ""}</td><td className="dim small">{p.note}</td></tr>
            );
          })}
        </tbody></table>
        <p className="small dim">Health history is kept in this browser only (last 30 checks). A provider that is down here may be fine elsewhere, and the reverse. CoinGecko without a key rate limits quickly, so it can show rate-limited under normal use.</p>
      </div>
      <div className="panel">
        <h3>Data sources by screen <small>where the numbers come from, how fresh they are, what they cannot do</small></h3>
        <table><thead><tr><th>Screen</th><th>Source</th><th>Mode</th><th>Freshness</th><th>Limits</th></tr></thead><tbody>
          {SOURCES.map((r) => <tr key={r.screen}><td>{r.key} {r.screen}</td><td className="small">{r.source}</td><td>{MODE_LABEL[r.mode]}</td><td className="dim small">{r.fresh}</td><td className="dim small">{r.limits}</td></tr>)}
        </tbody></table>
        <p className="small dim">Not built: wallet search beyond Ethereum mainnet and Bitcoin, holder distribution, address labels, stored history, order-book depth beyond what venues stream, any trading. This list is written by hand and describes the build, not live status.</p>
      </div>
    </div>
  );
}
