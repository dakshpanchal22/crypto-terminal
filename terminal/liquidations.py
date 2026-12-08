"""Liquidations: forced closes of leveraged positions, from OKX and Gate.io.

When a long is liquidated the exchange sells it, so heavy long liquidations
mean a flush down; heavy short liquidations mean a squeeze up.
Public data, no keys. Usage: python -m terminal.liquidations BTCUSDT
"""
import time

import requests

TIMEOUT = 10


def parse_okx(payload: dict, ct_val: float) -> list[dict]:
    out = []
    for group in (payload or {}).get("data", []):
        for d in group.get("details", []):
            try:
                price, sz = float(d["bkPx"]), float(d["sz"])
            except (KeyError, ValueError):
                continue
            if price > 0 and sz > 0:
                out.append({"venue": "OKX", "time": int(d.get("ts", d.get("time"))), "price": price,
                            "usd": sz * ct_val * price, "side": "short" if d.get("posSide") == "short" else "long"})
    return out


def parse_gate(payload, multiplier: float) -> list[dict]:
    """Gate: size > 0 means a long position was liquidated, size < 0 a short."""
    out = []
    if not isinstance(payload, list):
        return out
    for d in payload:
        size, price = float(d.get("size", 0)), float(d.get("fill_price", 0))
        if size and price > 0:
            out.append({"venue": "Gate", "time": int(d["time"]) * 1000, "price": price,
                        "usd": abs(size) * multiplier * price, "side": "long" if size > 0 else "short"})
    return out


def summarize(liqs: list[dict], since_ms: float) -> dict:
    recent = [l for l in liqs if l["time"] >= since_ms]
    long_usd = sum(l["usd"] for l in recent if l["side"] == "long")
    short_usd = sum(l["usd"] for l in recent if l["side"] == "short")
    biggest = max(recent, key=lambda l: l["usd"], default=None)
    return {"long_usd": long_usd, "short_usd": short_usd, "count": len(recent), "biggest": biggest}


def tone(s: dict) -> str:
    if s["count"] == 0:
        return "No liquidations in this window."
    share = s["long_usd"] / (s["long_usd"] + s["short_usd"])
    if share > 0.65:
        return "Mostly longs were wiped out: a flush down."
    if share < 0.35:
        return "Mostly shorts were wiped out: a squeeze up."
    return "Longs and shorts were hit about equally."


def fetch(symbol: str = "BTCUSDT") -> list[dict]:
    base = symbol.replace("USDT", "")
    liqs = []
    try:
        liq = requests.get(f"https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly={base}-USDT&state=filled&limit=100", timeout=TIMEOUT).json()
        inst = requests.get(f"https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId={base}-USDT-SWAP", timeout=TIMEOUT).json()
        liqs += parse_okx(liq, float(inst["data"][0]["ctVal"]))
    except Exception as e:
        print(f"  OKX unavailable: {str(e)[:60]}")
    try:
        liq = requests.get(f"https://api.gateio.ws/api/v4/futures/usdt/liq_orders?contract={base}_USDT&limit=100", timeout=TIMEOUT).json()
        c = requests.get(f"https://api.gateio.ws/api/v4/futures/usdt/contracts/{base}_USDT", timeout=TIMEOUT).json()
        liqs += parse_gate(liq, float(c["quanto_multiplier"]))
    except Exception as e:
        print(f"  Gate unavailable: {str(e)[:60]}")
    return sorted(liqs, key=lambda l: -l["time"])


def main() -> None:
    import sys

    symbol = sys.argv[1] if len(sys.argv) > 1 else "BTCUSDT"
    liqs = fetch(symbol)
    print(f"\nLiquidations: {symbol} (OKX + Gate, latest events)\n")
    for label, hours in [("1h", 1), ("4h", 4), ("24h", 24)]:
        s = summarize(liqs, time.time() * 1000 - hours * 3600e3)
        print(f"  {label:>3}: longs ${s['long_usd']:,.0f}  shorts ${s['short_usd']:,.0f}  events {s['count']}  {tone(s)}")
    print("\nPublic data, research only.\n")


if __name__ == "__main__":
    main()
