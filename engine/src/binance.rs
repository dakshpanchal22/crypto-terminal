//! Talking to Binance's public market-data servers (no API key needed).
//!
//! We use the "data-*.binance.vision" hosts first because the main
//! api.binance.com host is blocked in some countries. Fallbacks are tried in order.

use crate::state::AppState;
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::Value;
use std::{sync::Arc, time::Duration};
use tokio_tungstenite::{connect_async, tungstenite::Message};

/// Symbols the terminal watches. Add more here (lowercase is added for you).
pub const SYMBOLS: [&str; 6] = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"];

const REST_HOSTS: [&str; 3] = [
    "https://data-api.binance.vision",
    "https://api.binance.com",
    "https://api1.binance.com",
];
const WS_HOSTS: [&str; 3] = [
    "wss://data-stream.binance.vision:443",
    "wss://stream.binance.com:9443",
    "wss://stream.binance.com:443",
];

/// Build the combined-stream path: miniTicker + trade + top-20 order book for each symbol.
fn stream_path() -> String {
    let mut parts = Vec::new();
    for s in SYMBOLS {
        let l = s.to_lowercase();
        parts.push(format!("{l}@miniTicker"));
        parts.push(format!("{l}@trade"));
        parts.push(format!("{l}@depth20@1000ms"));
    }
    format!("/stream?streams={}", parts.join("/"))
}

/// Runs forever: connect, forward messages, and reconnect if anything breaks.
pub async fn run_stream(state: Arc<AppState>) {
    let path = stream_path();
    let mut host_index = 0;
    loop {
        let url = format!("{}{}", WS_HOSTS[host_index % WS_HOSTS.len()], path);
        println!("connecting to {}", url.split('/').take(3).collect::<Vec<_>>().join("/"));
        match connect_async(&url).await {
            Ok((mut ws, _)) => {
                println!("stream connected");
                state.set_connected(true);
                while let Some(msg) = ws.next().await {
                    match msg {
                        Ok(Message::Text(t)) => state.ingest(&t),
                        Ok(Message::Close(_)) | Err(_) => break,
                        _ => {} // pings are answered automatically by the library
                    }
                }
                state.set_connected(false);
                println!("stream dropped, reconnecting...");
            }
            Err(e) => {
                println!("connect failed: {e}");
                host_index += 1; // try the next host
            }
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
}

#[derive(Serialize)]
pub struct Candle {
    pub time: i64, // seconds since 1970 (what the chart library wants)
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}

/// Binance sends numbers as strings like "123.45". Convert safely.
fn num(v: &Value) -> f64 {
    v.as_str().and_then(|s| s.parse().ok()).or_else(|| v.as_f64()).unwrap_or(0.0)
}

/// Turn Binance's raw kline rows into our Candle structs.
pub fn parse_klines(rows: &[Value]) -> Vec<Candle> {
    rows.iter()
        .filter_map(|r| {
            let a = r.as_array()?;
            Some(Candle {
                time: a.first()?.as_i64()? / 1000,
                open: num(a.get(1)?),
                high: num(a.get(2)?),
                low: num(a.get(3)?),
                close: num(a.get(4)?),
                volume: num(a.get(5)?),
            })
        })
        .collect()
}

pub async fn fetch_candles(symbol: &str, interval: &str, limit: u32) -> Result<Vec<Candle>, String> {
    // Only allow known symbols so nobody can use us to poke arbitrary URLs.
    if !SYMBOLS.contains(&symbol) {
        return Err(format!("unknown symbol {symbol}"));
    }
    const OK_INTERVALS: [&str; 8] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];
    if !OK_INTERVALS.contains(&interval) {
        return Err(format!("unsupported interval {interval}"));
    }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().map_err(|e| e.to_string())?;
    let mut last_err = String::new();
    for host in REST_HOSTS {
        let url = format!("{host}/api/v3/klines?symbol={symbol}&interval={interval}&limit={limit}");
        match client.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.json::<Vec<Value>>().await {
                Ok(rows) => return Ok(parse_klines(&rows)),
                Err(e) => last_err = e.to_string(),
            },
            Ok(resp) => last_err = format!("{host}: HTTP {}", resp.status()),
            Err(e) => last_err = format!("{host}: {e}"),
        }
    }
    Err(last_err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_a_kline_row() {
        let rows = vec![json!([1700000000000i64, "100.0", "110.5", "95.25", "105.0", "12.5", 0])];
        let c = parse_klines(&rows);
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].time, 1700000000); // milliseconds -> seconds
        assert_eq!(c[0].high, 110.5);
        assert_eq!(c[0].close, 105.0);
    }

    #[test]
    fn skips_broken_rows() {
        let rows = vec![json!("garbage"), json!([])];
        assert!(parse_klines(&rows).is_empty());
    }

    #[test]
    fn stream_path_has_every_symbol() {
        let p = stream_path();
        for s in SYMBOLS {
            assert!(p.contains(&format!("{}@trade", s.to_lowercase())));
        }
    }
}
