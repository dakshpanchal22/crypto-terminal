# Crypto Terminal

A research terminal for crypto markets, with a Rust data engine and a React multi-panel screen (plus the original Python/Streamlit version). It reads public Binance market data without an API key, plots candles and indicators, and explains its simple rule-based signals.

> **Research use only.** This app does not trade. Its textbook signals have not been shown to be profitable and are not financial advice. Crypto is high risk.

## What it includes
- A live watchlist with price, daily change, high/low and volume
- Candles with EMA20, EMA50 and Bollinger Bands
- RSI, MACD and volume charts
- A readable signal breakdown for trend, RSI, MACD and Bollinger rules
- Illustrative stop and target levels using a 2:1 reward-to-risk example
- Binance symbols and candle intervals from 1 minute to 1 day

## Two ways to run it

| Version | Stack | Start here if... |
|---|---|---|
| **Terminal v2** (new) | Rust engine + React/TypeScript UI | you want the multi-panel, Bloomberg-style screen |
| **Python MVP** | Streamlit | you want the simplest possible setup |

### How v2 fits together

```text
Binance public servers (no API key)
        |  WebSocket: prices, trades, order book
        v
  engine/  (Rust)  ---- REST: /api/candles /api/tickers /api/depth /api/health
        |  local WebSocket: ws://127.0.0.1:8787/ws
        v
  ui/  (TypeScript + React)  ->  watchlist, candles, order book, trades, signals
```

The Rust engine is the "data pipe": it keeps one connection to Binance and shares it with the UI. The UI draws everything and runs the signal rules (a TypeScript copy of the Python rules). The engine only reads public data. It cannot place orders.

## Run terminal v2 on Linux

### 1. Install system packages (Debian/Ubuntu)

```bash
sudo apt update
sudo apt install -y git curl build-essential pkg-config
```

### 2. Install Rust and Node.js

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"

# Node.js 20 or newer (one option: nvm)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22
```

### 3. Get the code

```bash
git clone https://github.com/dakshpanchal22/crypto-terminal.git
cd crypto-terminal
```

### 4. Start the engine (terminal tab 1)

```bash
cd engine
cargo run --release
```

The first build downloads and compiles libraries and can take a few minutes. When you see `stream connected`, check it in another tab:

```bash
curl http://127.0.0.1:8787/api/health
```

### 5. Start the UI (terminal tab 2)

```bash
cd ui
npm install
npm run dev
```

Open http://localhost:5173. The top-right label says `engine connected` when everything works.

### Tests

```bash
cd engine && cargo test      # Rust tests
cd ui && npm test            # TypeScript tests
pytest                       # Python tests (see the Python section)
```

### Settings you may want to change

- Engine port: `PORT=9000 cargo run --release`. Then start the UI with `VITE_ENGINE_HTTP=http://127.0.0.1:9000 VITE_ENGINE_WS=ws://127.0.0.1:9000/ws npm run dev`.
- Pairs: edit the `SYMBOLS` list in `engine/src/binance.rs` and in `ui/src/App.tsx`.

## Run the Python MVP on Linux

```bash
sudo apt install -y git python3 python3-pip python3-venv
git clone https://github.com/dakshpanchal22/crypto-terminal.git   # skip if you already have it
cd crypto-terminal
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
streamlit run app.py
```

Open http://localhost:8501. Run the Python tests with `pytest`.

## Save and push your changes

```bash
git status
git add .
git commit -m "Describe your change"
git push
```

## Code map

```text
engine/src/main.rs     Rust: web server, WebSocket fan-out, REST endpoints
engine/src/binance.rs  Rust: Binance WebSocket + candle download
engine/src/state.rs    Rust: latest prices/order books kept in memory
ui/src/App.tsx         React: page layout and data loading
ui/src/Panels.tsx      React: watchlist, order book, trades, signal panel
ui/src/CandleChart.tsx React: candlestick chart (lightweight-charts)
ui/src/indicators.ts   TypeScript: EMA, RSI, MACD, Bollinger
ui/src/signals.ts      TypeScript: the four signal rules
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
- Terminal v2 and the MVP do not model fees, slippage, news or order-book data.
- Signals are research ideas, not a promise or a substitute for testing.
- If Binance is unavailable from your network, the app tries alternate Binance hosts. If none work, see `docs/ROADMAP.md` for future data-source plans.

See `docs/ROADMAP.md` for the project's next steps.

## Status and honesty notes
- Prices, candles, trades and order book come from Binance public data. If Binance is blocked on your network, the engine tries alternate hosts, then keeps retrying.
- There is no backtester yet. Until signals are tested on history, treat them as ideas, not predictions. A backtester is the next planned module.
- Research tool only. No trading, no API keys, no accounts.
