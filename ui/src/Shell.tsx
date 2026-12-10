import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { TABS } from "./tabs";
import { parseRoute, assetHref } from "./router";
import { ScreenContext } from "./polling";
import { loadRegistry, loadIndex, searchIndex, networkLabel, kindLabel, type Registry, type IndexAsset } from "./registry";
import { AssetsView } from "./AssetsView";
import { AssetProfile } from "./AssetProfile";
import { useTheme, setTheme } from "./theme";
import { ExchangesView } from "./ExchangesView";
import { DexView } from "./DexView";
import { OptionsView } from "./OptionsView";
import { WalletView } from "./WalletView";
import { DefiView } from "./DefiView";
import { CoverageView } from "./CoverageView";
import { FuturesView } from "./FuturesView";
import { OrderFlowView } from "./OrderFlowView";
import { SpotVenuesView } from "./SpotVenuesView";
import { BasisCarryView } from "./BasisCarryView";
import { NetworkView } from "./NetworkView";

function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const f = () => setHash(window.location.hash);
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return parseRoute(hash);
}

/** The full snapshot, loaded only by the pages that render a contract address. It is most of the site's bytes, and
 *  the header search does not need it: the box reads the small index instead. So a visitor who stays on the terminal
 *  never downloads it. */
export function useRegistry(enabled = true) {
  const [reg, setReg] = useState<Registry | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || reg || err) return;
    let dead = false;
    loadRegistry().then((r) => { if (!dead) setReg(r); }).catch((e) => { if (!dead) setErr(String(e.message ?? e)); });
    return () => { dead = true; };
  }, [enabled, reg, err]);
  return { reg, err };
}

/** The header search index: names, tickers and the primary network, not the addresses. The fetch starts on focus, so
 *  it is already in flight by the time anyone has typed three characters, and again on idle once the page has
 *  settled, so opening an asset page later is not the moment the visitor first pays for it. */
function useSearchIndex() {
  const [assets, setAssets] = useState<IndexAsset[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(false);
  const start = useCallback(() => {
    if (started.current) return;
    started.current = true;
    loadIndex().then(setAssets).catch((e) => { setErr(String(e.message ?? e)); started.current = false; });
  }, []);
  useEffect(() => {
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    if (w.requestIdleCallback) {
      const h = w.requestIdleCallback(() => start(), { timeout: 4000 });
      return () => w.cancelIdleCallback?.(h);
    }
    const h = window.setTimeout(start, 2500);
    return () => window.clearTimeout(h);
  }, [start]);
  return { assets, err, start };
}

function SearchBox() {
  const { assets, err, start } = useSearchIndex();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => (assets && q.trim().length > 0 ? searchIndex(assets, q, 8) : []), [assets, q]);
  useEffect(() => {
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", f);
    return () => document.removeEventListener("mousedown", f);
  }, []);
  return (
    <div className="search" ref={ref}>
      <input aria-label="Search assets" placeholder={err ? "asset index unavailable" : assets ? "Search name or ticker..." : "loading asset index..."} value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => { setOpen(true); start(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { window.location.hash = assetHref(hits[0].id); setOpen(false); } if (e.key === "Escape") setOpen(false); }} />
      {open && q.trim() && (
        <div className="dropdown">
          {/* A search that runs before the index has landed must never report "no match": nothing found while the
              data is still downloading is a false negative, and it is the same class of lie as a zero for a blank
              field. The loading state gets its own row until the index is actually here. */}
          {!assets && !err && <div className="dim row">the asset index is still loading, results appear here when it lands</div>}
          {!assets && err && <div className="dim row">the asset index did not load: {err}</div>}
          {assets && hits.length === 0 && <div className="dim row">No match in the registry index.</div>}
          {assets && hits.map((a) => (
            <a key={a.id} className="row hit" href={assetHref(a.id)} onClick={() => setOpen(false)}>
              <b>{a.symbol.toUpperCase()}</b> {a.name} <span className="dim">{kindLabel(a)}{a.network ? ` on ${networkLabel(a.network)}` : ""}{a.rank ? ` #${a.rank}` : ""}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function Shell({ children, status }: { children: ReactNode; status: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const route = useRoute();
  // Only the pages that render a contract address pull the full snapshot; the header box uses the index.
  const needsFullRegistry = route.view === "assets" || route.view === "asset" || route.view === "coverage";
  const { reg, err } = useRegistry(needsFullRegistry);
  const theme = useTheme();
  const nav = (href: string, key: string, label: string, on: boolean) => (
    <a href={href} className={on ? "active" : ""}><span className="fk">{key}</span> {label}</a>
  );
  return (
    <div className="shell">
      <header>
        <a href="#/" className="logo-link"><Logo /></a>
        <span className="tagline">co-powered by Shesha Fintech and AI</span>
        <SearchBox />
      </header>
      {/* On a phone the twelve tabs were four stacked rows above anything else, so the active one stays and the
          rest sit behind one control. On a wide screen the toggle is hidden and every tab shows as before. */}
      <nav className={"mainnav" + (navOpen ? " open" : "")}>
        <button className="navtoggle" aria-expanded={navOpen} onClick={() => setNavOpen((v) => !v)}>{navOpen ? "Hide sections" : "All sections"}</button>
        {TABS.map((t) => <Fragment key={t.key}>{nav(t.href, t.key, t.label, t.views.includes(route.view))}</Fragment>)}
        <span className="dim small navnote">research only, no trading</span>
        {/* The permanent way back to the tour, so a demo can open it on purpose after the strip is dismissed. */}
        <button className="tourbtn nav-tour" onClick={() => { window.location.hash = "#/"; window.dispatchEvent(new Event("ks:open-tour")); }}>Where to go</button>
        <button className="themebtn" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Toggle light or dark theme">{theme === "dark" ? "light theme" : "dark theme"}</button>
        <span className="navstatus">{status}</span>
      </nav>
      {/* The terminal stays mounted behind a section page so its state survives the trip back. That means its
          panels keep running while nobody is looking at them, so they are told they are off screen and stand down. */}
      <div style={{ display: route.view === "terminal" ? "block" : "none" }}>
        <ScreenContext.Provider value={route.view === "terminal"}>{children}</ScreenContext.Provider>
      </div>
      {route.view === "assets" && <AssetsView reg={reg} err={err} />}
      {route.view === "asset" && <AssetProfile key={route.id} id={route.id} reg={reg} />}
      {route.view === "exchanges" && <ExchangesView />}
      {route.view === "dex" && <DexView />}
      {route.view === "defi" && <DefiView />}
      {route.view === "options" && <OptionsView />}
      {route.view === "wallet" && <WalletView />}
      {route.view === "coverage" && <CoverageView reg={reg} err={err} />}
        {route.view === "futures" && <FuturesView />}
      {route.view === "orderflow" && <OrderFlowView />}
      {route.view === "spot" && <SpotVenuesView />}
      {route.view === "basis" && <BasisCarryView />}
      {route.view === "network" && <NetworkView />}
    </div>
  );
}
