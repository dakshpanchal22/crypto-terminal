# Krypto Shesha backend (Cloudflare Worker + D1, free plan)

Stores a 5-minute price history and private workspaces. No API keys or secrets are in this repo or in the Worker.

- Routes: `GET /api/health`, `GET /api/history?symbol=BTC&hours=24`, `GET /api/deriv?coin=BTC&hours=24`, `GET|PUT /api/workspace/:code` (16-64 char code, 64 KB max).
- Derivatives collector: every cron run also stores one funding + open interest sample per coin per venue (BTC, ETH, SOL). Venues read directly: OKX, Bitget, Gate, KuCoin, Deribit (BTC and ETH only) and Hyperliquid, plus Binance and Bybit republished by CoinGecko. Each venue is tried on its own, retries back off on 429 and 5xx, and a 403 or 451 is abandoned at once. `/api/deriv` returns the samples and the 1h/4h/24h change in open interest and funding; `/api/health` lists the venues that answered and the errors from the ones that did not. Nothing is estimated: a venue that does not answer is skipped for that run and its gaps stay gaps.
- Source: Coinbase Exchange public 24h stats (USD pairs) for 20 coins. A coin that fails is left out of that sample and listed in `/api/health`, never faked.
- Sampling: a Cron Trigger every 5 minutes, plus a safety net. Opening `/api/health` or `/api/history` refreshes the data when it is older than 5 minutes. (Deploying from the dashboard editor drops the cron trigger, so re-add it under Settings, Trigger events.)
- History starts on the day the Worker went live (9 Dec 2026). There is no backfill. Rows older than 30 days are deleted.
- A workspace code is the only access control: anyone who has the code can read and write that workspace. Do not store anything private in it.

## Setup (all free)
1. Create a Cloudflare account (Free plan, no card).
2. Create a D1 database `krypto-shesha-db` and run:
   `CREATE TABLE snapshots(ts INTEGER, symbol TEXT, price REAL, vol24h REAL, change24h REAL, src TEXT, PRIMARY KEY(symbol, ts));`
   `CREATE TABLE workspaces(code TEXT PRIMARY KEY, data TEXT, updated INTEGER);`
   `CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);`
   `CREATE TABLE deriv(ts INTEGER, coin TEXT, venue TEXT, funding REAL, oi_ccy REAL, oi_usd REAL, mark REAL, src TEXT, PRIMARY KEY(coin, venue, ts));`
3. Create a Worker, paste `index.js`, bind the D1 database as `DB`, add a Cron Trigger "every 5 minutes", deploy.

Free limits used: about 6k D1 row writes a day of 100k, and a few Worker requests of 100k.
