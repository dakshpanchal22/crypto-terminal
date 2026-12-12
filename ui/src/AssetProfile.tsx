import { useEffect, useMemo, useState } from "react";
import { sameSymbol, networkLabel, kindLabel, type Registry } from "./registry";
import { fetchNewsFeed, ago, type NewsItem } from "./news";
import { HISTORY_API } from "./hosted";
import { assetHref } from "./router";
import {
  cachedJson, cgCoinUrl, cgHistoryUrl, cgTickersUrl, gtNetworksUrl, gtPoolsUrl, bsTokenUrl, bsHoldersUrl, llamaProtocolUrl, toProfileView, parseHistory, parsePools, parseTickers, parseProtocol, parseHolders, networkMap, profileSections,
  headlinesFor, type ProfileView, type PricePoint, type Pool,
  type Venue,
  type Protocol,
  type Holders,
} from "./profile";
import { dirClass, pct } from "./format";

const fmt = (n: number | null, d = 2) => (n === null ? "n/a" : n.toLocaleString(undefined, { maximumFractionDigits: d }));
const money = (n: number | null) => (n === null ? "n/a" : n >= 1 ? "$" + fmt(n, 2) : "$" + n.toPrecision(4));
const big = (n: number | null) => (n === null ? "n/a" : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : `$${fmt(n, 0)}`);

function Line({ pts }: { pts: PricePoint[] }) {
  if (pts.length < 2) return null;
  const W = 760, H = 180;
  const lo = Math.min(...pts.map((p) => p.value)), hi = Math.max(...pts.map((p) => p.value));
  const span = hi - lo || 1;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * W).toFixed(1)},${(H - ((p.value - lo) / span) * (H - 10) - 5).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" style={{ width: "100%", height: 180 }} role="img" aria-label="Daily price history">
      <path d={d} fill="none" stroke="var(--amber)" strokeWidth="1.5" />
      <text x="6" y="14" fill="var(--dim)" fontSize="10">{money(hi)}</text>
      <text x="6" y={H - 6} fill="var(--dim)" fontSize="10">{money(lo)}</text>
    </svg>
  );
}

