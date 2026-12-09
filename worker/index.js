// Krypto Shesha backend: stored history (cron -> D1) and private workspaces.
// Free-plan Worker. No secrets in this file. Source: Coinbase Exchange public 24h stats (USD pairs).
const SYMBOLS = ['BTC','ETH','SOL','XRP','DOGE','ADA','AVAX','LINK','DOT','LTC','BCH','UNI','ATOM','NEAR','APT','ARB','OP','SUI','HBAR','AAVE'];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,PUT,OPTIONS', 'access-control-allow-headers': 'content-type' };
const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...CORS, ...extra } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function stat(sym) {
  const get = () => fetch('https://api.exchange.coinbase.com/products/' + sym + '-USD/stats', { headers: { 'user-agent': 'krypto-shesha/1.0', accept: 'application/json' } });
  let r = await get();
  if (r.status === 429) { await sleep(700); r = await get(); }
  if (!r.ok) throw new Error(sym + ' http ' + r.status);
  const j = await r.json();
  const last = parseFloat(j.last), open = parseFloat(j.open), vol = parseFloat(j.volume);
  if (!isFinite(last)) throw new Error(sym + ' bad price');
  return { sym, price: last, vol24h: isFinite(vol) ? vol * last : null, chg: isFinite(open) && open > 0 ? (last / open - 1) * 100 : null };
}

async function snapshot(env) {
  const ts = Math.floor(Date.now() / 300000) * 300; // 5-minute bucket, unix seconds
  const rows = [], errors = [];
  for (let i = 0; i < SYMBOLS.length; i += 2) {
    const res = await Promise.allSettled(SYMBOLS.slice(i, i + 2).map(stat));
    for (const x of res) x.status === 'fulfilled' ? rows.push(x.value) : errors.push(String(x.reason && x.reason.message || x.reason));
    await sleep(350);
  }
  const stmts = rows.map(t => env.DB.prepare('INSERT OR REPLACE INTO snapshots (ts,symbol,price,vol24h,change24h,src) VALUES (?,?,?,?,?,?)').bind(ts, t.sym, t.price, t.vol24h, t.chg, 'coinbase'));
  stmts.push(env.DB.prepare('INSERT OR REPLACE INTO meta (k,v) VALUES (?,?)').bind('last_run', JSON.stringify({ ts, ok: rows.length, failed: errors.length, errors: errors.slice(0, 5) })));
  stmts.push(env.DB.prepare('DELETE FROM snapshots WHERE ts < ?').bind(ts - 30 * 86400));
  await env.DB.batch(stmts);
  return { inserted: rows.length, errors };
}

async function handle(req, env) {
  const url = new URL(req.url);
  const p = url.pathname;
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (p === '/api/health') {
    const r = await env.DB.prepare('SELECT COUNT(*) n, MIN(ts) first, MAX(ts) last FROM snapshots').first();
    const m = await env.DB.prepare("SELECT v FROM meta WHERE k='last_run'").first();
    return json({ ok: true, snapshots: r.n, first: r.first, last: r.last, lastRun: m ? JSON.parse(m.v) : null, symbols: SYMBOLS, source: 'Coinbase Exchange 24h stats (USD pairs)' });
  }
  if (p === '/api/history') {
    const symbol = (url.searchParams.get('symbol') || 'BTC').toUpperCase();
    if (!SYMBOLS.includes(symbol)) return json({ error: 'symbol not tracked', tracked: SYMBOLS }, 400);
    const hours = Math.min(Math.max(parseInt(url.searchParams.get('hours') || '24', 10) || 24, 1), 720);
    const since = Math.floor(Date.now() / 1000) - hours * 3600;
    const rows = await env.DB.prepare('SELECT ts,price,vol24h,change24h FROM snapshots WHERE symbol=? AND ts>=? ORDER BY ts').bind(symbol, since).all();
    return json({ symbol, quote: 'USD', hours, source: 'Coinbase Exchange 24h stats, sampled every 5 minutes by Krypto Shesha', points: rows.results }, 200, { 'cache-control': 'public, max-age=60' });
  }
  const m = p.match(/^\/api\/workspace\/([A-Za-z0-9_-]{16,64})$/);
  if (m) {
    const code = m[1];
    if (req.method === 'GET') {
      const row = await env.DB.prepare('SELECT data, updated FROM workspaces WHERE code=?').bind(code).first();
      if (!row) return json({ error: 'not found' }, 404);
      return json({ data: JSON.parse(row.data), updated: row.updated }, 200, { 'cache-control': 'no-store' });
    }
    if (req.method === 'PUT') {
      const text = await req.text();
      if (text.length > 65536) return json({ error: 'too large (64 KB max)' }, 413);
      try { JSON.parse(text); } catch { return json({ error: 'invalid json' }, 400); }
      await env.DB.prepare('INSERT INTO workspaces (code,data,updated) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET data=excluded.data, updated=excluded.updated').bind(code, text, Math.floor(Date.now() / 1000)).run();
      return json({ ok: true });
    }
  }
  return json({ error: 'not found', routes: ['/api/health', '/api/history?symbol=BTC&hours=24', '/api/workspace/:code'] }, 404);
}

// Safety net: cron triggers can be dropped by a dashboard deploy, so a visit also refreshes the data when it is more than 5 minutes old.
async function maybeSnapshot(env) {
  try {
    const m = await env.DB.prepare("SELECT v FROM meta WHERE k='last_run'").first();
    const ts = m ? JSON.parse(m.v).ts : 0;
    if (Date.now() / 1000 - ts >= 300) await snapshot(env);
  } catch (e) { /* never break a request */ }
}

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(snapshot(env)); },
  async fetch(req, env, ctx) {
    try {
      const url = new URL(req.url);
      if (url.pathname === '/api/snapshot-now' && req.method === 'GET' && url.searchParams.get('run') === '1') {
        // bootstrap: only works while the table is empty, so it cannot be used to hammer the upstream
        const c = await env.DB.prepare('SELECT COUNT(*) n FROM snapshots').first();
        if (c.n > 0) return json({ error: 'already populated' }, 403);
        return json(await snapshot(env));
      }
      if (url.pathname === '/api/health' || url.pathname === '/api/history') ctx.waitUntil(maybeSnapshot(env));
      return await handle(req, env);
    } catch (e) { return json({ error: 'internal', detail: String(e && e.message || e) }, 500); }
  },
};
