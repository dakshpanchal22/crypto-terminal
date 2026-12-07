"""A transparent, rule-based signal engine.

Every rule is a simple if-statement that adds or subtracts points.
You can see exactly WHY the score is what it is. There is no black box.

IMPORTANT: these rules are textbook ideas, not a proven edge. A signal here is
a starting point for your own research, never advice to buy or sell.
"""
from dataclasses import dataclass

import pandas as pd


@dataclass
class Rule:
    name: str
    points: int  # positive = bullish, negative = bearish, 0 = neutral
    reason: str


@dataclass
class Signal:
    label: str  # "LEAN LONG", "LEAN SHORT" or "NO CLEAR SIGNAL"
    score: int
    rules: list[Rule]
    price: float
    stop: float | None  # example stop-loss level (1.5 x ATR-like range)
    target: float | None  # example target (2R)


def evaluate(df: pd.DataFrame) -> Signal:
    """Score the latest candle. `df` must come from indicators.add_all()."""
    last, prev = df.iloc[-1], df.iloc[-2]
    rules: list[Rule] = []

    # 1. Trend: is the fast EMA above the slow EMA?
    if last.ema20 > last.ema50:
        rules.append(Rule("Trend", 1, "EMA20 is above EMA50, so the short-term trend is up."))
    else:
        rules.append(Rule("Trend", -1, "EMA20 is below EMA50, so the short-term trend is down."))

    # 2. Momentum: RSI zones.
    if last.rsi < 30:
        rules.append(Rule("RSI", 1, f"RSI is {last.rsi:.0f} (below 30), oversold. A bounce is possible."))
    elif last.rsi > 70:
        rules.append(Rule("RSI", -1, f"RSI is {last.rsi:.0f} (above 70), overbought. A pullback is possible."))
    else:
        rules.append(Rule("RSI", 0, f"RSI is {last.rsi:.0f}, in the neutral zone (30 to 70)."))

    # 3. MACD crossover on the latest candle.
    crossed_up = prev.macd <= prev.macd_signal and last.macd > last.macd_signal
    crossed_down = prev.macd >= prev.macd_signal and last.macd < last.macd_signal
    if crossed_up:
        rules.append(Rule("MACD", 1, "MACD just crossed above its signal line (bullish crossover)."))
    elif crossed_down:
        rules.append(Rule("MACD", -1, "MACD just crossed below its signal line (bearish crossover)."))
    elif last.macd > last.macd_signal:
        rules.append(Rule("MACD", 1, "MACD is above its signal line (bullish momentum)."))
    else:
        rules.append(Rule("MACD", -1, "MACD is below its signal line (bearish momentum)."))

    # 4. Bollinger Bands: stretched price.
    if last.close < last.bb_lower:
        rules.append(Rule("Bollinger", 1, "Price closed below the lower band, stretched to the downside."))
    elif last.close > last.bb_upper:
        rules.append(Rule("Bollinger", -1, "Price closed above the upper band, stretched to the upside."))
    else:
        rules.append(Rule("Bollinger", 0, "Price is inside the bands, nothing stretched."))

    score = sum(r.points for r in rules)
    if score >= 2:
        label = "LEAN LONG"
    elif score <= -2:
        label = "LEAN SHORT"
    else:
        label = "NO CLEAR SIGNAL"

    # Example risk levels, based on the average candle range of the last 14 candles.
    rng = (df["high"] - df["low"]).tail(14).mean()
    price = float(last.close)
    stop = target = None
    if label == "LEAN LONG":
        stop, target = price - 1.5 * rng, price + 3.0 * rng
    elif label == "LEAN SHORT":
        stop, target = price + 1.5 * rng, price - 3.0 * rng

    return Signal(label, score, rules, price, stop, target)
