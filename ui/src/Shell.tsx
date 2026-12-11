import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { TABS } from "./tabs";
import { parseRoute, assetHref } from "./router";
import { ScreenContext } from "./polling";
import { loadRegistry, loadIndex, loadAddressManifest, loadAddressShard, searchIndex, searchAddressShard, addressShardKey, looksLikeAddress, shortAddressQuery, networkLabel, kindLabel, type Registry, type IndexAsset, type AddressHit } from "./registry";
import { AssetsView } from "./AssetsView";
import { AssetProfile } from "./AssetProfile";
import { useTheme, setTheme } from "./theme";
import { ExchangesView } from "./ExchangesView";
import { DexView } from "./DexView";
import { OptionsView } from "./OptionsView";
import { WalletView } from "./WalletView";
import { DefiView } from "./DefiView";
import { CoverageView } from "./CoverageView";
import { DashboardView } from "./DashboardView";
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

/** The contract-address lookup, and only when the query looks like an address: the shard list first, then the one
 *  shard that could hold it. A shard that fails to load is an error the box says out loud, never a "no match", and a
 *  character no address starts with is a real answer rather than a missing file. */
function useAddressLookup(query: string, wanted: boolean) {
  const [rows, setRows] = useState<AddressHit[] | null>(null);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) { setRows(null); setErr(null); setPending(false); return; }
    let dead = false;
    const key = addressShardKey(query);
    setPending(true); setErr(null);
    loadAddressManifest()
      .then((m) => (key in m.shards ? loadAddressShard(key) : null))
      .then((sh) => { if (dead) return; setRows(sh ? searchAddressShard(sh, query, 8) : []); setPending(false); })
      .catch((e) => { if (dead) return; setErr(String(e.message ?? e)); setRows(null); setPending(false); });
    return () => { dead = true; };
  }, [query, wanted]);
  return { rows, pending, err };
}

function SearchBox() {
  const { assets, err, start } = useSearchIndex();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isAddr = looksLikeAddress(q);
  const { rows: addrRows, pending: addrPending, err: addrErr } = useAddressLookup(q.trim(), isAddr);
  // A pasted address is looked up in its shard; its hits point at rows of the index, so the index is needed for the
  // label as well. Names and tickers never touch the address shards.
  // A name or ticker hit carries the asset's first chain; an address hit carries the chain the pasted address is on,
  // because that is the only chain the visitor asked about. Telling someone who pasted a Solana mint that USDC is
  // "on Ethereum" answers a question they did not ask with a fact that is not about their address.
  const hits = useMemo<IndexAsset[]>(() => {
    const query = q.trim();
    if (!query) return [];
    if (isAddr) return addrRows && assets ? addrRows.map((h) => {
      const a = assets[h.row];
      return a ? { ...a, network: h.network || a.network } : null;
    }).filter((a): a is IndexAsset => !!a) : [];
    return assets ? searchIndex(assets, query, 8) : [];
  }, [assets, addrRows, q, isAddr]);
  // Hex that is shorter than the address index will answer for. Saying "no match in the registry index" here would
  // report a search that never ran as one that found nothing.
  const tooShort = !isAddr && shortAddressQuery(q);
  useEffect(() => { if (isAddr) start(); }, [isAddr, start]);
  useEffect(() => {
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", f);
    return () => document.removeEventListener("mousedown", f);
  }, []);
  // What the dropdown says while it is still fetching. "No match" is only ever printed when the thing that answers
  // the question is actually here: an address still being looked up is not a miss.
  const pending = isAddr ? (addrPending ? "looking that address up in the contract map..." : !assets && !err ? "loading the asset index..." : null)
    : (!assets && !err ? "the asset index is still loading, results appear here when it lands" : null);
  const failed = isAddr ? addrErr : err;
  return (
    <div className="search" ref={ref}>
      <input aria-label="Search assets" placeholder={failed ? "asset search unavailable" : "Search name, ticker or contract address..."} value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => { setOpen(true); start(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { window.location.hash = assetHref(hits[0].id); setOpen(false); } if (e.key === "Escape") setOpen(false); }} />
      {open && q.trim() && (
        <div className="dropdown">
          {pending && <div className="dim row">{pending}</div>}
          {!pending && failed && <div className="dim row">{isAddr ? "the contract map did not load" : "the asset index did not load"}: {failed}</div>}
          {!pending && !failed && hits.length === 0 && <div className="dim row">{isAddr ? "No contract address in the snapshot starts with that." : tooShort ? "That is too short to look up as a contract address: the address index needs at least 8 characters, so nothing was looked up." : "No match in the registry index."}</div>}
          {hits.map((a) => (
            <a key={a.id} className="row hit" href={assetHref(a.id)} onClick={() => setOpen(false)}>
              <b>{a.symbol.toUpperCase()}</b> {a.name} <span className="dim">{kindLabel(a)}{a.network ? ` on ${networkLabel(a.network)}` : ""}</span>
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
        <button className="tourbtn nav-tour" onClick={() => { window.location.hash = "#/terminal"; window.dispatchEvent(new Event("ks:open-tour")); }}>Where to go</button>
        <button className="themebtn" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Toggle light or dark theme">{theme === "dark" ? "light theme" : "dark theme"}</button>
        <span className="navstatus">{status}</span>
      </nav>
      {/* The terminal stays mounted behind a section page so its state survives the trip back. That means its
          panels keep running while nobody is looking at them, so they are told they are off screen and stand down. */}
      <div style={{ display: route.view === "terminal" ? "block" : "none" }}>
        <ScreenContext.Provider value={route.view === "terminal"}>{children}</ScreenContext.Provider>
      </div>
      {route.view === "dashboard" && <DashboardView />}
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
