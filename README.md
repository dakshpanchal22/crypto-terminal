# Krypto Shesha

**Co-powered by Shesha Fintech and AI.**

Krypto Shesha is a crypto research terminal: live markets, derivatives, backtesting, alerts and paper trading in one screen. (The GitHub repo is still named `crypto-terminal`.)

A research terminal for crypto markets, with a Rust data engine and a React multi-panel screen (plus the original Python/Streamlit version). It reads public Binance market data without an API key, plots candles and indicators, and explains its simple rule-based signals.

> **Research use only.** This app does not trade. Its textbook signals have not been shown to be profitable and are not financial advice. Crypto is high risk.

## What it includes
- A live watchlist with price, daily change, high/low and volume
- Candles with EMA20, EMA50 and Bollinger Bands
- RSI, MACD and volume charts
- A readable signal breakdown for trend, RSI, MACD and Bollinger rules
- Illustrative stop and target levels using a 2:1 reward-to-risk example
- A backtester (browser panel + Python CLI) that replays the rules on history with fees, slippage and a walk-forward check
- A derivatives panel: funding rates and open interest across Binance, OKX, Bitget and Bybit (venues that block your region show "unavailable", the rest still work)
- Alerts: price, 24h move, funding and signal rules, checked locally and edge-triggered (fire once per crossing), with optional browser notifications
- Screener and heatmap: every OKX spot USDT pair, presets (gainers, losers, volume, near 24h high/low, volatile), a volume floor and a color heatmap of the 30 biggest coins
- News: seven news desks plus exchange and status feeds, grouped into stories with a carrier count on every row, filterable to the selected coin. Headlines only, no sentiment score
- Risk tools: position-size calculator (risk a fixed % of equity, fees included) and exposure of the paper account. Math only, not advice
- Spot comparison: the same coin on OKX, Gate, Bitget, Kraken and Coinbase, with best bid/ask and a plain-English read. Ignores fees and transfer time
- Liquidations: forced closes of leveraged longs and shorts on OKX and Gate (1h/4h/24h totals, plain-English read). Venues only return their latest events, so long windows can be partial
- Paper trading: fake-money portfolio (long/short, fees, slippage, PnL). Simulated only, never sends real orders
- Binance symbols and candle intervals from 1 minute to 1 day
- Options tab: Deribit option chain, IV term structure and smile, Black-Scholes Greeks computed from mark IV, futures basis, volatility index and funding history

## Tabs and where the data comes from

