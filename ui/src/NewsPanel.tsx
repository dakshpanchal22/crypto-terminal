// News panel: live crypto headlines read server-side by Krypto Shesha's Worker from public RSS feeds.
// Each row is the feed's own headline, time and summary with a link out; clicking a row opens the detail view.
// Nothing is scored or rewritten here, and a feed that is down is shown as down.

import { useEffect, useMemo, useState } from "react";
import { ago, baseOf, fetchNewsFeed, matchSymbol, type FeedSource, type NewsItem } from "./news";
import { HISTORY_API } from "./hosted";
import { NewsBrief } from "./NewsBrief";

export function NewsPanel({ symbol }: { symbol: string }) {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [sources, setSources] = useState<FeedSource[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [when, setWhen] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [onlyCoin, setOnlyCoin] = useState(false);
  const [open, setOpen] = useState<NewsItem | null>(null);
  const [brief, setBrief] = useState(false);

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
        })
        .catch((e) => {
          if (dead) return;
          setErr(String((e as Error)?.message ?? e).slice(0, 90));
          setBusy(false);
        });
    load();
    const t = setInterval(load, 120000);
    return () => { dead = true; clearInterval(t); };
  }, []);

  const shown = useMemo(() => (onlyCoin ? items.filter((i) => matchSymbol(i, symbol)) : items), [items, onlyCoin, symbol]);
  const up = sources.filter((s) => s.ok);
  const down = sources.filter((s) => !s.ok);

  return (
    <div className="panel news">
      <h3>
        News <span className="dim">({items.length} live{up.length ? `, ${up.length} sources` : ""})</span>
      </h3>
      <div className="toolbar">
        <button className={onlyCoin ? "active" : ""} onClick={() => setOnlyCoin(true)}>{baseOf(symbol)} only</button>
        <button className={!onlyCoin ? "active" : ""} onClick={() => setOnlyCoin(false)}>All assets</button>
        <button onClick={() => setBrief(true)} title="Ask Workers AI to analyse the current headlines">AI brief</button>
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
      {when && <p className="small dim">Read {new Date(when).toLocaleTimeString()}, refreshes every 2 minutes. Headlines are the feeds' own words, unedited. No sentiment score: a keyword score would pretend to know more than it does.</p>}

      {brief && <NewsBrief onClose={() => setBrief(false)} />}

      {open && (
        <div className="news-overlay" role="dialog" aria-label="News detail" onClick={() => setOpen(null)}>
          <div className="news-detail" onClick={(e) => e.stopPropagation()}>
            <div className="news-detail-top">
              <span className="news-src">{open.source}</span>
              <span className="dim small">{new Date(open.published).toLocaleString()} · {ago(open.published)}</span>
              <button className="news-close" onClick={() => setOpen(null)}>close</button>
            </div>
            <h4>{open.title}</h4>
            {open.author && <p className="small dim">By {open.author}</p>}
            <p className="small">{open.summary || "This feed did not send a summary for this item."}</p>
            <p className="small dim">
              Detected assets: {open.assets.length ? open.assets.join(", ") : "none in the headline or summary"}.
              Detected from the text, not a feed field, so it can miss a coin the article covers.
            </p>
            <a href={open.link} target="_blank" rel="noopener noreferrer">Read the full story at {open.source} ↗</a>
            <p className="small dim">The summary is the feed's own description, shown as sent and cut at 400 characters. Nothing on this screen is rewritten, ranked or scored.</p>
          </div>
        </div>
      )}
    </div>
  );
}
