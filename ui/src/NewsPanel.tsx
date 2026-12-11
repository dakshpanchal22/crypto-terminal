// News panel: live crypto headlines read server-side by Krypto Shesha's Worker from public RSS feeds,
// exchange announcement feeds and status feeds. Each row is the source's own headline, time and summary with a
// link out; clicking a row opens the detail view, which can fetch the article itself and have the model read
// that one story. Nothing is scored or rewritten here, and a feed that is down is shown as down.

import { fmtDateTime } from "./format";
import { useEffect, useMemo, useRef, useState } from "react";
import { Fresh, ReadFailed } from "./Fresh";
import { Reading } from "./states";
import { parseTickers } from "./chartTools";
import { ago, baseOf, fetchBrief, fetchNewsFeed, fetchStoryAnalysis, type BriefPayload, type FeedSource, type NewsItem, type StoryPayload } from "./news";
import { assetFilters, clusterStories, corroboration, diffSnapshot, marketMoves, missingMoves, parseSnapshot, publicationOrder, sourceQuality, takeSnapshot, type NewsSnapshot, type StoryCluster } from "./newsDesk";
import { downloadStoryPdf, downloadStoryXlsx } from "./exporters";
import { HISTORY_API } from "./hosted";
import { NewsBrief } from "./NewsBrief";
import { failureTone, useProviderRetry } from "./retry";
import { useOnScreen } from "./polling";

const SNAP_KEY = "ks-news-snapshot-v1";
const PREFETCH_KEY = "ks-brief-prefetch-at";
const PREFETCH_EVERY_MS = 10 * 60 * 1000;

const money = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: n >= 100 ? 2 : 4 });

