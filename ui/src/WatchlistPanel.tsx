import { useEffect, useRef, useState } from "react";
import { Fresh } from "./Fresh";
import { cleanPair, isPair, parseTickers, type Quote } from "./chartTools";
import { loadLists, saveLists, type Watchlists } from "./workspace";
import { dirClass } from "./format";
import { useOnScreen } from "./polling";

const REST = "https://data-api.binance.vision";
const fmtPrice = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: n >= 100 ? 2 : n >= 1 ? 4 : 8 });

export function WatchlistPanel({ selected, onSelect }: { selected: string; onSelect: (s: string) => void }) {
  const [lists, setLists] = useState<Watchlists>(loadLists);
  const [active, setActive] = useState<string>(() => Object.keys(loadLists())[0]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [input, setInput] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  // A ref, not the state value: the poll closure is created once per effect run, so reading `at` here would compare
  // against whatever it was when the effect started. The ref always says whether any read has ever landed.
  const readLanded = useRef(false);
  const syms = lists[active] ?? [];
  const key = syms.join(",");
  const onScreen = useOnScreen();

  const update = (next: Watchlists) => { setLists(next); saveLists(next); };

  useEffect(() => {
    if (!syms.length) { setQuotes({}); return; }
    // A section page hides this panel, so there is no one to show these quotes to.
    if (!onScreen) return;
    let dead = false;
    const go = () => fetch(`${REST}/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
      .then((j) => {
        if (dead) return;
        const got = parseTickers(j);
        const n = Object.keys(got).length;
        // An answer with no usable pairs is not a healthy read and is not a zero: it says so, and the last good read
        // stays on screen labelled as the last good read.
        if (n === 0) {
          setMsg(readLanded.current
            ? "The price answer came back with no pair this panel could use, so the prices above are from the last read that landed."
            : "The price answer came back with no pair this panel could use. That is an empty answer, not a zero, and there is nothing here to show.");
          return;
        }
        setQuotes(got); setMsg(null); setAt(Date.now()); readLanded.current = true;
      })
      // No raw error text here: "Failed to fetch" is the browser's word, not a fact about the market. The panel says
      // what it can and cannot vouch for, and the retry below re-fetches rather than reloading the page.
      // Two different truths, so two different sentences: with an earlier read in hand the table is stale but real,
      // with none it is empty and must not be read as a market at zero.
      .catch(() => {
        if (dead) return;
        setMsg(readLanded.current
          ? "Prices did not come back. The prices above are from the last read that landed, and nothing on this screen is current."
          : "Prices did not come back, so there is nothing here to show. That is an unanswered request, not a zero.");
      });
    go();
    const t = setInterval(go, 15000);
    return () => { dead = true; clearInterval(t); };
  }, [key, onScreen, nonce]);

  async function add() {
    const s = cleanPair(input);
    if (!isPair(s)) { setMsg("Use a Binance spot pair such as BTCUSDT."); return; }
    if (syms.includes(s)) { setMsg(s + " is already in this list."); return; }
    try {
      const r = await fetch(`${REST}/api/v3/ticker/24hr?symbol=${s}`);
      if (!r.ok) { setMsg(s + " was not found on Binance spot."); return; }
    } catch { setMsg("Could not check the pair right now."); return; }
    update({ ...lists, [active]: [...syms, s].slice(0, 40) }); setInput(""); setMsg(null);
  }
  function newList() {
    const n = window.prompt("Name for the new watchlist?")?.trim().slice(0, 30);
    if (!n || lists[n]) return;
    update({ ...lists, [n]: [] }); setActive(n);
  }
  function delList() {
    if (Object.keys(lists).length < 2) return;
    const { [active]: _gone, ...rest } = lists;
    update(rest); setActive(Object.keys(rest)[0]);
  }

  return (
    <div className="panel">
      <h3>Watchlist <small>Binance spot, polled every 15s</small></h3>
      <div className="toolbar">
        <select aria-label="Watchlist" value={active} onChange={(e) => setActive(e.target.value)}>{Object.keys(lists).map((n) => <option key={n}>{n}</option>)}</select>
        <button onClick={newList} title="New list">+</button>
        <button onClick={delList} disabled={Object.keys(lists).length < 2} title="Delete this list">-</button>
      </div>
      <table><thead><tr><th>Pair</th><th className="r">Last</th><th className="r">24h</th><th /></tr></thead><tbody>
        {syms.map((s) => {
          const q = quotes[s];
          return (
            <tr key={s} className={s === selected ? "sel" : ""} onClick={() => onSelect(s)}>
              <td>{s.endsWith("USDT") ? s.slice(0, -4) : s}<span className="dim">{s.endsWith("USDT") ? "/USDT" : ""}</span></td>
              <td className="r">{q ? fmtPrice(q.last) : "..."}</td>
              {/* Before the first read there is no 24h figure yet, and "n/a" would say it does not apply. After a
                  read, a pair with no quote really is not available, and then "n/a" is the honest word. */}
              <td className={"r " + dirClass(q?.changePct)}>{q ? `${q.changePct >= 0 ? "+" : ""}${q.changePct.toFixed(2)}%` : at === null ? "..." : "n/a"}</td>
              <td className="r"><button className="x" aria-label={"Remove " + s} onClick={(e) => { e.stopPropagation(); update({ ...lists, [active]: syms.filter((x) => x !== s) }); }}>x</button></td>
            </tr>
          );
        })}
      </tbody></table>
      {syms.length === 0 && <p className="dim small">Empty list. Add a pair below.</p>}
      <div className="toolbar"><input aria-label="Add pair" placeholder="Add pair, e.g. LINKUSDT" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} style={{ width: 150 }} /><button onClick={() => void add()}>add</button></div>
      {msg && (
        <p className="small warn">
          {msg}{" "}
          <button className="news-new" onClick={() => setNonce((n) => n + 1)}>Try again</button>
        </p>
      )}
      {/* Fresh shows the age of the last good read, and only when a read has landed. With none, the line above is the
          one thing that says what is happening: the footer used to print a second "still waiting" under it. */}
      {at !== null && <Fresh at={at} every="15 s" onRetry={() => setNonce((n) => n + 1)} />}
            <p className="small dim">Saved in this browser only. Order book and trades stream for the six default pairs only.</p>
    </div>
  );
}
