# Roadmap

Each module goes in `terminal/` and gets its own tests in `tests/`.

1. **Backtester**: replay the signal rules on past data and report win rate, drawdown and return.
   (A starting point exists in the momentum-strategy-backtester repo.)
2. **Multi-exchange data**: add Coinbase and Kraken, compare prices, spot arbitrage gaps.
3. **Order book and trades**: depth chart, big-trade tape, buy/sell pressure.
4. **Derivatives data**: funding rates, open interest, liquidations.
5. **Alerts**: notify (Telegram or email) when a rule fires.
6. **Paper trading**: fake-money portfolio to test ideas live with no risk.
7. **News and on-chain**: headlines and wallet flows next to the chart.
8. **Risk tools**: position-size calculator, portfolio exposure.

Live auto-trading with real money is intentionally NOT on the list.