export function NewsPanel({ symbol }: { symbol: string }) {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [sources, setSources] = useState<FeedSource[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [when, setWhen] = useState<number | null>(null);
  const [failAt, setFailAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(Date.now());
  const [busy, setBusy] = useState(true);
  const [onlyCoin, setOnlyCoin] = useState(false);
  const [assets, setAssets] = useState<string[]>([]);
  const [newOnly, setNewOnly] = useState(false);
  const [open, setOpen] = useState<StoryCluster | null>(null);
  const [brief, setBrief] = useState(false);
  const [prefetched, setPrefetched] = useState<BriefPayload | null>(null);
  const [briefBusy, setBriefBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<NewsSnapshot | null>(() => parseSnapshot(localStorage.getItem(SNAP_KEY)));
  const lastHash = useRef<string | null>(null);
  const [tick, setTick] = useState(0);
  const [mkt, setMkt] = useState<Record<string, { last: number; changePct: number }>>({});
  const [mktAt, setMktAt] = useState<number | null>(null);
  const [mktFail, setMktFail] = useState<number | null>(null);
  const onScreen = useOnScreen();
  const feedRetry = useProviderRetry(!!failAt && !busy && items.length === 0, () => { setBusy(true); setTick((t) => t + 1); });

  useEffect(() => {
    let dead = false;
    if (!onScreen) return;
    const load = () =>
      fetchNewsFeed(HISTORY_API)
        .then((p) => {
          if (dead) return;
          setItems(p.items);
          setSources(p.sources);
          setErr(p.error);
          // p.fetched is when the Worker last read the feeds. With an error and no fetched time there is no
          // good read to show, so the attempt is recorded as failed rather than stamped as current.
          setWhen(p.fetched ?? (p.error ? null : Date.now()));
          setFailAt(p.error ? Date.now() : null);
          setNow(Date.now());
          setBusy(false);
          // A new story set means the brief is out of date: fetch the next one now so the button is instant.
          if (p.hash && p.hash !== lastHash.current) {
            lastHash.current = p.hash;
            // The Worker regenerates a brief at most every ten minutes to stay inside the free AI allowance,
            // so asking more often than that would only burn the daily cap for the same analysis.
            const lastPrefetch = Number(localStorage.getItem(PREFETCH_KEY) || 0);
            if (Date.now() - lastPrefetch < PREFETCH_EVERY_MS) return;
            localStorage.setItem(PREFETCH_KEY, String(Date.now()));
            setPrefetched(null);
            setBriefBusy(true);
            fetchBrief(HISTORY_API)
              .then((b) => { if (!dead) setPrefetched(b.report ? b : null); })
              .catch(() => {})
              .finally(() => { if (!dead) setBriefBusy(false); });
          }
        })
        .catch((e) => {
          if (dead) return;
          setErr(String((e as Error)?.message ?? e).slice(0, 90));
          setBusy(false);
          setFailAt(Date.now());
        });
    load();
    const t = setInterval(load, 60000);
    return () => { dead = true; clearInterval(t); };
  }, [tick, onScreen]);

  // The reference coins for the header. Kept apart from the story list on purpose: this is what the market did
  // over 24 hours, with no story attached to it, so the reader gets context without a causal read.
  useEffect(() => {
    let dead = false;
    if (!onScreen) return;
    const go = () =>
      fetch("https://data-api.binance.vision/api/v3/ticker/24hr?symbols=" + encodeURIComponent(JSON.stringify(["BTCUSDT", "ETHUSDT"])))
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
        .then((j) => { if (!dead) { setMkt(parseTickers(j)); setMktAt(Date.now()); setMktFail(null); } })
        .catch(() => { if (!dead) setMktFail(Date.now()); });
    go();
    const t = setInterval(go, 60000);
    return () => { dead = true; clearInterval(t); };
  }, [onScreen]);

  // Stories, not headlines: one row per event, ranked by the impact score whose basis is printed on the row.
  const clusters = useMemo(() => clusterStories(items, now), [items, now]);
  const diff = useMemo(() => diffSnapshot(snapshot, clusters), [snapshot, clusters]);
  const addedIds = useMemo(() => new Set(diff.added.map((i) => i.id)), [diff]);
  const chips = useMemo(() => assetFilters(clusters, 8), [clusters]);
  // How much of tonight's news has a single carrier. Shown in the header because it is a fact about the feed a
  // reader should feel, not a number to go looking for.
  const failed = !!failAt && !busy;
  const moves = useMemo(() => marketMoves(mkt), [mkt]);
  const missing = useMemo(() => missingMoves(mkt), [mkt]);
  const singleCount = useMemo(() => clusters.filter((c) => corroboration(c).single).length, [clusters]);

  const shown = useMemo(() => clusters.filter((c) => {
    if (onlyCoin && !c.assets.includes(baseOf(symbol))) return false;
    if (assets.length && !assets.some((a) => c.assets.includes(a))) return false;
    if (newOnly && !c.items.some((i) => addedIds.has(i.id))) return false;
    return true;
  }), [clusters, onlyCoin, assets, newOnly, addedIds, symbol]);

  const up = sources.filter((s) => s.ok);
  const down = sources.filter((s) => !s.ok);
  const toggleAsset = (a: string) => setAssets((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]));
  const markChecked = () => {
    const snap = takeSnapshot(clusters, Date.now());
    localStorage.setItem(SNAP_KEY, JSON.stringify(snap));
    setSnapshot(snap);
  };
  const sinceLabel = diff.since ? ago(diff.since, now) : null;

  return (
    <div className="panel news">
      <h3>
        News{" "}
        {/* Zero is a claim. With a failed read and nothing held there is nothing to count, so the header says so
            instead of printing "0 stories from 0 headlines" next to a brief that just read 24 headlines. */}
        <span className="dim">
          {failed && !items.length
            ? "(feed read failed, nothing to count)"
            : items.length
              // The count of feeds that answered is printed against the number that were tried, so a panel showing
              // fewer headlines than usual reads as a feed problem rather than a quiet news day.
              ? `(${clusters.length} stories from ${items.length} headlines${sources.length ? `, ${up.length} of ${sources.length} sources answering` : ""}${singleCount ? `, ${singleCount} with only one outlet` : ""})`
              : busy ? "(reading the feeds...)" : "(the feeds answered and carried no stories)"}
        </span>
        {diff.added.length > 0 && <button className="news-new" onClick={() => setNewOnly((v) => !v)} title="Headlines that were not in the feed at your last check. Click to show only those.">{diff.added.length} new</button>}
      </h3>
      <div className="news-market">
        {moves.length > 0 ? (
          <p className="small">
            <span className="dim">Market, 24h:</span>{" "}
            {moves.map((m, i) => (
              <span key={m.sym}>
                {i > 0 ? " · " : ""}
                <b>{m.sym}</b> {money(m.last)}{" "}
                <span className={m.changePct >= 0 ? "up" : "down"}>{m.changePct >= 0 ? "+" : ""}{m.changePct.toFixed(2)}%</span>
              </span>
            ))}
            {" "}
            <span className="dim">
              over 24 hours, separate from the stories below. Context only: nothing here ties a story to a move,
              and this does not say which caused which.
            </span>{" "}
            {missing.length > 0 && (
              <span className="warn">
                Binance did not answer for {missing.join(" and ")} this minute, so {missing.length > 1 ? "they are" : "it is"} left
                out rather than shown flat.
              </span>
            )}
          </p>
        ) : (
          <p className="small warn">
            Market line:{" "}
            {mktFail
              ? "could not read Binance 24h tickers, so there are no numbers to show."
              : mktAt
                ? "Binance answered but returned no usable quote for BTC or ETH, so there is nothing to show."
                : "reading Binance 24h tickers..."}
          </p>
        )}
        {mktAt && <Fresh at={mktAt} every="every minute" showAge failedAt={mktFail} />}
      </div>
      {/* A dead feed belongs next to the header, not under sixty stories: this is the line that turns "a quiet
          news day" into "two of the twelve feeds are down", so it is printed before the first headline rather than
          after the last one. Proportional tone: a couple of dead feeds is one quiet line, most of them down is the
          story itself. */}
      {down.length > 0 && failureTone(down.length, sources.length) === "loud" && (
        <p className="small warn">Not answering right now: {down.map((s) => `${s.name}${s.error ? ` (${s.error})` : ""}`).join(", ")}. {sources.length - down.length} of {sources.length} sources are still answering.</p>
      )}
      {down.length > 0 && failureTone(down.length, sources.length) === "quiet" && (
        <p className="small dim">{down.length} of {sources.length} sources unavailable ({down.map((s) => `${s.name}${s.error ? ` ${s.error}` : ""}`).join(", ")}). The stories below are everything the other {sources.length - down.length} carried.</p>
      )}
      <div className="toolbar">
        <button className={onlyCoin ? "active" : ""} onClick={() => setOnlyCoin((v) => !v)}>{baseOf(symbol)} only</button>
        <button className={newOnly ? "active" : ""} onClick={() => setNewOnly((v) => !v)} disabled={!diff.since}>new since last check</button>
        <button onClick={() => setBrief(true)} title="Ask Workers AI to analyse the current headlines">
          AI brief{briefBusy ? " ..." : prefetched ? " · ready" : ""}
        </button>
      </div>
      {chips.length > 0 && (
        <div className="toolbar news-chips">
          <span className="dim small">coins</span>
          {chips.map((a) => (
            <button key={a} className={"asset-chip" + (assets.includes(a) ? " active" : "")} onClick={() => toggleAsset(a)} title={`Show only stories that mention ${a}`}>{a}</button>
          ))}
          {assets.length > 0 && <button className="dim small" onClick={() => setAssets([])}>clear</button>}
        </div>
      )}
      {diff.since && (
        <p className="small dim news-changed">
          Since your last check ({sinceLabel}): <b>{diff.added.length}</b> new {diff.added.length === 1 ? "story" : "stories"}
          {diff.developing.length > 0 ? `, ${diff.developing.length} developing (picked up more coverage)` : ""}
          {diff.gone > 0 ? `, ${diff.gone} dropped out of the window` : ""}.{" "}
          <button className="news-new" onClick={markChecked}>mark checked</button>
        </p>
      )}
      {busy && items.length === 0 && <Reading what="headlines from the news desks" onRetry={() => setTick((t) => t + 1)} />}
      {!busy && items.length === 0 && !failed && <p className="small dim">No headlines came back from any source right now. That is an empty result, not a failure.</p>}
      {items.length > 0 && shown.length === 0 && <p className="small dim">Nothing matches that filter right now.</p>}
      {failed && !items.length && (
        <ReadFailed
          what="the news feed"
          why={err}
          onRetry={() => { setBusy(true); setTick((t) => t + 1); }}
          retry={feedRetry}
        />
      )}
      {!(failed && !items.length) && <ul className="news-list">
        {shown.slice(0, 12).map((c) => {
          const q = sourceQuality(c.lead.source);
          const others = c.items.slice(1, 3);
          const corr = corroboration(c);
          return (
            <li key={c.key}>
              <button className="news-row" onClick={() => setOpen(c)} title="Open the detail view for this story">
                <span className="news-meta">
                  <span className="dim">{ago(c.lead.published, now)}</span>
                  <span className="news-src">{c.lead.source}</span>
                  <span className="news-tier dim">{q.label}</span>
                  <span className={corr.single ? "news-corr single" : "news-corr"} title={corr.note}>{corr.label}</span>
                  {c.assets.slice(0, 3).map((a) => <span key={a} className="asset-chip">{a}</span>)}
                  <span className="impact" title={`Impact ${c.score} out of 100. Basis: ${c.basis.join(", ") || "no weighted factor"}`}>{c.score}</span>
                </span>
                <span className="news-head">{c.lead.title}</span>
                {c.lead.summary && <span className="news-sum dim">{c.lead.summary}</span>}
                {others.length > 0 && (
                  <span className="news-also dim small">
                    Also: {others.map((o) => `${o.source}: ${o.title}`).join(" · ")}
                  </span>
                )}
                <span className="news-basis dim small">impact {c.score} · {c.basis.length ? c.basis.join(", ") : "single outlet, no weighted factor"}</span>
              </button>
            </li>
          );
        })}
      </ul>}
      {when && <Fresh at={when} every="every minute" showAge failedAt={failAt} />}
      {when && (
        <p className="small dim">
          This is polling, not a live feed: a story
          shows up within its source's own feed delay plus up to a minute. Headlines are the sources' own words,
          unedited. The outlet count on each row is how many feeds carried that story, not how many confirmed it, and a
          story marked "1 outlet" has no second carrier in this feed at all. Stories are grouped by headline word overlap (two shared significant words and 60% containment
          inside 12 hours), the impact number is our weighting with its components printed on each row, and the source
          labels are our own editorial tiers, not a measurement. No sentiment score: a keyword score would pretend to
          know more than it does.
        </p>
      )}

      {brief && <NewsBrief onClose={() => setBrief(false)} initial={prefetched} />}

      {open && <StoryDetail cluster={open} onClose={() => setOpen(null)} />}
    </div>
  );
}


/** One story, in depth. The article text is fetched by the Worker; the model's reading is kept separate. */
function StoryDetail({ cluster, onClose }: { cluster: StoryCluster; onClose: () => void }) {
  const item = cluster.lead;
  const timeline = publicationOrder(cluster);
  const now = Date.now();
  const [data, setData] = useState<StoryPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ex, setEx] = useState<{ kind: "pdf" | "xlsx"; busy: boolean; name?: string; bytes?: number; err?: string } | null>(null);

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const p = await fetchStoryAnalysis(HISTORY_API, item);
      setData(p);
      if (!p.ok && p.error) setErr(p.error);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e).slice(0, 120));
    } finally {
      setBusy(false);
    }
  };

  const runExport = async (kind: "pdf" | "xlsx") => {
    if (!data) return;
    setEx({ kind, busy: true });
    try {
      const res = kind === "pdf" ? await downloadStoryPdf(data) : await downloadStoryXlsx(data);
      setEx({ kind, busy: false, name: res.name, bytes: res.bytes });
    } catch (e) {
      setEx({ kind, busy: false, err: String((e as Error)?.message ?? e).slice(0, 90) });
    }
  };

  const a = data?.analysis ?? null;

  return (
    <div className="news-overlay" role="dialog" aria-label="News detail" onClick={onClose}>
      <div className="news-detail" onClick={(e) => e.stopPropagation()}>
        <div className="news-detail-top">
          <span className="news-src">{item.source}</span>
          <span className="dim small">{fmtDateTime(item.published)} · {ago(item.published)}</span>
          <button className="news-close" onClick={onClose}>close</button>
        </div>
        <h4>{item.title}</h4>
        {item.author && <p className="small dim">By {item.author}</p>}
        <p className="small">{item.summary || "This feed did not send a summary for this item."}</p>
        <p className="small dim">
          Detected assets: {item.assets.length ? item.assets.join(", ") : "none in the headline or summary"}.
          Detected from the text, not a feed field, so it can miss a coin the article covers.
        </p>
        <a href={item.link} target="_blank" rel="noopener noreferrer">Read the full story at {item.source} ↗</a>

        {timeline.length > 1 && (
          <div className="news-timeline">
            <h5>Publication order <span className="dim">({timeline.length} outlets carried this)</span></h5>
            <p className="small dim">
              In the order the outlets published it. That is not the order the facts happened: a smaller desk can publish
              first, and a wire can sit on a fact for an hour. Nothing here says which outlet had it first.
            </p>
            <ol className="small">
              {timeline.map((e) => (
                <li key={`${e.source}-${e.published}-${e.title}`} className={e.lead ? "lead" : ""}>
                  <span className="dim">{ago(e.published, now)}</span>{" "}
                  <b>{e.source}</b>{" "}
                  <a href={e.link} target="_blank" rel="noopener noreferrer">{e.title}</a>
                  {e.lead && <span className="dim small"> · shown above</span>}
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="toolbar" style={{ marginTop: 10 }}>
          <button onClick={() => void run()} disabled={busy}>
            {busy ? "Reading the article..." : data ? "Read it again" : "Deep read this story"}
          </button>
          {data && (
            <>
              <button onClick={() => void runExport("pdf")} disabled={ex?.busy}>{ex?.busy && ex.kind === "pdf" ? "Building PDF..." : "Export PDF"}</button>
              <button onClick={() => void runExport("xlsx")} disabled={ex?.busy}>{ex?.busy && ex.kind === "xlsx" ? "Building XLSX..." : "Export XLSX"}</button>
            </>
          )}
        </div>
        {ex?.err && <p className="small warn">Export failed: {ex.err}</p>}
        {ex?.name && <p className="small dim">Saved {ex.name} ({ex.bytes?.toLocaleString()} bytes) to your downloads.</p>}
        {err && <p className="small warn">{err}</p>}

        {data && (
          <div className="story-read">
            <p className="small dim">
              {data.article.ok
                ? `Article read from ${data.article.site}: ${data.article.chars.toLocaleString()} characters of its own text.`
                : `Article body could not be read${data.article.status ? ` (http ${data.article.status})` : ""}: ${data.article.error ?? "unknown reason"}. Nothing was invented to fill the gap.`}
            </p>
            {a && (
              <>
                <h5>From the article</h5>
                {a.articleFacts.length ? (
                  <ul className="small">{a.articleFacts.map((f, i) => <li key={i}>{f}</li>)}</ul>
                ) : (
                  <p className="small dim">The model listed no concrete facts from the article text.</p>
                )}

                <h5>Model reading <span className="dim">(not stated by the article)</span></h5>
                <p className="small"><b>What happened.</b> {a.whatHappened}</p>
                <p className="small"><b>Why it matters.</b> {a.whyItMatters}</p>
                {a.assets.length > 0 && (
                  <p className="small"><b>Assets it names.</b>{" "}
                    {a.assets.map((x) => `${x.symbol} (${x.effect})`).join(", ")}
                  </p>
                )}
                {a.assets.length > 0 && (
                  <ul className="small">{a.assets.map((x, i) => <li key={i}><b>{x.symbol}</b> {x.effect}: {x.why}</li>)}</ul>
                )}
                {a.whatToWatch.length > 0 && (
                  <>
                    <h5>What to watch</h5>
                    <ul className="small">{a.whatToWatch.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </>
                )}
                <p className="small dim">
                  Confidence {a.confidence}. {a.limits}
                </p>
              </>
            )}
            {!a && data.raw && <pre className="small dim" style={{ whiteSpace: "pre-wrap" }}>{data.raw.slice(0, 1200)}</pre>}
            <p className="small dim">
              Written by {data.model ?? "the model"} from the article text, {data.generated ? new Date(data.generated).toLocaleTimeString() : "just now"}.
              The facts above are the article's; everything under "Model reading" is the model's interpretation of them. Not advice.
            </p>
          </div>
        )}

        <p className="small dim">The summary is the feed's own description, shown as sent and cut at 400 characters.</p>
      </div>
    </div>
  );
}
