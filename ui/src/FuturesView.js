import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// F9 Futures: funding, annualised funding, next settlement, open interest and basis across the majors,
// plus the measured liquidation ladder and the forced-liquidation cascade read. Research only, no orders.
import { useEffect, useMemo, useState } from "react";
import { annualise, basis, fetchFutures, untilFunding, ladder, FUT_MAJORS } from "./futures";
import { cascade, cascadeTone, fetchLiquidationsMany, formatUsd } from "./liquidations";
import { PerpChart } from "./PerpChart";
const REFRESH_MS = 60000;
const fmtOi = (v, unit) => {
    if (v === null || !Number.isFinite(v))
        return "-";
    if (unit === "USD")
        return formatUsd(v);
    if (v >= 1e6)
        return (v / 1e6).toFixed(2) + "M";
    if (v >= 1e3)
        return (v / 1e3).toFixed(1) + "K";
    return v.toFixed(2);
};
const pct = (v, digits = 3) => (v === null || !Number.isFinite(v) ? "-" : `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`);
export function FuturesView() {
    const [rows, setRows] = useState(null);
    const [liqs, setLiqs] = useState(null);
    const [liqErrors, setLiqErrors] = useState([]);
    const [err, setErr] = useState(null);
    const [coin, setCoin] = useState("BTC");
    const [seen, setSeen] = useState(0);
    const [proxied, setProxied] = useState(null);
    useEffect(() => {
        let dead = false;
        const load = () => {
            fetchFutures(FUT_MAJORS).then((r) => { if (!dead) {
                setRows(r.rows);
                setProxied(r.proxied);
                setSeen(Date.now());
                setErr(null);
            } }).catch((e) => { if (!dead)
                setErr(String(e.message ?? e)); });
            fetchLiquidationsMany(FUT_MAJORS.map((c) => c + "USDT")).then((r) => { if (!dead) {
                setLiqs(r.liqs);
                setLiqErrors(r.errors);
            } }).catch(() => { });
        };
        load();
        const t = setInterval(load, REFRESH_MS);
        return () => { dead = true; clearInterval(t); };
    }, []);
    const cas = useMemo(() => (liqs ? cascade(liqs, Date.now()) : null), [liqs]);
    const spotForCoin = rows?.find((r) => r.coin === coin)?.spot ?? null;
    const lad = useMemo(() => {
        if (!liqs)
            return [];
        const since = Date.now() - 6 * 3600000;
        return ladder(liqs.filter((l) => l.symbol === coin + "USDT" && l.time >= since), spotForCoin, 14, 6);
    }, [liqs, coin, spotForCoin]);
    const ladMax = Math.max(1, ...lad.map((b) => b.usd));
    return (_jsxs("div", { className: "panel", style: { display: "grid", gap: 10 }, children: [_jsxs("div", { children: [_jsx("b", { children: "F9 FUTURES" }), " ", _jsx("span", { className: "dim small", children: "perpetual funding, open interest and basis. Research only, no orders, no advice." })] }), cas && (_jsxs("div", { className: "small", children: [_jsx("b", { className: cas.verdict === "forced" ? "down" : undefined, children: "Cascade:" }), " ", _jsx("span", { className: cas.verdict === "forced" ? "down" : "dim", children: cascadeTone(cas) }), _jsxs("div", { className: "dim", children: ["Measured from ", liqs?.length ?? 0, " liquidation events across ", FUT_MAJORS.length, " pairs (OKX + Gate, polled once a minute).", cas.ratio === null ? "" : ` Trailing pace ${formatUsd(cas.baselinePerMin)}/min.`, liqErrors.length ? ` Unavailable: ${liqErrors.join(", ")}.` : ""] })] })), err && _jsxs("div", { className: "warn", children: ["Futures data failed: ", err] }), !rows && !err && _jsx("p", { className: "dim", children: "Loading funding and open interest from the venues..." }), rows && (_jsx("div", { style: { overflowX: "auto" }, children: _jsxs("table", { className: "small", style: { borderCollapse: "collapse", minWidth: 860 }, children: [_jsx("thead", { children: _jsxs("tr", { className: "dim", children: [_jsx("th", { style: { textAlign: "left", padding: "2px 8px" }, children: "Pair" }), _jsx("th", { style: { textAlign: "left", padding: "2px 8px" }, children: "Venue" }), _jsx("th", { style: { textAlign: "right", padding: "2px 8px" }, children: "Funding" }), _jsx("th", { style: { textAlign: "right", padding: "2px 8px" }, children: "Per year" }), _jsx("th", { style: { textAlign: "right", padding: "2px 8px" }, children: "Next settlement" }), _jsx("th", { style: { textAlign: "right", padding: "2px 8px" }, children: "Open interest" }), _jsx("th", { style: { textAlign: "right", padding: "2px 8px" }, children: "OI change" }), _jsx("th", { style: { textAlign: "right", padding: "2px 8px" }, children: "Long accounts" }), _jsx("th", { style: { textAlign: "right", padding: "2px 8px" }, children: "Basis vs spot" })] }) }), _jsx("tbody", { children: rows.map((r) => r.venues.map((v, i) => {
                                const a = annualise(v.funding, v.intervalHours);
                                const b = basis(v.mark, r.spot);
                                return (_jsxs("tr", { children: [_jsx("td", { style: { padding: "2px 8px" }, children: i === 0 ? r.coin : "" }), _jsx("td", { style: { padding: "2px 8px" }, children: v.venue }), _jsx("td", { style: { padding: "2px 8px", textAlign: "right" }, className: v.funding === null ? "dim" : v.funding >= 0 ? "up" : "down", children: v.error ? _jsx("span", { className: "dim", title: v.error, children: "unavailable" }) : pct(a.perIntervalPct) }), _jsx("td", { style: { padding: "2px 8px", textAlign: "right" }, className: "dim", children: pct(a.perYearPct, 1) }), _jsx("td", { style: { padding: "2px 8px", textAlign: "right" }, className: "dim", children: v.error ? "-" : untilFunding(v.nextFunding, seen || Date.now()) }), _jsx("td", { style: { padding: "2px 8px", textAlign: "right" }, children: fmtOi(v.oi, v.oiUnit) }), _jsx("td", { style: { padding: "2px 8px", textAlign: "right" }, className: v.oiShiftPct == null ? "dim" : v.oiShiftPct >= 0 ? "up" : "down", children: v.oiShiftPct == null ? _jsx("span", { className: "dim", children: "no free history" }) : `${v.oiShiftPct >= 0 ? "+" : ""}${v.oiShiftPct.toFixed(1)}% / ${(v.oiShiftHours || 0).toFixed(1)}h` }), _jsx("td", { style: { padding: "2px 8px", textAlign: "right" }, className: "dim", children: v.longShort == null ? "-" : `${(v.longShort * 100).toFixed(1)}%` }), _jsx("td", { style: { padding: "2px 8px", textAlign: "right" }, className: b === null ? "dim" : b >= 0 ? "up" : "down", children: pct(b, 3) })] }, r.coin + v.venue));
                            })) })] }) })), _jsxs("div", { className: "small dim", children: ["Funding is the rate per interval as the venue publishes it, annualised as rate x (24 / interval) x 365 so a 0.01% per 8h reads as 10.95% a year. Basis is the venue mark price against OKX spot. Open interest is shown in the unit the venue reports and is not converted. Binance futures and Bybit refuse this network (restricted location and a country block), so their rows say unavailable rather than showing a guess. Open-interest history and the long/short account split come from the venue statistics endpoints, which the browser is not allowed to call cross-origin;", proxied === false ? " the futures proxy route is not live yet, so those two columns say no free history. Everything else on this page is measured directly." : " they are fetched through the Krypto Shesha proxy."] }), _jsx(PerpChart, { coin: coin, onCoin: setCoin }), _jsxs("div", { children: [_jsxs("div", { className: "toolbar", children: [_jsx("b", { className: "small", children: "Liquidation ladder" }), FUT_MAJORS.map((c) => _jsx("button", { className: c === coin ? "active" : "", onClick: () => setCoin(c), children: c }, c))] }), _jsxs("div", { className: "small dim", children: ["Forced closes over the last 6 hours, bucketed by the price they happened at, within 6% of the current ", coin, " price. This is a price ladder, not a leverage map: venues do not publish the leverage behind a liquidation, so nothing here is guessed."] }), lad.length === 0 ? _jsxs("p", { className: "dim small", children: ["No liquidation events for ", coin, " in the last 6 hours, or no spot price to scale the ladder."] }) : (_jsxs("div", { style: { display: "grid", gap: 2, marginTop: 6 }, children: [lad.slice().reverse().map((b) => (_jsxs("div", { className: "small", style: { display: "grid", gridTemplateColumns: "90px 1fr 120px", alignItems: "center", gap: 8 }, children: [_jsx("span", { className: "dim", children: b.price.toLocaleString("en-US", { maximumFractionDigits: 2 }) }), _jsxs("span", { style: { display: "flex", height: 10, gap: 1 }, children: [_jsx("span", { className: "down", style: { width: `${(b.longUsd / ladMax) * 100}%`, background: "currentColor", opacity: 0.75 } }), _jsx("span", { className: "up", style: { width: `${(b.shortUsd / ladMax) * 100}%`, background: "currentColor", opacity: 0.75 } })] }), _jsx("span", { className: "dim", style: { textAlign: "right" }, children: b.count ? `${formatUsd(b.usd)} (${b.count})` : "-" })] }, b.price))), _jsx("div", { className: "small dim", children: "Red is liquidated longs, green is liquidated shorts, bar length is notional in that price bucket." })] }))] })] }));
}
