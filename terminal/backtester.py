"""Backtester: replay the signal rules on past candles, WITH costs.

A signal that looks smart on a chart can still lose money once you pay the
exchange fee and your order fills at a slightly worse price (slippage).
This module replays the exact rules from signals.py over history and reports
honest numbers: return after costs, drawdown, win rate, and a walk-forward
check that splits history into sequential slices so one lucky stretch cannot
hide a bad strategy.

Usage (from the repo root):
    python -m terminal.backtester BTCUSDT --interval 1h --limit 1000 --fee-bps 10 --slippage-bps 5 --folds 4

Research only. This never places orders and past results do not predict the future.
"""
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from terminal import data, indicators

WARMUP = 60  # candles needed before every indicator is valid


@dataclass
class Result:
    metrics: dict
    trades: pd.DataFrame
    equity: pd.Series  # equity after each candle, starts at 1.0


@dataclass
class WalkForward:
    folds: list[dict] = field(default_factory=list)


def _scores(df: pd.DataFrame) -> pd.Series:
    """Score every row with the same four rules as signals.py.

    Each rule votes +1, 0 or -1; the votes add up. Score >= +2 means the rules
    lean long, <= -2 means lean short, anything else means no clear signal.
    """
    trend = np.sign(df["ema20"] - df["ema50"])
    rsi_vote = np.where(df["rsi"] < 30, 1, np.where(df["rsi"] > 70, -1, 0))
    macd_vote = np.sign(df["macd"] - df["macd_signal"])
    bb_vote = np.where(df["close"] < df["bb_lower"], 1, np.where(df["close"] > df["bb_upper"], -1, 0))
    score = trend + rsi_vote + macd_vote + bb_vote
    # rows where any indicator is still NaN get score 0 (no trade)
    ready = df[["ema20", "ema50", "rsi", "macd", "macd_signal", "bb_lower", "bb_upper"]].notna().all(axis=1)
    return pd.Series(np.where(ready, score, 0), index=df.index)


def _metrics(equity: pd.Series, trades: pd.DataFrame, closes: pd.Series, seconds_per_candle: float) -> dict:
    total_return = (equity.iloc[-1] - 1) * 100
    buy_hold = (closes.iloc[-1] / closes.iloc[0] - 1) * 100
    drawdown = (equity.cummax() - equity) / equity.cummax()
    wins = trades[trades["return_%"] > 0]
    losses = trades[trades["return_%"] <= 0]
    gross_win = wins["return_%"].sum()
    gross_loss = -losses["return_%"].sum()
    rets = equity.pct_change().dropna()
    periods_per_year = (365.25 * 24 * 3600) / seconds_per_candle
    sharpe = float(rets.mean() / rets.std() * np.sqrt(periods_per_year)) if rets.std() > 0 else 0.0
    return {
        "total_return_%": round(float(total_return), 2),
        "buy_hold_%": round(float(buy_hold), 2),
        "max_drawdown_%": round(float(drawdown.max() * 100), 2),
        "win_rate_%": round(float(len(wins) / len(trades) * 100), 1) if len(trades) else 0.0,
        "profit_factor": round(float(gross_win / gross_loss), 2) if gross_loss > 0 else (float("inf") if gross_win > 0 else 0.0),
        "sharpe": round(sharpe, 2),
        "trades": int(len(trades)),
    }


