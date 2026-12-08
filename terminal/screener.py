"""Screener and heatmap data over every OKX spot USDT pair (one public call, no keys).

Same rules as ui/src/screener.ts. Volume is 24h turnover in USDT.
Usage: python -m terminal.screener [gainers|losers|volume|nearHigh|nearLow|volatile] [MIN_VOLUME_USD]
"""
import math
import sys

import requests

TIMEOUT = 12
URL = "https://www.okx.com/api/v5/market/tickers?instType=SPOT"
STABLES = {"USDC", "USDG", "DAI", "TUSD", "FDUSD", "USDD", "PYUSD", "USDE", "EURT", "USDT"}
PRESETS = ("gainers", "losers", "volume", "nearHigh", "nearLow", "volatile")


def parse_okx_spot(payload) -> list[dict]:
    out = []
    for d in (payload or {}).get("data") or []:
        try:
            inst = str(d["instId"])
            if not inst.endswith("-USDT"):
                continue
            sym = inst[:-5]
            if sym in STABLES:
                continue
            last, op, hi, lo, vol = (float(d[k]) for k in ("last", "open24h", "high24h", "low24h", "volCcy24h"))
        except (KeyError, TypeError, ValueError):
            continue
        if not all(math.isfinite(x) for x in (last, op, hi, lo, vol)) or min(last, op, hi, lo) <= 0 or vol < 0:
            continue
        out.append({"symbol": sym, "last": last, "change_pct": (last / op - 1) * 100, "vol_usd": vol,
                    "range_pct": (hi / lo - 1) * 100,
                    "range_pos": min(1.0, max(0.0, (last - lo) / (hi - lo))) if hi > lo else 0.5})
    return out


def screen(rows: list[dict], preset: str, min_vol_usd: float, limit: int = 15) -> list[dict]:
    if preset not in PRESETS:
        raise ValueError(f"preset must be one of {', '.join(PRESETS)}")
    r = [x for x in rows if x["vol_usd"] >= min_vol_usd]
    keys = {
        "gainers": lambda x: -x["change_pct"],
        "losers": lambda x: x["change_pct"],
        "volume": lambda x: -x["vol_usd"],
        "nearHigh": lambda x: (-x["range_pos"], -x["vol_usd"]),
        "nearLow": lambda x: (x["range_pos"], -x["vol_usd"]),
        "volatile": lambda x: -x["range_pct"],
    }
    return sorted(r, key=keys[preset])[:limit]


def heatmap(rows: list[dict], n: int = 30) -> list[dict]:
    top = sorted(rows, key=lambda x: -x["vol_usd"])[:n]
    return [{**x, "weight": math.sqrt(x["vol_usd"])} for x in top]


def breadth(rows: list[dict]) -> dict:
    up = sum(1 for r in rows if r["change_pct"] > 0)
    down = sum(1 for r in rows if r["change_pct"] < 0)
    return {"up": up, "down": down, "pct_up": up / (up + down) * 100 if up + down else 0.0}


def main(argv):
    preset = argv[1] if len(argv) > 1 else "gainers"
    floor = float(argv[2]) if len(argv) > 2 else 1e6
    try:
        rows = parse_okx_spot(requests.get(URL, timeout=TIMEOUT).json())
        picked = screen(rows, preset, floor)
    except ValueError as e:
        print("Error:", e)
        return 1
    except Exception as e:
        print("Could not load OKX tickers:", e)
        return 1
    print(f"Screener: {preset}, min volume ${floor:,.0f} ({len(rows)} USDT pairs)\n")
    for r in picked:
        print(f"  {r['symbol']:<10}{r['last']:>14,.6g}  {r['change_pct']:+7.2f}%  vol ${r['vol_usd']:>14,.0f}  range {r['range_pos'] * 100:3.0f}%")
    b = breadth(heatmap([x for x in rows if x["vol_usd"] >= floor]))
    print(f"\nBreadth among the biggest coins: {b['up']} up, {b['down']} down ({b['pct_up']:.0f}% up)")
    print("Public data, research only. Small coins on thin volume swing a lot.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
