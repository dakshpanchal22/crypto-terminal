// News panel: live crypto headlines read server-side by Krypto Shesha's Worker from public RSS feeds,
// exchange announcement feeds and status feeds. Each row is the source's own headline, time and summary with a
// link out; clicking a row opens the detail view, which can fetch the article itself and have the model read
// that one story. Nothing is scored or rewritten here, and a feed that is down is shown as down.

import { useEffect, useMemo, useRef, useState } from "react";
import { ago, baseOf, fetchBrief, fetchNewsFeed, fetchStoryAnalysis, matchSymbol, type BriefPayload, type FeedSource, type NewsItem, type StoryPayload } from "./news";
import { downloadStoryPdf, downloadStoryXlsx } from "./exporters";
import { HISTORY_API } from "./hosted";
import { NewsBrief } from "./NewsBrief";

const SEEN_KEY = "ks-news-seen-at";
const PREFETCH_KEY = "ks-brief-prefetch-at";
const PREFETCH_EVERY_MS = 10 * 60 * 1000;

export function NewsPanel({ symbol }: { symbol: string }) {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [sources, setSources] = useState<FeedSource[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [when, setWhen] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [onlyCoin, setOnlyCoin] = useState(false);
  const [open, setOpen] = useState<NewsItem | null>(null);
  const [brief, setBrief] = useState(false);
  const [seenAt, setSeenAt] = useState<number>(() => Number(localStorage.getItem(SEEN_KEY) || 0));
  const [prefetched, setPrefetched] = useState<BriefPayload | null>(null);
  const [briefBusy, setBriefBusy] = useState(false);
  const lastHash = useRef<string | null>(null);

  useEffect(() => {
    let dead = false;
    const load = () =>
      fetchNewsFeed(HISTORY_API)
        .then((p) => {
          if (dead) return;
          setItems(p.items);
          setSources(p.sources);
          setErr(p.error);
          setWhen(p.fetched ?? Date.now());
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
        });
    load();
    const t = setInterval(load, 60000);
    return () => { dead = true; clearInterval(t); };
  }, []);

  const shown = useMemo(() => (onlyCoin ? items.filter((i) => matchSymbol(i, symbol)) : items), [items, onlyCoin, symbol]);
  const up = sources.filter((s) => s.ok);
  const down = sources.filter((s) => !s.ok);
  const fresh = useMemo(() => (seenAt ? items.filter((i) => i.published > seenAt).length : 0), [items, seenAt]);
  const markSeen = () => { const t = Date.now(); localStorage.setItem(SEEN_KEY, String(t)); setSeenAt(t); };

  return (
    <div className="panel news">
      <h3>
        News <span className="dim">({items.length} live{up.length ? `, ${up.length} sources` : ""})</span>
        {fresh > 0 && <button className="news-new" onClick={markSeen} title="Stories newer than the last time you looked. Click to mark them seen.">{fresh} new</button>}
      </h3>
      <div className="toolbar">
        <button className={onlyCoin ? "active" : ""} onClick={() => setOnlyCoin(true)}>{baseOf(symbol)} only</button>
        <button className={!onlyCoin ? "active" : ""} onClick={() => setOnlyCoin(false)}>All assets</button>
        <button onClick={() => setBrief(true)} title="Ask Workers AI to analyse the current headlines">
          AI brief{briefBusy ? " ..." : prefetched ? " · ready" : ""}
        </button>
      </div>
      {busy && items.length === 0 && <p className="dim">Loading headlines...</p>}
      {!busy && items.length === 0 && <p className="small dim">{err ? `Feed error: ${err}` : "No headlines came back from any source right now."}</p>}
      {items.length > 0 && shown.length === 0 && <p className="small dim">No recent headline mentions {baseOf(symbol)}. Switch to All assets.</p>}
      <ul className="news-list">
        {shown.slice(0, 25).map((i) => (
          <li key={i.id}>
            <button className="news-row" onClick={() => setOpen(i)} title="Open the detail view">
              <span className="news-meta">
                <span className="dim">{ago(i.published)}</span>
                <span className="news-src">{i.source}</span>
                {i.assets.slice(0, 3).map((a) => <span key={a} className="asset-chip">{a}</span>)}
              </span>
              <span className="news-head">{i.title}</span>
              {i.summary && <span className="news-sum dim">{i.summary}</span>}
            </button>
          </li>
        ))}
      </ul>
      {down.length > 0 && <p className="small dim">Not answering right now: {down.map((s) => `${s.name}${s.error ? ` (${s.error})` : ""}`).join(", ")}.</p>}
      {when && (
        <p className="small dim">
          Read {new Date(when).toLocaleTimeString()}, refreshed every minute. This is polling, not a live feed: a story
          shows up within its source's own feed delay plus up to a minute, so the age next to each headline is the honest
          measure of how old it is. Headlines are the sources' own words, unedited. No sentiment score: a keyword score
          would pretend to know more than it does.
        </p>
      )}

      {brief && <NewsBrief onClose={() => setBrief(false)} initial={prefetched} />}

      {open && <StoryDetail item={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** One story, in depth. The article text is fetched by the Worker; the model's reading is kept separate. */
function StoryDetail({ item, onClose }: { item: NewsItem; onClose: () => void }) {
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
          <span className="dim small">{new Date(item.published).toLocaleString()} · {ago(item.published)}</span>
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
