# Crypto Terminal

A Python research terminal for crypto markets. It reads public Binance market data without an API key, plots candles and indicators, and explains its simple rule-based signals.

> **Research use only.** This app does not trade. Its textbook signals have not been shown to be profitable and are not financial advice. Crypto is high risk.

## What it includes
- A live watchlist with price, daily change, high/low and volume
- Candles with EMA20, EMA50 and Bollinger Bands
- RSI, MACD and volume charts
- A readable signal breakdown for trend, RSI, MACD and Bollinger rules
- Illustrative stop and target levels using a 2:1 reward-to-risk example
- Binance symbols and candle intervals from 1 minute to 1 day

## Run on Linux

### 1. Install system packages

On Debian or Ubuntu, install Git, Python 3, pip and the virtual-environment support package:

```bash
sudo apt update
sudo apt install -y git python3 python3-pip python3-venv
```

### 2. Get the code and make a virtual environment

```bash
git clone https://github.com/dakshpanchal22/crypto-terminal.git
cd crypto-terminal
python3 -m venv .venv
source .venv/bin/activate
```

When the environment is active, install the Python packages and start the app:

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
streamlit run app.py
```

Open http://localhost:8501 in your browser. To run the tests, keep the virtual environment active and use:

```bash
pytest
```

### 3. Save and push your changes

After editing files, review the changes and then commit and push them:

```bash
git status
git add .
git commit -m "Describe your change"
git push
```

## Code map

```text
app.py                 Streamlit user interface
terminal/data.py       Binance public market data
terminal/indicators.py EMA, SMA, RSI, MACD and Bollinger calculations
terminal/signals.py    explainable rule-based signals
terminal/charts.py     Plotly charts
tests/                 automated pytest checks
docs/ROADMAP.md        planned project work
```

## Signal rules

Four rules each contribute +1, 0 or -1 to the score:

| Rule | Positive vote | Negative vote |
|---|---|---|
| Trend | EMA20 is above EMA50 | EMA20 is below EMA50 |
| RSI | RSI is under 30 | RSI is over 70 |
| MACD | MACD is above its signal line | MACD is below its signal line |
| Bollinger | Price is under the lower band | Price is above the upper band |

A total of +2 or higher displays LEAN LONG. A total of -2 or lower displays LEAN SHORT. Other totals show NO CLEAR SIGNAL.

## Limits to keep in mind
- Indicators use past prices and can lag.
- The current MVP does not model fees, slippage, news or order-book data.
- Signals are research ideas, not a promise or a substitute for testing.
- If Binance is unavailable from your network, the app tries alternate Binance hosts. If none work, see `docs/ROADMAP.md` for future data-source plans.

See `docs/ROADMAP.md` for the project's next steps.
