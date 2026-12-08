"""Risk tools: position-size calculator and portfolio exposure. Pure math.

Same rules as ui/src/risk.ts. Research aid only, never places orders.
Usage: python -m terminal.risk EQUITY RISK_PCT ENTRY STOP   e.g. python -m terminal.risk 10000 1 100 95
"""
import sys


def position_size(equity: float, risk_pct: float, entry: float, stop: float,
                  fee_bps: float = 10, target_r: float = 2) -> dict:
    """Size so a stop-out loses risk_pct of equity INCLUDING round-trip fees. Raises ValueError on bad input."""
    for v in (equity, risk_pct, entry, stop):
        if not (v == v and v > 0 and v != float("inf")):
            raise ValueError("equity, risk %, entry and stop must be numbers above 0")
    if risk_pct > 100:
        raise ValueError("risk % cannot be above 100")
    if entry == stop:
        raise ValueError("stop must differ from entry")
    side = "long" if stop < entry else "short"
    dist = abs(entry - stop)
    risk_usd = equity * risk_pct / 100
    fee_per_unit = (entry + stop) * fee_bps / 1e4
    qty = risk_usd / (dist + fee_per_unit)
    target = entry + dist * target_r if side == "long" else entry - dist * target_r
    return {"side": side, "risk_usd": risk_usd, "qty": qty, "notional": qty * entry,
            "leverage_needed": qty * entry / equity, "stop_distance_pct": dist / entry * 100,
            "target": max(target, 0.0), "fees_round_trip": qty * fee_per_unit}


def exposure(positions: dict, prices: dict, equity: float) -> dict:
    """positions: symbol -> (qty, avg_price); qty < 0 is short."""
    rows, warnings = [], []
    for sym, (qty, avg) in positions.items():
        if not qty:
            continue
        px = prices.get(sym, 0)
        if not px > 0:
            warnings.append(f"No live price for {sym}; using entry price.")
            px = avg
        notional = abs(qty) * px
        rows.append({"symbol": sym, "side": "long" if qty > 0 else "short", "notional": notional,
                     "pct_of_equity": notional / equity * 100 if equity > 0 else 0, "pnl": qty * (px - avg)})
    rows.sort(key=lambda r: -r["notional"])
    long_usd = sum(r["notional"] for r in rows if r["side"] == "long")
    short_usd = sum(r["notional"] for r in rows if r["side"] == "short")
    gross = (long_usd + short_usd) / equity * 100 if equity > 0 else 0
    net = (long_usd - short_usd) / equity * 100 if equity > 0 else 0
    if gross > 100:
        warnings.append(f"Gross exposure is {gross:.0f}% of equity: you are using leverage.")
    if len(rows) > 1 and rows[0]["pct_of_equity"] > 50:
        warnings.append(f"{rows[0]['symbol']} is {rows[0]['pct_of_equity']:.0f}% of equity: concentrated.")
    return {"rows": rows, "long_usd": long_usd, "short_usd": short_usd, "gross_pct": gross, "net_pct": net, "warnings": warnings}


def main(argv):
    if len(argv) != 5:
        print(__doc__)
        return 1
    try:
        r = position_size(*(float(x) for x in argv[1:5]))
    except ValueError as e:
        print("Error:", e)
        return 1
    print(f"{r['side'].upper()} {r['qty']:.6f} (about ${r['notional']:,.2f}), leverage needed {r['leverage_needed']:.2f}x")
    print(f"Risk ${r['risk_usd']:,.2f}, stop {r['stop_distance_pct']:.2f}% away, fees ${r['fees_round_trip']:,.2f}, 2R target {r['target']:,.2f}")
    print("Research tool, not advice.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
