# Roadmap

Each module goes in `terminal/` and gets its own tests in `tests/`.

1. **Backtester**: DONE (terminal/backtester.py, ui/src/backtest.ts + Backtest panel).
   Replays the rules on past data with fees, slippage and a walk-forward check.
2. **Multi-exchange data**: add Coinbase and Kraken, compare prices, spot arbitrage gaps. Spot comparison across 5 venues: DONE.
3. **Order book and trades**: depth chart, big-trade tape, buy/sell pressure.
4. **Derivatives data**: PARTIALLY DONE (terminal/derivatives.py, ui/src/derivatives.ts + panel).
   Funding rates and open interest across Binance, OKX, Bitget and Bybit. Liquidations: DONE (OKX + Gate).
5. **Alerts**: PARTIALLY DONE (terminal/alerts.py, ui/src/alerts.ts + panel).
   Price, 24h move, funding and signal rules, edge-triggered, browser notifications.
   External delivery (Telegram/email) still to do.
6. **Paper trading**: DONE (terminal/paper.py, ui/src/paper.ts + panel). Fake money only.
7. **News and on-chain**: news DONE (terminal/news.py, ui/src/news.ts + panel, headlines only). On-chain wallet flows still to do.
8. **Risk tools**: DONE (terminal/risk.py, ui/src/risk.ts + panel). Position-size calculator and paper-account exposure.
9. **Screener and heatmap**: DONE (terminal/screener.py, ui/src/screener.ts + panel). OKX spot USDT pairs, presets, volume floor, heatmap.

Live auto-trading with real money is intentionally NOT on the list.
