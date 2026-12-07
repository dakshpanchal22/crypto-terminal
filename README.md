# Crypto Terminal

A Bloomberg-style research terminal for crypto, built in Python. It pulls live market data from Binance's public API (no API key), draws candlestick charts with indicators, and shows a rule-based signal panel that explains every point it gives.

> **Research tool only.** It does not place trades and nothing here is financial advice. The signals are textbook rules, not a proven edge. Crypto is high risk.

## Features (MVP)
- Live watchlist: price, 24h change, high/low, volume
- Candlestick chart with EMA20/EMA50 and Bollinger Bands
- RSI, MACD and volume panels
- Signal panel: Trend, RSI, MACD and Bollinger rules, each shown with its reason
- Example stop and target levels with a 2:1 reward-to-risk ratio
- Any Binance symbol, six candle sizes (1m to 1d)

## Run it
```bash
git clone https://github.com/dakshpanchal22/crypto-terminal.git
cd crypto-terminal
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
streamlit run app.py
```
Your browser opens at http://localhost:8501.

Run the tests: `pytest`

## Project layout
```
app.py                 the Streamlit screen
terminal/data.py       fetches prices (Binance public API)
terminal/indicators.py EMA, SMA, RSI, MACD, Bollinger
terminal/signals.py    the transparent rule-based signal
terminal/charts.py     Plotly charts
tests/                 pytest tests
docs/ROADMAP.md        what to build next
```

## How the signal works
Four rules vote, each worth +1, 0 or -1:

| Rule | Bullish (+1) | Bearish (-1) |
|---|---|---|
| Trend | EMA20 above EMA50 | EMA20 below EMA50 |
| RSI | below 30 (oversold) | above 70 (overbought) |
| MACD | above its signal line | below its signal line |
| Bollinger | close below lower band | close above upper band |

Score +2 or more = LEAN LONG, -2 or less = LEAN SHORT, otherwise NO CLEAR SIGNAL.

## Honest limits
- Indicators are built from past prices, so they lag.
- No fees, slippage, news or order-book data yet.
- A "signal" is an idea to research, not a promise. Backtest before trusting it.
- If Binance is blocked in your country, the app tries other Binance hosts automatically. Use a different data source (see roadmap) if all fail.

See `docs/ROADMAP.md` for the plan.