def run(df: pd.DataFrame, fee_bps: float = 10, slippage_bps: float = 5, long_only: bool = False) -> Result:
    """Run the strategy once over a candle DataFrame (from indicators.add_all())."""
    df = df.reset_index(drop=True)
    scores = _scores(df)
    closes = df["close"]
    cost = (fee_bps + slippage_bps) / 1e4  # per execution, as a fraction

    equity = [1.0]
    trades: list[dict] = []
    position = 0  # 1 long, -1 short, 0 flat
    entry_price = 0.0
    entry_i = 0

    for i in range(1, len(df)):
        eq = equity[-1] * (1 + position * (closes.iloc[i] / closes.iloc[i - 1] - 1))
        if i >= WARMUP:
            score = scores.iloc[i]
            desired = 1 if score >= 2 else (-1 if score <= -2 else 0)
            if long_only and desired < 0:
                desired = 0
            if desired != position:
                if position != 0:
                    exit_price = closes.iloc[i] * (1 - position * slippage_bps * 1e-4)
                    ret = position * (exit_price / entry_price - 1) - 2 * fee_bps * 1e-4
                    trades.append({"side": "long" if position == 1 else "short", "entry_i": entry_i,
                                   "exit_i": i, "entry": entry_price, "exit": exit_price, "return_%": ret * 100})
                    eq *= 1 - cost
                if desired != 0:
                    entry_price = closes.iloc[i] * (1 + desired * slippage_bps * 1e-4)
                    entry_i = i
                    eq *= 1 - cost
                position = desired
        equity.append(eq)

    if position != 0:  # close the last open trade so every trade is counted
        exit_price = closes.iloc[-1] * (1 - position * slippage_bps * 1e-4)
        ret = position * (exit_price / entry_price - 1) - 2 * fee_bps * 1e-4
        trades.append({"side": "long" if position == 1 else "short", "entry_i": entry_i,
                       "exit_i": len(df) - 1, "entry": entry_price, "exit": exit_price, "return_%": ret * 100})

    eq = pd.Series(equity)
    tr = pd.DataFrame(trades, columns=["side", "entry_i", "exit_i", "entry", "exit", "return_%"])
    seconds = (df["time"].iloc[-1] - df["time"].iloc[0]).total_seconds() / (len(df) - 1) if "time" in df and len(df) > 1 else 300
    if "time" not in df and hasattr(df.index, "to_series"):
        seconds = 300
    return Result(_metrics(eq, tr, closes, seconds or 300), tr, eq)


def walk_forward(df: pd.DataFrame, folds: int = 4, **kwargs) -> WalkForward:
    """Split history into `folds` sequential slices and test each slice alone.

    This is the honesty check: a real edge works in most slices, a lucky fit
    only works in one. Indicators are re-computed inside each slice, so no
    future data leaks into the past.
    """
    out = WalkForward()
    size = len(df) // folds
    for f in range(folds):
        chunk = df.iloc[f * size:(f + 1) * size]
        if len(chunk) <= WARMUP:
            continue
        res = run(indicators.add_all(chunk) if "ema20" not in chunk else chunk, **kwargs)
        out.folds.append({"fold": f + 1, "from": str(chunk.index[0] if "time" not in chunk else chunk["time"].iloc[0]),
                          "to": str(chunk.index[-1] if "time" not in chunk else chunk["time"].iloc[-1]),
                          **res.metrics})
    return out


def main() -> None:
    import argparse

    p = argparse.ArgumentParser(description="Backtest the signal rules on Binance candles.")
    p.add_argument("symbol", nargs="?", default="BTCUSDT")
    p.add_argument("--interval", default="1h", choices=data.INTERVALS)
    p.add_argument("--limit", type=int, default=1000)
    p.add_argument("--fee-bps", type=float, default=10, help="exchange fee per side, basis points")
    p.add_argument("--slippage-bps", type=float, default=5, help="assumed fill slip per side, basis points")
    p.add_argument("--folds", type=int, default=4, help="walk-forward slices")
    p.add_argument("--long-only", action="store_true")
    args = p.parse_args()

    df = indicators.add_all(data.get_candles(args.symbol, args.interval, args.limit).reset_index())
    res = run(df, args.fee_bps, args.slippage_bps, args.long_only)
    print(f"\nBacktest: {args.symbol} {args.interval}, {len(df)} candles, fee {args.fee_bps} bps, slippage {args.slippage_bps} bps\n")
    for k, v in res.metrics.items():
        print(f"  {k.replace('_', ' '):<18} {v}")
    wf = walk_forward(df, args.folds, fee_bps=args.fee_bps, slippage_bps=args.slippage_bps, long_only=args.long_only)
    if wf.folds:
        print(f"\nWalk-forward ({len(wf.folds)} slices):")
        for f in wf.folds:
            print(f"  slice {f['fold']}: return {f['total_return_%']}%  max DD {f['max_drawdown_%']}%  trades {f['trades']}")
    print("\nResearch only. Past results do not promise future results.\n")


if __name__ == "__main__":
    main()
