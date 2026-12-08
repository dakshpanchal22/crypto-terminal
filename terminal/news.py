"""News feed: crypto headlines from CoinDesk, Cointelegraph and Decrypt (public RSS, read directly).

Headlines only, no sentiment score. Usage: python -m terminal.news BTCUSDT   (or ALL)
"""
import re
import sys
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

import requests

TIMEOUT = 10
FEEDS = [
    ("CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/"),
    ("Cointelegraph", "https://cointelegraph.com/rss"),
    ("Decrypt", "https://decrypt.co/feed"),
]
NAMES = {"BTC": ["bitcoin", "btc"], "ETH": ["ethereum", "ether", "eth"], "SOL": ["solana", "sol"],
         "BNB": ["bnb", "binance coin"], "XRP": ["xrp", "ripple"], "ADA": ["cardano", "ada"],
         "DOGE": ["dogecoin", "doge"]}


def parse_rss(source: str, xml_text: str) -> list[dict]:
    """Parse RSS 2.0. Drops items with no title, a non-http link or an unreadable date."""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    out = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        try:
            ts = parsedate_to_datetime(it.findtext("pubDate") or "").timestamp() * 1000
        except (TypeError, ValueError):
            continue
        if title and re.match(r"https?://", link, re.I):
            out.append({"source": source, "title": title, "link": link, "time": ts})
    return out


def base_of(symbol: str) -> str:
    s = symbol.upper()
    for q in ("USDT", "USD"):
        if s.endswith(q):
            return s[: -len(q)]
    return s


def mentions(title: str, symbol: str) -> bool:
    words = NAMES.get(base_of(symbol), [base_of(symbol).lower()])
    t = title.lower()
    return any(re.search(rf"(^|[^a-z0-9]){re.escape(w)}([^a-z0-9]|$)", t) for w in words)


def merge(lists: list[list[dict]]) -> list[dict]:
    seen, out = set(), []
    for h in sorted((x for l in lists for x in l), key=lambda x: -x["time"]):
        k1, k2 = h["link"], h["title"].lower()
        if k1 in seen or k2 in seen:
            continue
        seen.update((k1, k2))
        out.append(h)
    return out


def ago(time_ms: float, now_ms: float) -> str:
    m = max(0, int((now_ms - time_ms) // 60000))
    if m < 1:
        return "just now"
    if m < 60:
        return f"{m}m ago"
    h = m // 60
    return f"{h}h ago" if h < 48 else f"{h // 24}d ago"


def fetch() -> tuple[list[dict], list[str]]:
    lists, errors = [], []
    for name, url in FEEDS:
        try:
            items = parse_rss(name, requests.get(url, timeout=TIMEOUT, headers={"User-Agent": "krypto-shesha"}).text)
        except Exception:
            items = []
        (lists.append(items) if items else errors.append(name))
    return merge(lists), errors


def main(argv):
    import time
    want = argv[1] if len(argv) > 1 else "BTCUSDT"
    items, errors = fetch()
    if want.upper() != "ALL":
        items = [h for h in items if mentions(h["title"], want)]
    now = time.time() * 1000
    print(f"News: {want}\n")
    for h in items[:12]:
        print(f"  {h['title']}\n    {h['source']}, {ago(h['time'], now)}  {h['link']}")
    if not items:
        print("  No matching headlines right now.")
    if errors:
        print("\nUnavailable: " + ", ".join(errors))
    print("\nHeadlines only, research only.")


if __name__ == "__main__":
    main(sys.argv)