The hosted site (https://dakshpanchal22.github.io/crypto-terminal/) runs entirely in your browser on free public APIs. No keys, no accounts, no trading. The Coverage tab (F7) shows the same table with live provider health.

| Tab | What it shows | Source | Fresh |
|---|---|---|---|
| F1 Terminal | Chart (candles, line, area, Heikin Ashi, indicators, compare), watchlists, order book, trades, signal, derivatives, liquidations, screener, risk, alerts | Binance public data, plus OKX, Bitget, Gate, Coinbase for panels | live or polled |
| F2 Assets | Searchable asset registry and per-asset profile (market data, contracts, DEX pools, news, section status) | CoinGecko, CoinPaprika snapshot; GeckoTerminal; news RSS | snapshot + on demand |
| F3 Exchanges | One pair across OKX, Gate, Bitget, Kraken, Coinbase; exchange directory | Exchange public APIs, CoinGecko | polled |
| F4 DEX | Trending and new pools with rule-of-thumb flags | GeckoTerminal | polled |
| F5 DeFi | Top protocols, chains, stablecoins | DefiLlama, fetched at deploy | daily snapshot |
| F6 Options | Option chain, IV term structure, smile, Greeks, futures basis, DVOL, funding history | Deribit (BTC and ETH only) | polled |
| F7 Wallet | Latest Bitcoin and Ethereum blocks on load, then look up an Ethereum or Bitcoin address or transaction: balance, latest transactions, priced ERC-20 holdings | Blockscout (Ethereum mainnet), mempool.space (Bitcoin) | live per search, blocks every 60s |
| F8 Coverage | Registry counts, provider health, data sources by screen | this browser | on demand |
| F9 Futures | Perp funding, annualised rate, next settlement, open interest and its 3h change, long/short account split, basis against OKX spot; perp chart with footprint, cumulative delta and big prints; liquidation ladder and forced-liquidation cascade | OKX swap, Bitget mix, Gate liquidations, and the Krypto Shesha worker for open-interest history and the account split | polled 60s, chart live |
| F10 Order Flow | Footprint, cumulative delta and big prints built from the perp trade tape, with the measured window stated and the tape persisted in IndexedDB so it survives a reload | OKX public trades | live stream |
| F11 Spot Venues | One coin across OKX, Gate, Bitget, Kraken and Coinbase: bid, ask, last, spread, 24h volume, age, and the cross-venue gap before fees | Exchange public tickers, read by this browser | polled 15s |
| F12 Network | Bitcoin block height, mempool, fees and hashrate; Ethereum gas price and what a transfer or swap costs; DeFi TVL, spot DEX volume and USD stablecoin supply by chain | mempool.space, a public Ethereum JSON-RPC, DefiLlama (live, not a snapshot) | 30s on-chain, 10 min DeFi |

Rules this project follows: it never makes up data, a section with no data says so, it never claims to cover every asset or market, it never merges assets by ticker alone, and it never places real orders. Paper trading (fake money) is hidden by default and can be turned on from the panel menu.

Not built yet: other chains in wallet search, holder distribution, address labels, per-chain DEX volume, lending and yield rates, stored history, a Python quant lab, an AI assistant, per-user cloud workspaces. These need a backend or a paid feed.

Two numbers on the Network tab come from different places and do not agree: DefiLlama's all-chains TVL total and the sum of its per-chain figures. The tab prints both and says so rather than picking one. TVL also moves with price, so a rising total is not proof of new money.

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

### Live site (free hosting)

The UI is deployed on GitHub Pages from `.github/workflows/pages.yml` on every push to main, after tsc and the tests pass.
The hosted site has no local engine, so the browser reads Binance's public market data directly
(`data-api.binance.vision` and `data-stream.binance.vision`). Public data only, no keys, no orders.
Paper trading, alerts and portfolio data live in your own browser storage. Running locally with the Rust engine still works as below.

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

### Backtesting

The backtester replays the signal rules on past candles and counts the costs
real trading would charge: an exchange fee and slippage on every order. It also
splits history into sequential slices (walk-forward) so one lucky stretch
cannot hide a bad strategy.

In the browser: open the Backtest panel under the chart, set fee/slippage in
basis points (10 bps = 0.1%), pick the number of slices and press Run.

On the command line:

```bash
python -m terminal.backtester BTCUSDT --interval 1h --limit 1000 --fee-bps 10 --slippage-bps 5 --folds 4
```

It reports strategy return next to buy & hold, max drawdown, win rate, profit
factor, Sharpe ratio and trade count, then the same numbers per slice. Past
results do not promise future results.

### Derivatives (funding and open interest)

The Derivatives panel (right column) shows perpetual-futures funding rates and
open interest per venue. Positive funding means longs pay shorts (the crowd is
long); negative means shorts pay longs. Command line:

```bash
python -m terminal.derivatives BTCUSDT
```

### Alerts

The Alerts panel (left column) watches rules like "price above 50000" or
"signal becomes LEAN LONG" and fires once per crossing. Enable browser
notifications to get them even when the tab is in the background; alerts only
run while the tab is open. Command line (one-shot, cron-friendly):

```bash
python -m terminal.alerts BTCUSDT --price-above 50000 --funding-above 0.0001
```

### Paper trading

The Paper trading panel (left column) starts with 10,000 fake USDT. Buy or
sell/short at the live price with 10 bps fee and 5 bps slippage, no leverage.
It is stored in your browser only and cannot place real orders.
Python version: `terminal/paper.py`.

### Screener and heatmap

One public OKX call gives about 500 USDT pairs. The Screener panel ranks them with presets and a minimum-volume floor
(thin coins swing wildly, so the default floor is $1M). The Heatmap view shows the 30 biggest coins by volume as tiles:
size follows volume, color follows the 24h move. "Range" is where the price sits between the 24h low and high.
Command line: `python -m terminal.screener gainers 1000000`

### News, the AI brief, and the per-story deep read

The News panel lists recent headlines and can filter to the coin you are viewing. Browsers cannot read most
publishers directly (no CORS), so the Worker fetches every source server-side and the panel reads it from
`/api/news`. The command line reads RSS directly: `python -m terminal.news BTCUSDT` (or `ALL`).

Sources, all public and keyless:
- News desks over RSS: Cointelegraph, Decrypt, The Block, Bitcoin Magazine, News.Bitcoin.com, CryptoSlate, CoinDesk.
- Exchange announcements over public JSON: Binance, OKX, KuCoin.
- Status feeds over RSS: Coinbase Status, Kraken Status.

Every source is tried on its own and a source that does not answer is listed as down in the panel for that
refresh, never filled in. Each source is capped at 15 items so housekeeping notices cannot crowd out news, items
dated in the future are dropped (scheduled maintenance windows are not news), and duplicates are removed by link
and by normalised headline. The Worker caches the merged feed for 60 seconds and the panel polls every minute.

Honest limits, measured rather than assumed:
- This is polling, not a live feed. A story appears within its source's own RSS delay plus up to a minute. On the
  last measurement the newest item from each desk was 18 to 60 minutes old when fetched, which is the desk's own
  feed lag, not processing time.
- Fetching all sources and returning the merged list takes 2.3 to 3.5 seconds.
- Some sources do not answer from a Cloudflare Worker even though they answer from a home connection: CoinDesk
  rate-limits (HTTP 429), KuCoin announcements now return 403, The Block parses but sends no usable items,
  Binance's own RSS returns an empty 202, Bybit's announcement API blocks Cloudflare, the Coinbase blog sits
  behind a challenge, and Gate, MEXC, CryptoCompare and CoinCodex do not serve a usable feed at all. The panel
  shows whichever of these are down at the time.
- There is no sentiment score on purpose: a keyword score would pretend to know more than it does.

### How the News panel groups a story and labels it

Rows are stories, not headlines. Headlines are grouped when they share two significant words and 60% containment
inside twelve hours, and every row carries how many outlets carried that story. That number is carriers, not
confirmations: two desks can carry one wire. The panel says so on every row, and a story with a single carrier is
marked amber rather than left looking as strong as a corroborated one. The header prints how many of the current
stories have only one outlet, so the shape of the feed is visible without hunting for it.

Opening a story shows its publication order: the order the outlets published it, with each outlet's own time and
headline. That is not the order the facts happened - a smaller desk can publish first, and a wire can sit on a
fact for an hour - and the panel states that in the section rather than in a footnote.

The BTC/ETH line in the news header is context, not attribution. It is what the two reference coins did over 24
hours, read from Binance's public 24h tickers, kept separate from the story list, stamped with its own read time,
and it says in the panel that nothing there ties a story to a move or establishes which caused which. A coin
Binance does not answer for is named rather than dropped from the line, and a read that fails says it failed
instead of printing a zero: zero is a claim.

The AI brief (`/api/brief`) has Workers AI read the headlines the Worker just fetched and write an overview,
themes, per-story notes, a forward read and a limits line. Everything in it is model output and the panel says so
on every section, with the reasoning printed so a reader can disagree.

The per-story deep read (`/api/story/analysis`) fetches the article the feed linked to, keeps its own paragraphs,
and has the model analyse that one story. The panel splits the answer in two: the concrete facts the article
states, and the model's reading of them. If a publisher blocks the fetch, the panel says the body could not be
read and shows no analysis rather than guessing from the headline. Both views export to PDF and XLSX, with the
model label and the model's own limits line inside the file.

Cost control, because Workers AI's free plan allows 10,000 Neurons a day:
- One brief is reused for ten minutes whatever the story set does; if the headlines moved it comes back marked
  stale with its age. The panel also prefetches at most once per ten minutes.
- A single shared counter allows 120 model passes a day across briefs, story analyses and the assistant, on top
  of the per-visitor limits (4 briefs, 30 story analyses, 20 assistant questions each per day).
- Measured: 784.81 Neurons for roughly ten to twelve passes, so about 65 to 80 Neurons per pass, which puts the
  daily ceiling near 130 passes.

### Risk tools

The Risk panel answers "how much can I buy if I only want to lose 1% when my stop hits?".
Enter equity, risk %, entry (blank = live price) and stop. It gives size, leverage needed and a 2R target.
Below that it shows exposure of the fake-money paper account: gross, net and concentration warnings.
Command line: `python -m terminal.risk 10000 1 100 95`

### Spot comparison

The Spot panel shows bid, ask and last on five exchanges and how far each is from the median.
Coinbase quotes USD, the others USDT, so small gaps are normal. It is a research view, not an arbitrage tool.
Command line: `python -m terminal.spot BTCUSDT`

### Liquidations

The Liquidations panel (right column) sums forced closes on OKX and Gate.
Longs liquidated means a flush down, shorts liquidated means a squeeze up.
Binance and Bybit are not used because they block many regions.
Command line: `python -m terminal.liquidations BTCUSDT`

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

## How the pieces talk

```text
Binance public WebSocket --> Rust engine (8787) --> React UI (5173)
Exchange REST (funding, OI) ------------------------> React UI
Python modules (terminal/) -> same rules as the UI, for CLI use and tests
```

Everything is read-only public data. The only "trading" is the fake-money
paper portfolio, stored in your browser.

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
ui/src/backtest.ts     TypeScript: backtester (fees, slippage, walk-forward)
ui/src/BacktestPanel.tsx React: backtest panel under the chart
ui/src/derivatives.ts  TypeScript: funding + open interest per venue
ui/src/DerivativesPanel.tsx React: derivatives panel (right column)
ui/src/paper.ts        TypeScript: paper portfolio engine
ui/src/PaperPanel.tsx  React: paper trading panel
ui/src/screener.ts TypeScript: screener presets, heatmap math
ui/src/ScreenerPanel.tsx React: screener and heatmap panel
ui/src/news.ts TypeScript: RSS headlines, merge, coin filter
ui/src/NewsPanel.tsx React: news panel
ui/src/risk.ts TypeScript: position sizing and exposure
ui/src/RiskPanel.tsx React: risk panel
ui/src/spot.ts TypeScript: spot quotes and comparison
ui/src/SpotPanel.tsx React: spot comparison panel
ui/src/liquidations.ts TypeScript: liquidation parsing and summary
ui/src/LiquidationsPanel.tsx React: liquidations panel
ui/src/alerts.ts       TypeScript: edge-triggered alert engine
ui/src/AlertsPanel.tsx React: alerts panel (left column)
app.py                 Streamlit user interface
terminal/data.py       Binance public market data
terminal/indicators.py EMA, SMA, RSI, MACD and Bollinger calculations
terminal/signals.py    explainable rule-based signals
terminal/backtester.py Python backtester with a command-line report
terminal/derivatives.py Funding rates and open interest across venues
terminal/paper.py      Paper trading engine (fake money)
terminal/screener.py Screener and heatmap data (OKX)
terminal/news.py News headlines (RSS)
terminal/risk.py Position sizing and exposure
terminal/spot.py Spot comparison (5 venues)
terminal/liquidations.py Liquidations (OKX + Gate)
terminal/alerts.py     Alert rule engine with a one-shot CLI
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
- The news feed is polled, not streamed: a story can appear up to a minute after its source published it, on top
  of the source's own feed delay.
- The AI brief and the per-story deep read are model output, generated from headlines, summaries and (for a
  single story) the article text. They are labelled as such everywhere, they are not measurements, and they are
  not advice. A story whose article cannot be fetched gets no analysis.
- Terminal v2 and the MVP do not model fees or slippage, and the Python MVP does not read news or order books.
- Signals are research ideas, not a promise or a substitute for testing.
- If Binance is unavailable from your network, the app tries alternate Binance hosts. If none work, see `docs/ROADMAP.md` for future data-source plans.

See `docs/ROADMAP.md` for the project's next steps.

## Status and honesty notes
- Prices, candles, trades and order book come from Binance public data. If Binance is blocked on your network, the engine tries alternate hosts, then keeps retrying.
- The backtester measures the rules on past data, but a good backtest still does not promise future profit. Treat signals as ideas, not predictions.
- Research tool only. No trading, no API keys, no accounts.
