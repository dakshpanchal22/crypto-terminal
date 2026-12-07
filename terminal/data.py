"""Market data from Binance's public API. No API key needed.

We only READ data here. This project never places orders.
"""
import pandas as pd
import requests

# data-api.binance.vision is Binance's public market-data host. It works in
# places where api.binance.com is blocked. We try each host until one answers.
HOSTS = [
    "https://data-api.binance.vision",
    "https://api.binance.com",
    "https://api.binance.us",
]

INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"]
DEFAULT_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"]


def _get(path: str, params: dict | None = None):
    last_error = None
    for host in HOSTS:
        try:
            r = requests.get(host + path, params=params, timeout=10)
            r.raise_for_status()
            return r.json()
        except requests.RequestException as e:  # try the next host
            last_error = e
    raise RuntimeError(f"All data hosts failed: {last_error}")


def get_candles(symbol: str = "BTCUSDT", interval: str = "1h", limit: int = 300) -> pd.DataFrame:
    """Return OHLCV candles as a DataFrame indexed by time.

    Columns: open, high, low, close, volume.
    """
    raw = _get("/api/v3/klines", {"symbol": symbol, "interval": interval, "limit": limit})
    df = pd.DataFrame(
        raw,
        columns=[
            "open_time", "open", "high", "low", "close", "volume",
            "close_time", "quote_volume", "trades", "taker_base", "taker_quote", "ignore",
        ],
    )
    df["time"] = pd.to_datetime(df["open_time"], unit="ms")
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    return df.set_index("time")[["open", "high", "low", "close", "volume"]]


def get_ticker_24h(symbols: list[str]) -> pd.DataFrame:
    """Latest price and 24h change for several symbols (for the watchlist)."""
    rows = []
    for s in symbols:
        t = _get("/api/v3/ticker/24hr", {"symbol": s})
        rows.append(
            {
                "symbol": s,
                "price": float(t["lastPrice"]),
                "change_24h_%": float(t["priceChangePercent"]),
                "high_24h": float(t["highPrice"]),
                "low_24h": float(t["lowPrice"]),
                "volume_24h": float(t["volume"]),
            }
        )
    return pd.DataFrame(rows).set_index("symbol")
