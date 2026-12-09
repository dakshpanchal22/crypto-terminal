# Krypto Shesha backend (Cloudflare Worker + D1, free plan)

Stores a 5-minute price history and private workspaces. No API keys or secrets are in this repo or in the Worker.

- Routes: `GET /api/health`, `GET /api/history?symbol=BTC&hours=24`, `GET /api/deriv?coin=BTC&hours=24`, `GET /api/futures?coin=BTC`, `GET|PUT /api/workspace/:code` (16-64 char code, 64 KB max).
- Derivatives collector: every cron run also stores one funding + open interest sample per coin per venue (BTC, ETH, SOL). Venues read directly: OKX, Bitget, Gate, KuCoin, Deribit (BTC and ETH only) and Hyperliquid, plus Binance and Bybit republished by CoinGecko. Each venue is tried on its own, retries back off on 429 and 5xx, and a 403 or 451 is abandoned at once. `/api/deriv` returns the samples and the 1h/4h/24h change in open interest and funding; `/api/health` lists the venues that answered and the errors from the ones that did not. Nothing is estimated: a venue that does not answer is skipped for that run and its gaps stay gaps.
- Futures proxy: `/api/futures?coin=` returns funding, open interest, the 3h open-interest change, the long/short account split and basis for BTC, ETH, SOL, XRP, BNB and DOGE. The browser cannot reach Binance futures (451 restricted location), Bybit (403 country block) or OKX's statistics endpoints (origin not allowed), so the calls happen here, keyless and inside the free plan. All six pairs share one sweep: mark prices for every swap in one call, spot for all six from the USDT index tickers in one call, then funding, open-interest history and the long/short ratio coin by coin, one call at a time with a short gap. That is 20 upstream calls per sweep; six page requests used to fire 24 at once and OKX rate-limited them. Every call retries with backoff on 429, 5xx and network errors, with a shared budget of 8 retries per sweep so a bad minute stays inside the subrequest cap. A request that arrives during a sweep waits on that same sweep, and a stale sweep is served at once while a new one refreshes behind the response.
- Futures caching: the sweep is reused for 120 s when every coin has funding, open interest, the long/short split, a mark and a spot price, and for 20 s when a coin really came back empty, so a gap is refilled instead of sitting there. Each coin's response is cached at the edge for 180 s when it is complete and 20 s when it is not. A sweep older than ten minutes is never served. Each coin carries its own `ok` and `error`, so one coin failing never blanks the other five, and the response also carries a `sweep` block with `startedAt`, `done` and the first errors.
- Futures limits: only OKX answers from the Worker's network. Bitget, Binance and Bybit return 403 or 451 there (Bitget does answer the browser), so their rows say unavailable rather than showing a guess. OKX still returns 429 on this egress IP now and then and the retries absorb it. The first request after the isolate goes cold waits for the sweep, about 6 to 7 s; that wait is capped at 7 s so it stays inside the panel's 9 s fetch timeout.
- Source: Coinbase Exchange public 24h stats (USD pairs) for 20 coins. A coin that fails is left out of that sample and listed in `/api/health`, never faked.
- Sampling: a Cron Trigger every 5 minutes, plus a safety net. Opening `/api/health` or `/api/history` refreshes the data when it is older than 5 minutes.
- History starts on the day the Worker went live (9 Dec 2026). There is no backfill. Rows older than 30 days are deleted.
- A workspace code is the only access control: anyone who has the code can read and write that workspace. Do not store anything private in it.

## Deploying

`worker/index.js` in this folder is what runs; the repo is the source of truth. The dashboard's code editor is a full VS Code web instance that will not take a programmatic paste, so deploys go through the dashboard's own script upload instead:

1. Commit `worker/index.js` to `main`.
2. From the signed-in dashboard, send the same request the editor's Deploy button sends: `PUT https://dash.cloudflare.com/api/v4/accounts/<account id>/workers/scripts/krypto-shesha-api` with a multipart body holding `metadata` (`main_module: worker.js`, the existing bindings, `compatibility_date`, `observability`) and the `worker.js` part, plus the `x-cross-site-security: dash` header. No API token is created and no secret is stored.
3. Read the script back with `GET` on the same URL and compare its sha256 with the committed file before calling the deploy done.

That path keeps the D1 binding, the AI binding and the cron trigger, so nothing has to be re-added afterwards. Deploying from the dashboard editor itself has dropped the cron trigger before, so check Triggers after any deploy made that way.

## Setup (all free)
1. Create a Cloudflare account (Free plan, no card).
2. Create a D1 database `krypto-shesha-db` and run:
   `CREATE TABLE snapshots(ts INTEGER, symbol TEXT, price REAL, vol24h REAL, change24h REAL, src TEXT, PRIMARY KEY(symbol, ts));`
   `CREATE TABLE workspaces(code TEXT PRIMARY KEY, data TEXT, updated INTEGER);`
   `CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);`
   `CREATE TABLE deriv(ts INTEGER, coin TEXT, venue TEXT, funding REAL, oi_ccy REAL, oi_usd REAL, mark REAL, src TEXT, PRIMARY KEY(coin, venue, ts));`
3. Create a Worker, paste `index.js`, bind the D1 database as `DB`, add a Cron Trigger "every 5 minutes", deploy. After that first paste, deploy from the committed file as the Deploying section describes.

Free limits used: about 6k D1 row writes a day of 100k, and a few Worker requests of 100k.
