// The project dashboard: what this is, what is done, what is being worked on, what is next, what is missing,
// what build is being served, and whether the data pipeline is actually running.
//
// Two rules shape every line here:
//   - The plan is read from ui/public/plan.json, which is edited in the repo. If this page and the repo disagree,
//     the page is right and the file is wrong, so the file gets fixed.
//   - Nothing here is asserted. The build name is read off this page's own loaded script, the commits come from
//     the public GitHub API, the collector state comes from the worker's own /api/health, and each venue is pinged
//     from this browser now. A number we have not measured is not printed as zero.
import { useEffect, useMemo, useState } from "react";
import { HISTORY_API } from "./hosted";
import { PROVIDERS, ageLabel, appendPing, classifyHealth, loadHistory, ping, saveHistory, type PingResult } from "./providers";
import { Reading, EmptyNote } from "./states";
import { ReadFailed } from "./Fresh";

type Item = { title: string; detail?: string; evidence?: string };
type Plan = {
  updated: string;
  what: string;
  focus: string;
  done: Item[];
  inProgress: Item[];
  next: Item[];
  missing: Item[];
  tests: { count: number; files: number; at: string; how: string };
  recent: { at: string; what: string }[];
};

type Commit = { sha: string; message: string; date: string; url: string };
type Collector = {
  ok: boolean;
  snapshots: number;
  first: number | null;
  last: number | null;
  lastRun: { ts: number; ok: number; failed: number; errors: string[] } | null;
  symbols: string[];
  deriv?: { samples: number; first: number | null; last: number | null; lastRun: { ts: number; ok?: number; failed?: number } | null; error?: string };
};

const BASE = import.meta.env.BASE_URL;
const COMMITS_KEY = "ks.commits.v1";
const COMMITS_TTL = 10 * 60_000;

/** The script this page actually loaded. Reading it from the performance timeline means the page cannot claim a
 *  build it is not running, which is the whole point of printing it. */
function servedBundle(): string | null {
  try {
    const names = performance
      .getEntriesByType("resource")
      .map((r) => r.name)
      .filter((n) => /\/assets\/index-.*\.js$/.test(n));
    return names.length ? names[names.length - 1].split("/").pop() ?? null : null;
  } catch {
    return null;
  }
}

