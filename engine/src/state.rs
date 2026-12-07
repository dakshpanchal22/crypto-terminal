//! Shared in-memory state: latest tickers, latest order books, and a
//! broadcast channel that fans messages out to every connected UI.

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        RwLock,
    },
};
use tokio::sync::broadcast;

pub struct AppState {
    tx: broadcast::Sender<String>,
    tickers: RwLock<HashMap<String, Value>>,
    depths: RwLock<HashMap<String, Value>>,
    connected: AtomicBool,
    count: AtomicU64,
}

impl AppState {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(1024);
        Self {
            tx,
            tickers: RwLock::new(HashMap::new()),
            depths: RwLock::new(HashMap::new()),
            connected: AtomicBool::new(false),
            count: AtomicU64::new(0),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.tx.subscribe()
    }

    pub fn set_connected(&self, v: bool) {
        self.connected.store(v, Ordering::Relaxed);
    }
    pub fn is_connected(&self) -> bool {
        self.connected.load(Ordering::Relaxed)
    }
    pub fn message_count(&self) -> u64 {
        self.count.load(Ordering::Relaxed)
    }

    /// Called for every raw message from Binance's combined stream.
    /// Shape: {"stream":"btcusdt@trade","data":{...}}
    pub fn ingest(&self, raw: &str) {
        self.count.fetch_add(1, Ordering::Relaxed);
        if let Ok(v) = serde_json::from_str::<Value>(raw) {
            if let (Some(stream), Some(data)) = (v.get("stream").and_then(|s| s.as_str()), v.get("data")) {
                let symbol = stream.split('@').next().unwrap_or("").to_uppercase();
                if stream.ends_with("@miniTicker") {
                    self.tickers.write().unwrap().insert(symbol, data.clone());
                } else if stream.contains("@depth") {
                    self.depths.write().unwrap().insert(symbol, data.clone());
                }
            }
        }
        // Ignore the error: it only means nobody is listening right now.
        let _ = self.tx.send(raw.to_string());
    }

    pub fn tickers(&self) -> Vec<Value> {
        self.tickers.read().unwrap().values().cloned().collect()
    }

    pub fn depth(&self, symbol: &str) -> Option<Value> {
        self.depths.read().unwrap().get(symbol).map(|d| json!(d))
    }
}