export function AssetProfile({ id, reg }: { id: string; reg: Registry | null }) {
  const regAsset = useMemo(() => reg?.assets.find((a) => a.id === id) ?? null, [reg, id]);
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hist, setHist] = useState<PricePoint[]>([]);
  const [histErr, setHistErr] = useState<string | null>(null);
  const [pools, setPools] = useState<Pool[] | null>(null);
  const [poolsTried, setPoolsTried] = useState(false);
  const [loading, setLoading] = useState(true);
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [newsErr, setNewsErr] = useState<string | null>(null);
  const [venues, setVenues] = useState<Venue[] | null>(null);
  const [venuesTried, setVenuesTried] = useState(false);
  const [venuesErr, setVenuesErr] = useState(false);
  const [protocol, setProtocol] = useState<Protocol | null>(null);
  const [protocolTried, setProtocolTried] = useState(false);
  const [holders, setHolders] = useState<Holders | null>(null);
  const [holdersTried, setHoldersTried] = useState(false);
  // A profile that shows no headlines has to say whether the desks had nothing or the read failed. Those are
  // different facts, and only one of them is about the asset.
  useEffect(() => {
    let dead = false;
    setNewsErr(null);
    fetchNewsFeed(HISTORY_API)
      .then((p) => { if (!dead) { setNews(p.items.length ? p.items : null); setNewsErr(p.error ?? null); } })
      .catch(() => { if (!dead) { setNews(null); setNewsErr("the news desks did not answer"); } });
    return () => { dead = true; };
  }, [id]);

  useEffect(() => {
    let dead = false;
    setLoading(true);
    cachedJson<unknown>(cgCoinUrl(id))
      .then(({ data, fetchedAt }) => {
        if (dead) return;
        const v = toProfileView(data);
        if (!v) { setErr("CoinGecko returned data in an unexpected shape."); return; }
        setProfile(v); setFetchedAt(fetchedAt);
        // DeFiLlama is asked with the CoinGecko id as the slug, and only used when the protocol it returns is this asset.
        cachedJson<unknown>(llamaProtocolUrl(id), 30 * 60_000)
          .then(({ data }) => { if (!dead) { setProtocol(parseProtocol(data, v.symbol, v.name)); setProtocolTried(true); } })
          .catch(() => { if (!dead) setProtocolTried(true); });
        // Holder distribution comes from Blockscout's keyless Ethereum instance, and only for a token with an
        // Ethereum contract: another chain would get a wrong answer rather than no answer.
        const eth = v.platforms.find((x) => /^ethereum$/i.test(x.network));
        if (eth) {
          Promise.all([cachedJson<unknown>(bsTokenUrl(eth.address), 30 * 60_000), cachedJson<unknown>(bsHoldersUrl(eth.address), 30 * 60_000)])
            .then(([t, h]) => { if (!dead) { setHolders(parseHolders(t.data, h.data)); setHoldersTried(true); } })
            .catch(() => { if (!dead) setHoldersTried(true); });
        } else if (!dead) setHoldersTried(true);
        // DEX pools: first listed contract on a network GeckoTerminal covers.
        if (v.platforms.length) {
          cachedJson<unknown>(gtNetworksUrl, 3600_000).then(({ data: nets }) => {
            const map = networkMap(nets);
            const p = v.platforms.find((x) => map[x.network]);
            if (!p) { if (!dead) setPoolsTried(true); return; }
            return cachedJson<unknown>(gtPoolsUrl(map[p.network], p.address)).then(({ data }) => { if (!dead) { setPools(parsePools(data)); setPoolsTried(true); } });
          }).catch(() => { if (!dead) setPoolsTried(true); });
        }
      })
      .catch(() => { if (!dead) setErr("the CoinGecko read did not land"); })
      .finally(() => { if (!dead) setLoading(false); });
    cachedJson<unknown>(cgHistoryUrl(id)).then(({ data }) => { if (!dead) setHist(parseHistory(data)); }).catch(() => { if (!dead) setHistErr("the CoinGecko price history did not land"); });
    cachedJson<unknown>(cgTickersUrl(id)).then(({ data }) => { if (!dead) { setVenues(parseTickers(data)); setVenuesTried(true); } }).catch(() => { if (!dead) { setVenuesErr(true); setVenuesTried(true); } });
    return () => { dead = true; };
  }, [id]);

  const sections = profileSections({ profile, priceHistoryPoints: hist.length, poolCount: pools ? pools.length : null, poolsTried, newsCount: news && profile ? headlinesFor(news, profile.name, profile.symbol).length : null, venues, venuesTried, venuesErr, protocol, protocolTried, holders, holdersTried });
  const twins = reg && regAsset ? sameSymbol(reg, regAsset) : [];
  const name = profile?.name ?? regAsset?.name ?? id;

  return (
    <div className="page">
      <div className="panel">
        <h3>{name} <small>{(profile?.symbol ?? regAsset?.symbol ?? "").toUpperCase()} {regAsset ? "· " + kindLabel(regAsset) : ""}{profile?.rank ? ` · rank #${profile.rank}` : ""}</small></h3>
        {loading && <div className="dim">Loading profile from CoinGecko...</div>}
        {err && <div className="warn">Profile data unavailable: {err}. Registry identity below is still valid; sections that need live data are marked unavailable.</div>}
        {!regAsset && reg && <div className="warn">This id is not in the registry snapshot. Shown only if the provider recognises it.</div>}
        {profile && (
          <div className="kv">
            <div><span className="dim">Price</span><b>{money(profile.priceUsd)}</b></div>
            <div><span className="dim">24h</span><b className={dirClass(profile.change24hPct)}>{pct(profile.change24hPct)}</b></div>
            <div><span className="dim">Market cap</span><b>{big(profile.marketCapUsd)}</b></div>
            <div><span className="dim">FDV</span><b>{big(profile.fdvUsd)}</b></div>
            <div><span className="dim">24h volume</span><b>{big(profile.volume24hUsd)}</b></div>
            <div><span className="dim">ATH / ATL</span><b>{money(profile.athUsd)} / {money(profile.atlUsd)}</b></div>
          </div>
        )}
        {profile?.description && <p className="desc">{profile.description}{profile.description.length >= 1200 ? "..." : ""}</p>}
        {profile && (profile.homepage || profile.explorers.length > 0) && (
          <p className="small dim">
            {profile.homepage && <>Website: <a href={profile.homepage} target="_blank" rel="noreferrer noopener">{profile.homepage}</a> </>}
            {profile.explorers.slice(0, 3).map((u) => <span key={u}> · <a href={u} target="_blank" rel="noreferrer noopener">explorer</a></span>)}
          </p>
        )}
        {fetchedAt && <p className="small dim">Fetched {new Date(fetchedAt).toLocaleTimeString()} (cached up to 5 min). Provider-reported figures, not independently verified.</p>}
      </div>

      <div className="panel">
        <h3>Price history <small>daily, 365 days, CoinGecko</small></h3>
        {hist.length > 1 ? <Line pts={hist} /> : <div className="dim">{histErr ? `Unavailable: ${histErr}` : "reading price history from CoinGecko..."}</div>}
      </div>

      {profile && (
        <div className="panel">
          <h3>Supply and contracts</h3>
          <p>Circulating {fmt(profile.supply.circulating, 0)} · Total {fmt(profile.supply.total, 0)} · Max {fmt(profile.supply.max, 0)}</p>
          {profile.platforms.length === 0 ? <div className="dim">No contract address listed (native coin or none known).</div> : (
            <table><thead><tr><th>Network</th><th>Contract address</th></tr></thead><tbody>
              {profile.platforms.map((p) => <tr key={p.network}><td>{networkLabel(p.network)}</td><td className="mono">{p.address}</td></tr>)}
            </tbody></table>
          )}
          <p className="small dim">Address list only. Contract permissions, proxy, mint and ownership checks are not built.</p>
        </div>
      )}

      {pools && pools.length > 0 && (
        <div className="panel">
          <h3>DEX pools <small>GeckoTerminal, first supported network</small></h3>
          <table><thead><tr><th>Pool</th><th>DEX</th><th>Liquidity</th><th>24h volume</th></tr></thead><tbody>
            {pools.slice(0, 10).map((p) => <tr key={p.address}><td>{p.name}</td><td>{p.dex}</td><td>{big(p.liquidityUsd)}</td><td>{big(p.volume24hUsd)}</td></tr>)}
          </tbody></table>
        </div>
      )}

      {venuesTried && (
        <div className="panel">
          <h3>Venues <small>CoinGecko ticker list, ranked by the volume each venue reports</small></h3>
          {venues && venues.length > 0 ? (
            <table><thead><tr><th>Venue</th><th>Pair</th><th>Last</th><th>24h volume</th><th>Trust</th></tr></thead><tbody>
              {venues.map((v) => <tr key={`${v.market}|${v.pair}`}><td>{v.market}</td><td className="mono">{v.pair}</td><td>{money(v.priceUsd)}</td><td>{big(v.volumeUsd)}</td><td className="dim">{v.trust ?? "-"}</td></tr>)}
            </tbody></table>
          ) : <div className="dim">{venuesErr ? "The CoinGecko ticker read did not land on this visit, so this says nothing about whether the asset is listed." : "CoinGecko lists no venues for this asset."}</div>}
          <p className="small dim">Which venues list the asset and what each one reports, from CoinGecko's ticker list. Not a consolidated order book, and a listing is not a promise that the venue is tradeable for you.</p>
        </div>
      )}

      {protocolTried && (
        <div className="panel">
          <h3>Protocol <small>DeFiLlama, matched by symbol or name</small></h3>
          {protocol && protocol.tvlUsd !== null ? (
            <>
              <div className="kv">
                <div><span className="dim">Total value locked</span><b>{big(protocol.tvlUsd)}</b></div>
                <div><span className="dim">7 days</span><b className={dirClass(protocol.tvl7dPct)}>{pct(protocol.tvl7dPct)}</b></div>
                <div><span className="dim">Chains</span><b>{protocol.chains.length || "-"}</b></div>
              </div>
              <p className="small dim">{protocol.chains.length ? `Deployed on ${protocol.chains.slice(0, 8).join(", ")}${protocol.chains.length > 8 ? ` and ${protocol.chains.length - 8} more` : ""}. ` : ""}TVL is what DeFiLlama reports for the protocol as a whole, not activity on this asset's own chain.</p>
            </>
          ) : <div className="dim">No DeFiLlama protocol matches this asset by symbol or name, so there is no protocol-level figure to show.</div>}
        </div>
      )}

      {holdersTried && (
        <div className="panel">
          <h3>Holders <small>Blockscout, Ethereum, no key</small></h3>
          {holders && holders.count !== null ? (
            <>
              <div className="kv">
                <div><span className="dim">Holders</span><b>{fmt(holders.count, 0)}</b></div>
                <div><span className="dim">Top 10 hold</span><b>{holders.top10Pct === null ? "-" : `${holders.top10Pct.toFixed(1)}%`}</b></div>
              </div>
              <p className="small dim">Holder count and the share held by the ten largest addresses, read from the public Blockscout explorer for Ethereum. One chain only, and a contract address can hold tokens on behalf of many people, so this is concentration at the address level, not ownership.</p>
            </>
          ) : <div className="dim">The public explorer had no answer for this contract, so holders are not shown. A keyed explorer would be needed for a fuller picture.</div>}
        </div>
      )}

      {newsErr && (
        <div className="panel">
          <h3>News <small>recent headlines that mention this asset</small></h3>
          <p className="small warn">
            {news ? "Some news desks did not answer" : "Could not read the news feed"}: {newsErr}.
            {news ? " The headlines below are from the desks that did." : " Nothing here says this asset had no news, only that the read failed."}
          </p>
        </div>
      )}

      {profile && news && (() => { const hs = headlinesFor(news, profile.name, profile.symbol).slice(0, 8); return (
        <div className="panel">
          <h3>News <small>recent headlines that mention {profile.name}</small></h3>
          {hs.length === 0 ? <div className="dim">No recent headlines mention this asset by name or ticker.</div> : <ul className="news-list">{hs.map((h) => <li key={h.link} className="small"><a href={h.link} target="_blank" rel="noopener noreferrer">{h.title}</a><span className="dim"> {h.source}, {ago(h.published)}</span></li>)}</ul>}
          <p className="small dim">Headlines only. No sentiment score. Matching is by name or an upper-case ticker, so some relevant stories can be missed.</p>
        </div>); })()}

      {twins.length > 0 && (
        <div className="panel">
          <h3>Other assets with ticker {regAsset?.symbol.toUpperCase()} <small>not merged</small></h3>
          <p className="small dim">A ticker is not an identity. These are different assets in the registry:</p>
          <p className="small">{twins.slice(0, 12).map((t) => <a key={t.id} href={assetHref(t.id)} style={{ marginRight: 10 }}>{t.name}</a>)}{twins.length > 12 ? `+${twins.length - 12} more` : ""}</p>
        </div>
      )}

      <div className="panel">
        <h3>Section coverage <small>what this page has and does not have</small></h3>
        <table><thead><tr><th>#</th><th>Section</th><th>Status</th><th>Source</th><th>Note</th></tr></thead><tbody>
          {sections.map((s) => (
            <tr key={s.n}><td>{s.n}</td><td>{s.title}</td><td className={s.status === "available" ? "up" : s.status === "partial" ? "" : "dim"}>{s.status === "unavailable" ? "not available in this build" : s.status}</td><td className="dim">{s.source}</td><td className="dim small">{s.note}</td></tr>
          ))}
        </tbody></table>
        <p className="small dim">Sources: CoinGecko (profile, history, contract list), GeckoTerminal (pools), registry snapshot from CoinGecko and CoinPaprika. Registry id: {id}{regAsset?.xref ? `; CoinPaprika link ${regAsset.xref} (unverified, exact name and ticker match)` : ""}.</p>
      </div>
    </div>
  );
}