function whenLocal(ms: number | null): string {
  if (!ms) return "never";
  return new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function secs(ms: number | null, now: number): string {
  if (!ms) return "never";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
}

export function DashboardView() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planErr, setPlanErr] = useState(false);
  const [planNonce, setPlanNonce] = useState(0);

  const [commits, setCommits] = useState<Commit[] | null>(null);
  const [commitsAt, setCommitsAt] = useState<number | null>(null);
  const [commitsErr, setCommitsErr] = useState<string | null>(null);
  const [commitsNonce, setCommitsNonce] = useState(0);

  const [collector, setCollector] = useState<Collector | null>(null);
  const [collectorErr, setCollectorErr] = useState(false);
  const [collectorNonce, setCollectorNonce] = useState(0);

  const [hist, setHist] = useState<Record<string, PingResult[]>>(loadHistory);
  const [pingsDone, setPingsDone] = useState(false);
  const [pingNonce, setPingNonce] = useState(0);
  const [now, setNow] = useState(Date.now());

  const bundle = useMemo(servedBundle, []);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  // The plan file.
  useEffect(() => {
    let dead = false;
    setPlanErr(false);
    fetch(`${BASE}plan.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Plan) => { if (!dead) setPlan(j); })
      .catch(() => { if (!dead) setPlanErr(true); });
    return () => { dead = true; };
  }, [planNonce]);

  // Commits: the public GitHub API, cached so a reload does not spend the unauthenticated budget. When the cache is
  // still warm the page shows it and says how old it is instead of calling again.
  useEffect(() => {
    let dead = false;
    const cached = (() => {
      try {
        const raw = JSON.parse(localStorage.getItem(COMMITS_KEY) ?? "null") as { at: number; items: Commit[] } | null;
        return raw && Array.isArray(raw.items) && raw.items.length ? raw : null;
      } catch { return null; }
    })();
    if (cached) { setCommits(cached.items); setCommitsAt(cached.at); }
    if (cached && Date.now() - cached.at < COMMITS_TTL) { setCommitsErr(null); return () => { dead = true; }; }
    setCommitsErr(null);
    fetch("https://api.github.com/repos/dakshpanchal22/crypto-terminal/commits?per_page=8", { headers: { accept: "application/vnd.github+json" } })
      .then((r) => {
        if (r.status === 403 || r.status === 429) throw new Error("rate limited by GitHub, which allows 60 unauthenticated reads an hour from one address");
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((j: any[]) => {
        if (dead || !Array.isArray(j)) return;
        const items: Commit[] = j.map((c) => ({
          sha: String(c.sha ?? "").slice(0, 7),
          message: String(c.commit?.message ?? "").split("\n")[0],
          date: String(c.commit?.author?.date ?? ""),
          url: String(c.html_url ?? ""),
        }));
        setCommits(items);
        setCommitsAt(Date.now());
        try { localStorage.setItem(COMMITS_KEY, JSON.stringify({ at: Date.now(), items })); } catch { /* storage blocked: just not cached */ }
      })
      .catch((e) => { if (!dead) setCommitsErr(String(e.message ?? e)); });
    return () => { dead = true; };
  }, [commitsNonce]);

  // The collector, from the worker's own health route.
  useEffect(() => {
    let dead = false;
    setCollectorErr(false);
    fetch(`${HISTORY_API}/api/health`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Collector) => { if (!dead) setCollector(j); })
      .catch(() => { if (!dead) setCollectorErr(true); });
    return () => { dead = true; };
  }, [collectorNonce]);

  // Every venue and source, pinged from this browser now. A 200 with nothing usable still shows as answered; the
  // panels say what came back, and this table never upgrades an answer into a healthy feed.
  useEffect(() => {
    let dead = false;
    setPingsDone(false);
    (async () => {
      const out: PingResult[] = [];
      await Promise.all(PROVIDERS.map(async (p) => { out.push(await ping(p)); }));
      if (dead) return;
      setHist((cur) => {
        const next = { ...cur };
        for (const r of out) next[r.id] = appendPing(next[r.id] ?? [], r);
        saveHistory(next);
        return next;
      });
      setPingsDone(true);
    })();
    return () => { dead = true; };
  }, [pingNonce]);

  const rows = useMemo(() => {
    return PROVIDERS.map((p) => {
      const h = hist[p.id] ?? [];
      const last = h[h.length - 1];
      const lastOk = [...h].reverse().find((x) => x.ok) ?? null;
      return { p, last, lastOk, health: classifyHealth(last) };
    });
  }, [hist]);

  const failing = rows.filter((r) => r.last && !r.last.ok);

  return (
    <div className="dash">
      <section className="dash-head">
        <h2>Project status</h2>
        {plan ? (
          <>
            <p className="small">{plan.what}</p>
            <p className="small dim">
              Focus now: <b>{plan.focus}</b>
            </p>
            <p className="small dim">Plan file last edited {new Date(plan.updated).toLocaleString()}. A link to the terminal: <a href="#/terminal">open the chart terminal</a>.</p>
          </>
        ) : planErr ? (
          <ReadFailed what="the plan file" onRetry={() => setPlanNonce((n) => n + 1)} />
        ) : (
          <Reading what="the plan file" onRetry={() => setPlanNonce((n) => n + 1)} />
        )}
      </section>

      {/* 1. The plan. This is the primary content: done only when deployed and proven, and the gaps stated plainly. */}
      <section className="dash-grid">
        <PlanCard title="Done, deployed and proven" tone="ok" items={plan?.done ?? []} loading={!plan && !planErr} />
        <PlanCard title="Being worked on now" tone="now" items={plan?.inProgress ?? []} loading={!plan && !planErr} />
        <PlanCard title="Next" tone="next" items={plan?.next ?? []} loading={!plan && !planErr} />
        <PlanCard title="Still missing" tone="miss" items={plan?.missing ?? []} loading={!plan && !planErr} />
      </section>

      {/* 2. The code: the build actually served, the recent commits, the tests as last recorded. */}
      <section className="dash-card">
        <h3>The code</h3>
        <p className="small">
          Served build: <b>{bundle ?? "could not be read from this page"}</b>
          {bundle ? <span className="dim"> — read off the script this page loaded, so it is the build you are running.</span> : null}
        </p>
        <p className="small dim">
          GitHub Pages rebuilds on every push to main, so the served build above is the deploy. There is no separate deploy
          timestamp to read without a build stamp in the page, and this page will not invent one.
        </p>
        {plan && (
          <p className="small">
            Tests: <b>{plan.tests.count}</b> in {plan.tests.files} files, recorded {new Date(plan.tests.at).toLocaleString()}.{" "}
            <span className="dim">{plan.tests.how}</span>
          </p>
        )}
        <h4 className="small">Recent commits</h4>
        {commits && commits.length ? (
          <>
            <ol className="dash-commits">
              {commits.map((c) => (
                <li key={c.sha}>
                  <a href={c.url} target="_blank" rel="noreferrer"><code>{c.sha}</code></a>{" "}
                  <span className="small">{c.message}</span>{" "}
                  <span className="dim small">{c.date ? new Date(c.date).toLocaleString() : ""}</span>
                </li>
              ))}
            </ol>
            {commitsAt && <p className="small dim">Cached {ageLabel(commitsAt, now)}; refreshed at most every 10 minutes so the page cannot hammer GitHub's public API.</p>}
          </>
        ) : commitsErr ? (
          <p className="small warn">
            Could not read the commit list: {commitsErr}. Nothing here is a claim about the repository.{" "}
            <button onClick={() => setCommitsNonce((n) => n + 1)}>Try again</button>
          </p>
        ) : (
          <Reading what="the recent commits from GitHub" onRetry={() => setCommitsNonce((n) => n + 1)} />
        )}
      </section>

      {/* 3. The pipeline, as project status: the collector, then every venue and source pinged now. */}
      <section className="dash-card">
        <h3>The data pipeline</h3>
        {collector ? (
          <>
            <p className="small">
              Collector last ran <b>{collector.lastRun ? whenLocal(collector.lastRun.ts * 1000) : "never recorded"}</b>
              {collector.lastRun ? (
                <>
                  {" "}and wrote <b>{collector.lastRun.ok}</b> symbol{collector.lastRun.ok === 1 ? "" : "s"}
                  {collector.lastRun.failed > 0 ? <span className="warn"> with {collector.lastRun.failed} failed</span> : ", none failed"}
                  {collector.lastRun.errors?.length ? <span className="dim"> ({collector.lastRun.errors.join("; ")})</span> : null}
                </>
              ) : null}
              .
            </p>
            <p className="small">
              Rows stored: <b>{collector.snapshots}</b>, newest sample {collector.last ? `${secs(collector.last * 1000, now)} old` : "none"}.
              {collector.last ? <span className="dim"> A sample older than ten minutes means the collector has stopped.</span> : null}
            </p>
            <p className="small dim">
              Derivative samples: {collector.deriv && !collector.deriv.error ? `${collector.deriv.samples}, newest ${collector.deriv.last ? secs(collector.deriv.last * 1000, now) + " old" : "none"}` : collector.deriv?.error ?? "not reported"}.
              Tracked symbols: {collector.symbols?.join(", ") || "none reported"}.
            </p>
          </>
        ) : collectorErr ? (
          <ReadFailed what="the collector's health route" onRetry={() => setCollectorNonce((n) => n + 1)} />
        ) : (
          <Reading what="the collector's health route" onRetry={() => setCollectorNonce((n) => n + 1)} />
        )}

        <h4 className="small">Venues and sources, pinged from this browser now</h4>
        {!pingsDone && rows.every((r) => !r.last) ? (
          <Reading what="each venue and source" onRetry={() => setPingNonce((n) => n + 1)} />
        ) : (
          <>
            <p className="small">
              {failing.length === 0 ? (
                <span className="dim">Every source answered on the last check. That is one check from this browser, not a claim about the venue's global status.</span>
              ) : (
                <span className="warn">
                  {failing.length} of {rows.length} did not answer on the last check: {failing.map((f) => f.p.name).join(", ")}.{" "}
                  <button onClick={() => setPingNonce((n) => n + 1)}>Check again</button>
                </span>
              )}
            </p>
            <div className="dash-tablewrap">
              <table className="dash-table">
                <thead>
                  <tr><th>Source</th><th>Last check</th><th>Answer</th><th>Last success</th></tr>
                </thead>
                <tbody>
                  {rows.map(({ p, last, lastOk, health }) => (
                    <tr key={p.id} className={health === "down" || health === "rate-limited" ? "bad" : ""}>
                      <td>{p.name}</td>
                      <td className="dim small">{last ? ageLabel(last.at, now) : "not checked"}</td>
                      <td className="small">
                        {!last ? "—" : last.ok ? `answered${last.ms !== null ? ` in ${last.ms} ms` : ""}` : last.status === 429 ? "rate limited" : "no answer"}
                      </td>
                      <td className="dim small">{lastOk ? ageLabel(lastOk.at, now) : "never in this browser"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!failing.length && pingsDone ? <EmptyNote what="No source" /> : null}
          </>
        )}
      </section>

      {/* 4. What broke and what was fixed, so the project reads as tended rather than only extended. */}
      <section className="dash-card">
        <h3>What broke and what was fixed</h3>
        {plan && plan.recent.length ? (
          <ul className="dash-recent">
            {plan.recent.map((r) => (
              <li key={r.at + r.what}>
                <span className="dim small">{new Date(r.at).toLocaleString()}</span> {r.what}
              </li>
            ))}
          </ul>
        ) : plan ? (
          <EmptyNote what="The plan file" />
        ) : planErr ? (
          <p className="small dim">Nothing to show while the plan file cannot be read.</p>
        ) : (
          <Reading what="the fix log" />
        )}
      </section>
    </div>
  );
}

function PlanCard({ title, tone, items, loading }: { title: string; tone: "ok" | "now" | "next" | "miss"; items: Item[]; loading: boolean }) {
  return (
    <div className={`dash-card plan-${tone}`}>
      <h3>
        {title} <span className="dim small">({items.length})</span>
      </h3>
      {loading ? (
        <p className="small dim">Reading the plan file...</p>
      ) : items.length === 0 ? (
        <p className="small dim">Nothing listed here in the plan file.</p>
      ) : (
        <ul className="dash-plan">
          {items.map((i) => (
            <li key={i.title}>
              <b>{i.title}</b>
              {(i.evidence || i.detail) && <div className="small dim">{i.evidence ?? i.detail}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
