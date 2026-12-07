"""Derivatives data: funding rates and open interest from several exchanges.

Funding is the payment perpetual-futures traders exchange every few hours to
keep the futures price near spot. Positive funding means longs pay shorts
(the crowd is long); negative means shorts pay longs. Open interest is the
number of contracts currently open. Both show positioning that spot charts
cannot see.

We ask several venues because (a) the spread between them is information and
(b) some exchanges block some countries; a venue that does not answer simply
shows "unavailable". Public data only, no keys, no trading.

Usage:
    python -m terminal.derivatives BTCUSDT
"""
import requests

TIMEOUT = 10

# Every fetch_* returns a dict with the same keys:
# venue, funding_rate, interval_hours, next_funding_time (ms),
# open_interest_base (in the coin), open_interest_usd, mark_price, error


def _row(venue: str) -> dict:
    return {"venue": venue, "funding_rate": None, "interval_hours": 8, "next_funding_time": None,
            "open_interest_base": None, "open_interest_usd": None, "mark_price": None, "error": None}


def _get(url: str) -> dict:
    r = requests.get(url, timeout=TIMEOUT)
    r.raise_for_status()
    j = r.json()
    # Binance answers HTTP 200 with {"code":0,"msg":"restricted location"} when geo-blocked
    if isinstance(j, dict) and "msg" in j and "data" not in j and "code" in j:
        raise RuntimeError(str(j["msg"])[:60])
    return j


def parse_binance(premium: dict, oi: dict | None = None) -> dict:
    row = _row("Binance")
    if premium:
        row["funding_rate"] = float(premium["lastFundingRate"])
        row["mark_price"] = float(premium["markPrice"])
        row["next_funding_time"] = int(premium["nextFundingTime"])
    if oi:
        row["open_interest_base"] = float(oi["openInterest"])
    return row


def parse_okx(funding: dict, oi: dict | None = None) -> dict:
    row = _row("OKX")
    d = (funding or {}).get("data", [{}])[0]
    if d:
        row["funding_rate"] = float(d["fundingRate"])
        row["next_funding_time"] = int(d["fundingTime"])
    if oi:
        o = oi.get("data", [{}])[0]
        row["open_interest_base"] = float(o["oiCcy"])
        row["open_interest_usd"] = float(o["oiUsd"])
    return row


def parse_bitget(funding: dict, oi: dict | None = None) -> dict:
    row = _row("Bitget")
    d = (funding or {}).get("data", [{}])[0]
    if d:
        row["funding_rate"] = float(d["fundingRate"])
        row["interval_hours"] = int(d.get("fundingRateInterval", 8))
        row["next_funding_time"] = int(d["nextUpdate"])
    if oi:
        lst = oi.get("data", {}).get("openInterestList", [{}])
        row["open_interest_base"] = float(lst[0]["size"])
    return row


def parse_bybit(ticker: dict) -> dict:
    row = _row("Bybit")
    d = ticker.get("result", {}).get("list", [{}])[0]
    if d:
        row["funding_rate"] = float(d["fundingRate"])
        row["next_funding_time"] = int(d["nextFundingTime"])
        row["open_interest_base"] = float(d["openInterest"])
        row["mark_price"] = float(d["markPrice"])
    return row


def fetch_all(symbol: str = "BTCUSDT") -> list[dict]:
    """Ask every venue; a venue that fails returns its row with error set."""
    base = symbol.replace("USDT", "")
    rows = []
    try:
        rows.append(parse_binance(
            _get(f"https://fapi.binance.com/fapi/v1/premiumIndex?symbol={symbol}"),
            _get(f"https://fapi.binance.com/fapi/v1/openInterest?symbol={symbol}")))
    except Exception as e:
        r = _row("Binance"); r["error"] = str(e)[:60]; rows.append(r)
    try:
        inst = f"{base}-USDT-SWAP"
        rows.append(parse_okx(
            _get(f"https://www.okx.com/api/v5/public/funding-rate?instId={inst}"),
            _get(f"https://www.okx.com/api/v5/public/open-interest?instType=SWAP&uly={base}-USDT")))
    except Exception as e:
        r = _row("OKX"); r["error"] = str(e)[:60]; rows.append(r)
    try:
        rows.append(parse_bitget(
            _get(f"https://api.bitget.com/api/v2/mix/market/current-fund-rate?symbol={symbol}&productType=USDT-FUTURES"),
            _get(f"https://api.bitget.com/api/v2/mix/market/open-interest?symbol={symbol}&productType=USDT-FUTURES")))
    except Exception as e:
        r = _row("Bitget"); r["error"] = str(e)[:60]; rows.append(r)
    try:
        rows.append(parse_bybit(_get(f"https://api.bybit.com/v5/market/tickers?category=linear&symbol={symbol}")))
    except Exception as e:
        r = _row("Bybit"); r["error"] = str(e)[:60]; rows.append(r)
    return rows


def annualize(rate: float, interval_hours: int = 8) -> float:
    """Annualize a per-interval funding rate."""
    return rate * (24 / interval_hours) * 365


def funding_tone(rate: float) -> str:
    """Plain-English meaning of a funding rate."""
    if rate > 0.0005:
        return "strongly positive: the market is crowded long"
    if rate > 0.00005:
        return "positive: longs pay shorts"
    if rate < -0.0005:
        return "strongly negative: the market is crowded short"
    if rate < -0.00005:
        return "negative: shorts pay longs"
    return "near zero: longs and shorts are balanced"


def main() -> None:
    import sys

    symbol = sys.argv[1] if len(sys.argv) > 1 else "BTCUSDT"
    print(f"\nDerivatives: {symbol} perpetuals across venues\n")
    print(f"  {'venue':<9} {'funding':>10} {'annualized':>11} {'open interest':>16}  note")
    for r in fetch_all(symbol):
        if r["error"]:
            print(f"  {r['venue']:<9} {'-':>10} {'-':>11} {'-':>16}  {r['error']}")
        else:
            f = r["funding_rate"]
            oi = r["open_interest_base"]
            print(f"  {r['venue']:<9} {f*100:>9.4f}% {annualize(f, r['interval_hours'])*100:>10.1f}% "
                  f"{(f'{oi:,.0f}' if oi is not None else '-'):>16}  {funding_tone(f)}")
    print("\nPublic data, research only.\n")


if __name__ == "__main__":
    main()
