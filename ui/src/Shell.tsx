import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { parseRoute, assetHref } from "./router";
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

export function Shell({ children, status }: { children: ReactNode; status: ReactNode }) {
  const route = useRoute();
  const { reg, err } = useRegistry();
  const theme = useTheme();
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
      <nav className="mainnav">
        {nav("#/", "F1", "Terminal", route.view === "terminal")}
        {nav("#/assets", "F2", "Assets", route.view === "assets" || route.view === "asset")}
        {nav("#/exchanges", "F3", "Exchanges", route.view === "exchanges")}
        {nav("#/dex", "F4", "DEX", route.view === "dex")}
        {nav("#/defi", "F5", "DeFi", route.view === "defi")}
        {nav("#/options", "F6", "Options", route.view === "options")}
        {nav("#/wallet", "F7", "Wallet", route.view === "wallet")}
        {nav("#/coverage", "F8", "Coverage", route.view === "coverage")}
        {nav("#/futures", "F9", "Futures", route.view === "futures")}
        {nav("#/orderflow", "F10", "Order Flow", route.view === "orderflow")}
        {nav("#/spot", "F11", "Spot venues", route.view === "spot")}
        {nav("#/network", "F12", "Network", route.view === "network")}
        <span className="dim small navnote">research only, no trading</span>
        <button className="themebtn" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Toggle light or dark theme">{theme === "dark" ? "light theme" : "dark theme"}</button>
        <span className="navstatus">{status}</span>
      </nav>
      <div style={{ display: route.view === "terminal" ? "block" : "none" }}>{children}</div>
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
      {route.view === "network" && <NetworkView />}
    </div>
  );
}
