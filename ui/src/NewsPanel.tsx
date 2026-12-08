// News panel: latest crypto headlines, optionally only those that mention the selected coin.
import { useEffect, useState } from "react";
import { ago, baseOf, fetchNews, Headline, mentions } from "./news";

export function NewsPanel({ symbol }: { symbol: string }) {
  const [items, setItems] = useState<Headline[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [onlyCoin, setOnlyCoin] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchNews().then((r) => {
        if (cancelled) return;
        setItems(r.items);
        setErrors(r.errors);
      });
    load();
    const t = setInterval(load, 5 * 60000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const shown = (items ?? []).filter((h) => !onlyCoin || mentions(h.title, symbol)).slice(0, 12);
  return (
    <div className="panel news">
      <h3>News <span className="dim">(CoinDesk, Cointelegraph, Decrypt)</span></h3>
      <div className="toolbar">
        <button className={onlyCoin ? "active" : ""} onClick={() => setOnlyCoin(true)}>{baseOf(symbol)} only</button>
        <button className={!onlyCoin ? "active" : ""} onClick={() => setOnlyCoin(false)}>All</button>
      </div>
      {!items && <p className="dim">Loading...</p>}
      {items && shown.length === 0 && <p className="small dim">{onlyCoin ? `No recent headlines mention ${baseOf(symbol)}. Try All.` : "No headlines available."}</p>}
      <ul className="news-list">
        {shown.map((h) => (
          <li key={h.link} className="small">
            <a href={h.link} target="_blank" rel="noopener noreferrer">{h.title}</a>
            <span className="dim"> {h.source}, {ago(h.time)}</span>
          </li>
        ))}
      </ul>
      {errors.length > 0 && <p className="small dim">Unavailable: {errors.join(", ")}.</p>}
      <p className="small dim">Headlines come through the free rss2json.com converter (third party, rate limited). Not advice.</p>
    </div>
  );
}
