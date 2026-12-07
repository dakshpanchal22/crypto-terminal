//! Crypto Terminal data engine.
//!
//! What it does, in plain words:
//!   1. Opens ONE WebSocket to Binance's public market-data server (no API key).
//!   2. Every message that arrives (price ticker, trade, order book) is
//!      (a) remembered in memory as "the latest value", and
//!      (b) copied to every browser connected to our own /ws endpoint.
//!   3. Offers a few simple REST endpoints (/api/candles, /api/tickers, /api/depth).
//!
//! It never places orders. It only reads public data.

mod binance;
mod state;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use state::AppState;
use std::{net::SocketAddr, sync::Arc};
use tower_http::cors::CorsLayer;

#[tokio::main]
async fn main() {
    let app_state = Arc::new(AppState::new());

    // Background task: keep the Binance stream alive forever (auto-reconnect).
    tokio::spawn(binance::run_stream(app_state.clone()));

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/symbols", get(symbols))
        .route("/api/tickers", get(tickers))
        .route("/api/depth", get(depth))
        .route("/api/candles", get(candles))
        .route("/ws", get(ws_handler))
        // The UI runs on another port (5173), so the browser needs CORS permission.
        .layer(CorsLayer::permissive())
        .with_state(app_state);

    // Bind to localhost only: this is a personal tool, not a public server.
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8787);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    println!("engine listening on http://{addr}  (WebSocket: ws://{addr}/ws)");
    let listener = tokio::net::TcpListener::bind(addr).await.expect("cannot bind port");
    axum::serve(listener, app).await.expect("server error");
}

async fn health(State(s): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "ok": true,
        "stream_connected": s.is_connected(),
        "messages_received": s.message_count(),
    }))
}

async fn symbols() -> Json<Value> {
    Json(json!(binance::SYMBOLS))
}

async fn tickers(State(s): State<Arc<AppState>>) -> Json<Value> {
    Json(json!(s.tickers()))
}

#[derive(Deserialize)]
struct DepthQuery {
    symbol: String,
}

async fn depth(State(s): State<Arc<AppState>>, Query(q): Query<DepthQuery>) -> impl IntoResponse {
    match s.depth(&q.symbol.to_uppercase()) {
        Some(d) => (StatusCode::OK, Json(d)).into_response(),
        None => (StatusCode::NOT_FOUND, Json(json!({"error": "no depth yet for this symbol"}))).into_response(),
    }
}

#[derive(Deserialize)]
struct CandleQuery {
    symbol: String,
    interval: Option<String>,
    limit: Option<u32>,
}

async fn candles(Query(q): Query<CandleQuery>) -> impl IntoResponse {
    let interval = q.interval.unwrap_or_else(|| "1m".into());
    let limit = q.limit.unwrap_or(300).min(1000);
    match binance::fetch_candles(&q.symbol.to_uppercase(), &interval, limit).await {
        Ok(c) => (StatusCode::OK, Json(json!(c))).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({"error": e}))).into_response(),
    }
}

async fn ws_handler(ws: WebSocketUpgrade, State(s): State<Arc<AppState>>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| client_loop(socket, s))
}

/// One of these runs per connected browser tab.
async fn client_loop(mut socket: WebSocket, s: Arc<AppState>) {
    let mut rx = s.subscribe();
    loop {
        match rx.recv().await {
            Ok(text) => {
                if socket.send(Message::Text(text)).await.is_err() {
                    break; // browser went away
                }
            }
            // We were too slow and missed some messages: fine, just continue.
            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
            Err(_) => break,
        }
    }
}
