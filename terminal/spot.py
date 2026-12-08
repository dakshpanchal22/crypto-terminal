"""Spot price comparison across OKX, Gate, Bitget, Kraken (USDT) and Coinbase (USD).

Public data, no keys. A gap between venues is a hint, not a trade: fees,
transfer time, depth and the USD vs USDT quote are all ignored.
Usage: python -m terminal.spot BTCUSDT
"""
import statistics
import sys

import requests

TIMEOUT = 8


def _quote(venue, quote, bid, ask, last):
    try:
        bid, ask, last = float(bid), float(ask), float(last)
    except (TypeError, ValueError):
        return None
    if bid > 0 and ask > 0 and last > 0:
        return {"venue": venue, "quote": quote, "bid": bid, "ask": ask, "last": last}
    return None


def parse_okx(j):
    d = ((j or {}).get("data") or [None])[0]
    return d and _quote("OKX", "USDT", d.get("bidPx"), d.get("askPx"), d.get("last"))


def parse_gate(j):
    d = j[0] if isinstance(j, list) and j else None
    return d and _quote("Gate", "USDT", d.get("highest_bid"), d.get("lowest_ask"), d.get("last"))


def parse_bitget(j):
    d = ((j or {}).get("data") or [None])[0]
    return d and _quote("Bitget", "USDT", d.get("bidPr"), d.get("askPr"), d.get("lastPr"))


def parse_kraken(j):
    r = (j or {}).get("result") or {}
    d = next(iter(r.values()), None)
    return d and _quote("Kraken", "USDT", (d.get("b") or [None])[0], (d.get("a") or [None])[0], (d.get("c") or [None])[0])


def parse_coinbase(j):
    return j and _quote("Coinbase", "USD", j.get("bid"), j.get("ask"), j.get("price"))


def compare(quotes):
    if not quotes:
        return {"quotes": [], "median": 0, "best_bid": None, "best_ask": None, "spread_pct": 0, "cross_pct": 0}
    med = statistics.median(q["last"] for q in quotes)
    bb = max(quotes, key=lambda q: q["bid"])
    ba = min(quotes, key=lambda q: q["ask"])
    lasts = [q["last"] for q in quotes]
    return {"quotes": quotes, "median": med, "best_bid": bb, "best_ask": ba,
            "spread_pct": (max(lasts) - min(lasts)) / med * 100,
            "cross_pct": (bb["bid"] - ba["ask"]) / ba["ask"] * 100}


def verdict(c):
    if len(c["quotes"]) < 2:
        return "Need at least two venues to compare."
    if c["cross_pct"] > 0 and c["best_bid"]["venue"] != c["best_ask"]["venue"]:
        return (f"Books are crossed by {c['cross_pct']:.3f}% (bid on {c['best_bid']['venue']} above ask on "
                f"{c['best_ask']['venue']}). Fees and transfer time usually eat this.")
    if c["spread_pct"] < 0.05:
        return "Venues agree closely. No meaningful gap."
    return f"Last prices differ by {c['spread_pct']:.3f}% across venues. Check the USD vs USDT quote before reading it as a gap."


def fetch(symbol: str):
    b = symbol.upper().removesuffix("USDT").removesuffix("USD")
    kb = "XBT" if b == "BTC" else b
    jobs = [
        ("OKX", f"https://www.okx.com/api/v5/market/ticker?instId={b}-USDT", parse_okx),
        ("Gate", f"https://api.gateio.ws/api/v4/spot/tickers?currency_pair={b}_USDT", parse_gate),
        ("Bitget", f"https://api.bitget.com/api/v2/spot/market/tickers?symbol={b}USDT", parse_bitget),
        ("Kraken", f"https://api.kraken.com/0/public/Ticker?pair={kb}USDT", parse_kraken),
        ("Coinbase", f"https://api.exchange.coinbase.com/products/{b}-USD/ticker", parse_coinbase),
    ]
    quotes, errors = [], []
    for name, url, parse in jobs:
        try:
            q = parse(requests.get(url, timeout=TIMEOUT).json())
        except Exception:
            q = None
        (quotes if q else errors).append(q or name)
    return quotes, errors


def main(argv):
    symbol = argv[1] if len(argv) > 1 else "BTCUSDT"
    quotes, errors = fetch(symbol)
    c = compare(quotes)
    print(f"Spot comparison: {symbol}\n")
    for q in sorted(quotes, key=lambda q: q["last"]):
        dev = (q["last"] - c["median"]) / c["median"] * 100
        print(f"  {q['venue']:<9}{q['quote']:<5} bid {q['bid']:>12,.2f}  ask {q['ask']:>12,.2f}  last {q['last']:>12,.2f}  {dev:+.3f}%")
    print("\n" + verdict(c))
    if errors:
        print("Unavailable: " + ", ".join(errors))
    print("Public data, research only. Ignores fees, transfer time and depth.")


if __name__ == "__main__":
    main(sys.argv)
