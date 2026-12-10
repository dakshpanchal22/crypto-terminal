import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { TABS } from "./tabs";
import { parseRoute, assetHref } from "./router";
import { ScreenContext } from "./polling";
import { loadRegistry, searchRegistry, networkLabel, kindLabel, type Registry } from "./registry";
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

export function useRegistry() {
  const [reg, setReg] = useState<Registry | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { loadRegistry().then(setReg).catch((e) => setErr(String(e.message ?? e))); }, []);
  return { reg, err };
}

function SearchBox({ reg, err }: { reg: Registry | null; err: string | null }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => (reg && q.trim().length > 0 ? searchRegistry(reg, q, 8) : []), [reg, q]);
  useEffect(() => {
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", f);
    return () => document.removeEventListener("mousedown", f);
  }, []);
  return (
    <div className="search" ref={ref}>
      <input aria-label="Search assets" placeholder={err ? "asset registry unavailable" : reg ? "Search name, ticker, contract address..." : "loading registry..."} value={q} disabled={!reg}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { window.location.hash = assetHref(hits[0].asset.id); setOpen(false); } if (e.key === "Escape") setOpen(false); }} />
      {open && q.trim() && (
        <div className="dropdown">
          {hits.length === 0 && <div className="dim row">No match in the registry snapshot.</div>}
          {hits.map((h) => (
            <a key={h.asset.id} className="row hit" href={assetHref(h.asset.id)} onClick={() => setOpen(false)}>
              <b>{h.asset.symbol.toUpperCase()}</b> {h.asset.name} <span className="dim">{kindLabel(h.asset)}{h.network ? ` on ${networkLabel(h.network)}` : ""}{h.asset.rank ? ` #${h.asset.rank}` : ""}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/** A table wider than its panel looks complete on a phone: the scrollbar is invisible until you touch it,
 *  so a reader never learns there are more columns. This marks every box that actually has more to the right
 *  and pins a badge inside it. It is display:none above phone width, so desktop is untouched, and the badge
 *  hides again once the reader reaches the end, so it never claims more than there is. */
function useOverflowCue() {
  useEffect(() => {
    const seen = new WeakSet<HTMLElement>();
    let queued: number | null = null;
    const mark = (el: HTMLElement) => {
      const more = el.scrollWidth - el.clientWidth > 4;
      el.classList.toggle("has-overflow-right", more);
      let cue = el.querySelector<HTMLElement>(":scope > .more-cue");
      if (more && !cue) {
        cue = document.createElement("div");
        cue.className = "more-cue";
        cue.textContent = "more to the right \u2192";
        el.appendChild(cue);
      }
      if (cue) cue.style.visibility = el.scrollWidth - el.clientWidth - el.scrollLeft > 4 ? "" : "hidden";
      if (!seen.has(el)) {
        seen.add(el);
        el.addEventListener("scroll", () => mark(el), { passive: true });
      }
    };
    const scan = () => {
      queued = null;
      document.querySelectorAll<HTMLElement>(".panel, .of-wrap").forEach(mark);
    };
    const queue = () => { if (queued === null) queued = window.setTimeout(scan, 150); };
    scan();
    const mo = new MutationObserver(queue);
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", queue);
    return () => { mo.disconnect(); window.removeEventListener("resize", queue); if (queued !== null) window.clearTimeout(queued); };
  }, []);
}

export function Shell({ children, status }: { children: ReactNode; status: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const route = useRoute();
  const { reg, err } = useRegistry();
  const theme = useTheme();
  useOverflowCue();
  const nav = (href: string, key: string, label: string, on: boolean) => (
    <a href={href} className={on ? "active" : ""}><span className="fk">{key}</span> {label}</a>
  );
  return (
    <div className="shell">
      <header>
        <a href="#/" className="logo-link"><Logo /></a>
        <span className="tagline">co-powered by Shesha Fintech and AI</span>
        <SearchBox reg={reg} err={err} />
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
