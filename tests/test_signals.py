import numpy as np
import pandas as pd

from terminal import indicators, signals


def make_df(prices):
    close = pd.Series(prices, dtype=float)
    df = pd.DataFrame({"open": close.shift(1).fillna(close), "high": close * 1.01,
                       "low": close * 0.99, "close": close, "volume": 1.0})
    return indicators.add_all(df)


def test_uptrend_leans_long_or_neutral():
    sig = signals.evaluate(make_df(np.linspace(100, 200, 200)))
    assert sig.score >= 0
    assert len(sig.rules) == 4


def test_downtrend_not_long():
    sig = signals.evaluate(make_df(np.linspace(200, 100, 200)))
    assert sig.label != "LEAN LONG"


def test_stop_below_price_for_long():
    sig = signals.evaluate(make_df(np.linspace(100, 200, 200)))
    if sig.label == "LEAN LONG":
        assert sig.stop < sig.price < sig.target
