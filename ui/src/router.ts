// Tiny hash router: #/ (the project dashboard), #/terminal (the chart), #/assets, #/asset/<id>, #/coverage.
export type Route = { view: "dashboard" } | { view: "terminal" } | { view: "assets" } | { view: "asset"; id: string } | { view: "coverage" } | { view: "exchanges" } | { view: "dex" } | { view: "defi" } | { view: "options" } | { view: "wallet" } | { view: "futures" } | { view: "orderflow" } | { view: "spot" } | { view: "network" } | { view: "basis" };

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  const [head, ...rest] = h.split("/");
  if (head === "dashboard") return { view: "dashboard" };
  if (head === "terminal") return { view: "terminal" };
  if (head === "assets") return { view: "assets" };
  if (head === "coverage") return { view: "coverage" };
  if (head === "exchanges") return { view: "exchanges" };
  if (head === "dex") return { view: "dex" };
  if (head === "defi") return { view: "defi" };
  if (head === "options") return { view: "options" };
  if (head === "wallet") return { view: "wallet" };
  if (head === "futures") return { view: "futures" };
  if (head === "orderflow") return { view: "orderflow" };
  if (head === "spot") return { view: "spot" };
  if (head === "network") return { view: "network" };
  if (head === "basis") return { view: "basis" };
  if (head === "asset" && rest.length > 0) {
    let id = rest.join("/");
    try { id = decodeURIComponent(id); } catch { /* keep raw */ }
    return id ? { view: "asset", id } : { view: "assets" };
  }
  // An unknown or empty hash lands on the project dashboard: it is the page that says what this is. The chart
  // terminal is one click from there (#/terminal) and does not mount until it is asked for.
  return { view: "dashboard" };
}
export const assetHref = (id: string) => `#/asset/${encodeURIComponent(id)}`;
