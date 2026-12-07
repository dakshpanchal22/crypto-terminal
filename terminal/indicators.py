"""Technical indicators, written with plain pandas so you can read every line.

Each function takes a pandas Series of prices and returns a Series (or several).
"""
import pandas as pd


def ema(close: pd.Series, span: int) -> pd.Series:
    """Exponential moving average: an average that weights recent prices more."""
    return close.ewm(span=span, adjust=False).mean()


def sma(close: pd.Series, window: int) -> pd.Series:
    """Simple moving average: the plain average of the last `window` prices."""
    return close.rolling(window).mean()


def rsi(close: pd.Series, period: int = 14) -> pd.Series:
    """Relative Strength Index, from 0 to 100.

    Above 70 is often called "overbought", below 30 "oversold".
    Uses Wilder's smoothing.
    """
    change = close.diff()
    gain = change.clip(lower=0)
    loss = -change.clip(upper=0)
    avg_gain = gain.ewm(alpha=1 / period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, adjust=False).mean()
    rs = avg_gain / avg_loss
    out = 100 - 100 / (1 + rs)
    # No losses at all means RSI is 100.
    return out.where(avg_loss != 0, 100.0)


def macd(close: pd.Series, fast: int = 12, slow: int = 26, signal: int = 9) -> pd.DataFrame:
    """MACD: fast EMA minus slow EMA, plus a smoothed 'signal' line.

    When the MACD line crosses above the signal line, momentum is turning up.
    """
    line = ema(close, fast) - ema(close, slow)
    sig = line.ewm(span=signal, adjust=False).mean()
    return pd.DataFrame({"macd": line, "signal": sig, "hist": line - sig})


def bollinger(close: pd.Series, window: int = 20, num_std: float = 2.0) -> pd.DataFrame:
    """Bollinger Bands: a moving average with bands 2 standard deviations away.

    Price near the lower band is 'cheap' relative to recent history,
    near the upper band is 'expensive'. It says nothing about the future.
    """
    mid = close.rolling(window).mean()
    std = close.rolling(window).std()
    return pd.DataFrame({"mid": mid, "upper": mid + num_std * std, "lower": mid - num_std * std})


def add_all(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of a candle DataFrame with every indicator added as columns."""
    out = df.copy()
    out["ema20"] = ema(out["close"], 20)
    out["ema50"] = ema(out["close"], 50)
    out["rsi"] = rsi(out["close"])
    m = macd(out["close"])
    out["macd"], out["macd_signal"], out["macd_hist"] = m["macd"], m["signal"], m["hist"]
    b = bollinger(out["close"])
    out["bb_mid"], out["bb_upper"], out["bb_lower"] = b["mid"], b["upper"], b["lower"]
    return out
