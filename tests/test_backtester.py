"""Tests for terminal/backtester.py using made-up candles with known answers."""
import math

import pandas as pd

from terminal import indicators
from terminal.backtester import WARMUP, run, walk_forward


def make_df(closes):
    df = pd.DataFrame({"open": closes, "high": closes, "low": closes, "close": closes, "volume": 1.0})
    df["time"] = pd.date_range("2024-01-01", periods=len(closes), freq="5min")
    return indicators.add_all(df)


def wave(n=500):
    return make_df([100 + 20 * math.sin(i / 15) + 5 * math.sin(i / 4) for i in range(n)])


def test_flat_market_never_trades():
    res = run(make_df([100.0] * 200))
    assert len(res.trades) == 0
    assert res.equity.iloc[-1] == 1.0
    assert res.metrics["total_return_%"] == 0.0


def test_fees_always_make_results_worse():
    data = wave(400)
    free = run(data, fee_bps=0, slippage_bps=0)
    costly = run(data, fee_bps=50, slippage_bps=25)
    assert len(costly.trades) == len(free.trades)
    assert costly.metrics["total_return_%"] < free.metrics["total_return_%"]


def test_buy_hold_is_plain_price_change():
    data = wave(400)
    res = run(data)
    closes = data["close"]
    expected = round((closes.iloc[-1] / closes.iloc[0] - 1) * 100, 2)
    assert res.metrics["buy_hold_%"] == expected


def test_trades_open_and_close_on_wavy_market():
    res = run(wave(500))
    assert len(res.trades) > 0
    assert (res.trades["exit_i"] > res.trades["entry_i"]).all()
    assert (res.trades["exit_i"] >= WARMUP).all()
    assert set(res.trades["side"]) <= {"long", "short"}


def test_equity_curve_shape_and_metric_ranges():
    data = wave(300)
    res = run(data)
    assert len(res.equity) == len(data)
    assert res.equity.iloc[0] == 1.0
    assert 0 <= res.metrics["max_drawdown_%"] <= 100
    assert 0 <= res.metrics["win_rate_%"] <= 100


def test_long_only_never_shorts():
    res = run(wave(500), long_only=True)
    assert (res.trades["side"] == "long").all()


def test_walk_forward_sequential_and_consistent():
    data = wave(600)
    wf = walk_forward(data, folds=4)
    assert len(wf.folds) == 4
    for a, b in zip(wf.folds, wf.folds[1:]):
        assert b["from"] > a["from"]
    for f in wf.folds:
        assert math.isfinite(f["total_return_%"])


def test_walk_forward_skips_tiny_folds():
    wf = walk_forward(wave(200), folds=10)
    assert wf.folds == []
