// The twelve screens, in one place. The nav, the hash router and the data-quality table all read from
// this list, so a new tab cannot appear in the nav while missing from the coverage table (or the reverse).
import type { Route } from "./router";

export type Tab = { key: string; label: string; href: string; views: Route["view"][] };

export const TABS: Tab[] = [
  { key: "F0", label: "Dashboard", href: "#/dashboard", views: ["dashboard"] },
  { key: "F1", label: "Terminal", href: "#/terminal", views: ["terminal"] },
  { key: "F2", label: "Assets", href: "#/assets", views: ["assets", "asset"] },
  { key: "F3", label: "Exchanges", href: "#/exchanges", views: ["exchanges"] },
  { key: "F4", label: "DEX", href: "#/dex", views: ["dex"] },
  { key: "F5", label: "DeFi", href: "#/defi", views: ["defi"] },
  { key: "F6", label: "Options", href: "#/options", views: ["options"] },
  { key: "F7", label: "Wallet", href: "#/wallet", views: ["wallet"] },
  { key: "F8", label: "Coverage", href: "#/coverage", views: ["coverage"] },
  { key: "F9", label: "Futures", href: "#/futures", views: ["futures"] },
  { key: "F10", label: "Order Flow", href: "#/orderflow", views: ["orderflow"] },
  { key: "F11", label: "Spot venues", href: "#/spot", views: ["spot"] },
  { key: "F12", label: "Network", href: "#/network", views: ["network"] },
  { key: "F13", label: "Basis", href: "#/basis", views: ["basis"] },
];
