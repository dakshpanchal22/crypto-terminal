"""Krypto Shesha (Python version): run with `streamlit run app.py`."""
import streamlit as st

from terminal import charts, data, indicators, signals

st.set_page_config(page_title="Krypto Shesha", layout="wide")
st.title("Crypto Terminal")
st.caption("Research tool only. It never trades for you and is not financial advice.")

with st.sidebar:
    st.header("Controls")
    symbol = st.selectbox("Market", data.DEFAULT_SYMBOLS)
    custom = st.text_input("Or type another Binance symbol (e.g. ADAUSDT)").strip().upper()
    if custom:
        symbol = custom
    interval = st.selectbox("Candle size", data.INTERVALS, index=3)
    limit = st.slider("Number of candles", 100, 1000, 300, step=50)
    st.button("Refresh data")

# --- Watchlist -------------------------------------------------------------
@st.cache_data(ttl=30)
def load_watchlist():
    return data.get_ticker_24h(data.DEFAULT_SYMBOLS)

@st.cache_data(ttl=30)
def load_candles(sym, itv, lim):
    return data.get_candles(sym, itv, lim)

try:
    wl = load_watchlist()
    df = indicators.add_all(load_candles(symbol, interval, limit))
except Exception as e:  # network or bad symbol
    st.error(f"Could not load market data: {e}")
    st.stop()

st.subheader("Watchlist")
st.dataframe(wl.style.format({"price": "{:,.4f}", "change_24h_%": "{:+.2f}",
                              "high_24h": "{:,.4f}", "low_24h": "{:,.4f}", "volume_24h": "{:,.0f}"}),
             use_container_width=True)

# --- Signal panel ----------------------------------------------------------
sig = signals.evaluate(df)
left, right = st.columns([2, 1])
with right:
    st.subheader("Signal panel")
    st.metric(f"{symbol} price", f"{sig.price:,.4f}")
    color = {"LEAN LONG": "green", "LEAN SHORT": "red"}.get(sig.label, "gray")
    st.markdown(f"### :{color}[{sig.label}]  (score {sig.score:+d} of 4)")
    for r in sig.rules:
        icon = "🟢" if r.points > 0 else "🔴" if r.points < 0 else "⚪"
        st.write(f"{icon} **{r.name}** ({r.points:+d}): {r.reason}")
    if sig.stop is not None:
        st.info(f"Example risk levels if you took this idea: stop {sig.stop:,.4f}, "
                f"target {sig.target:,.4f} (stop at 1.5x and target at 3x the recent average candle range, "
                f"so reward is 2x risk).")
    st.warning("Caveats: these are simple textbook rules. They are NOT proven to make money, "
               "they ignore news, fees and slippage, and they lag price. Crypto is very risky. "
               "Backtest any idea before you trust it, and never risk money you cannot lose.")
with left:
    st.plotly_chart(charts.main_chart(df.tail(limit), symbol), use_container_width=True)

with st.expander("How does the signal work?"):
    st.markdown(
        "Four rules each add or subtract a point: **Trend** (EMA20 vs EMA50), **RSI** (oversold/overbought), "
        "**MACD** (momentum vs its signal line) and **Bollinger Bands** (price stretched outside the bands). "
        "A total of +2 or more leans long, -2 or less leans short, anything else is no clear signal. "
        "The code is in `terminal/signals.py`."
    )
