import numpy as np
import pandas as pd

from terminal import indicators as ind


def test_rsi_all_up_is_100():
    close = pd.Series(np.arange(1, 40, dtype=float))
    assert ind.rsi(close).iloc[-1] == 100


def test_rsi_all_down_is_0():
    close = pd.Series(np.arange(40, 1, -1, dtype=float))
    assert ind.rsi(close).iloc[-1] < 1


def test_rsi_in_range():
    close = pd.Series(np.random.default_rng(1).normal(100, 5, 200).cumsum())
    r = ind.rsi(close).dropna()
    assert ((r >= 0) & (r <= 100)).all()


def test_sma_known_value():
    assert ind.sma(pd.Series([1.0, 2, 3, 4, 5]), 3).iloc[-1] == 4


def test_bollinger_bands_order():
    close = pd.Series(np.random.default_rng(2).normal(100, 3, 100))
    b = ind.bollinger(close).dropna()
    assert (b.upper >= b.mid).all() and (b.mid >= b.lower).all()


def test_macd_hist_is_difference():
    close = pd.Series(np.random.default_rng(3).normal(100, 3, 100).cumsum())
    m = ind.macd(close)
    assert np.allclose(m["hist"], m["macd"] - m["signal"])
