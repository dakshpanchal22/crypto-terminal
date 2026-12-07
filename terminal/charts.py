"""Plotly charts for the terminal."""
import plotly.graph_objects as go
from plotly.subplots import make_subplots
import pandas as pd


def main_chart(df: pd.DataFrame, symbol: str) -> go.Figure:
    """Candles + EMAs + Bollinger Bands, then volume, RSI and MACD panels."""
    fig = make_subplots(
        rows=4, cols=1, shared_xaxes=True, vertical_spacing=0.03,
        row_heights=[0.5, 0.12, 0.19, 0.19],
        subplot_titles=(symbol, "Volume", "RSI (14)", "MACD (12, 26, 9)"),
    )
    fig.add_trace(go.Candlestick(x=df.index, open=df.open, high=df.high, low=df.low,
                                 close=df.close, name="Price"), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df.ema20, name="EMA20", line=dict(width=1.2, color="orange")), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df.ema50, name="EMA50", line=dict(width=1.2, color="deepskyblue")), row=1, col=1)
    for col, nm in [("bb_upper", "BB upper"), ("bb_lower", "BB lower")]:
        fig.add_trace(go.Scatter(x=df.index, y=df[col], name=nm,
                                 line=dict(width=0.8, dash="dot", color="gray")), row=1, col=1)

    colors = ["#26a69a" if c >= o else "#ef5350" for o, c in zip(df.open, df.close)]
    fig.add_trace(go.Bar(x=df.index, y=df.volume, marker_color=colors, name="Volume"), row=2, col=1)

    fig.add_trace(go.Scatter(x=df.index, y=df.rsi, name="RSI", line=dict(color="violet")), row=3, col=1)
    fig.add_hline(y=70, line_dash="dot", line_color="red", row=3, col=1)
    fig.add_hline(y=30, line_dash="dot", line_color="green", row=3, col=1)

    fig.add_trace(go.Scatter(x=df.index, y=df.macd, name="MACD", line=dict(color="deepskyblue")), row=4, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df.macd_signal, name="Signal", line=dict(color="orange")), row=4, col=1)
    fig.add_trace(go.Bar(x=df.index, y=df.macd_hist, name="Histogram", marker_color="gray"), row=4, col=1)

    fig.update_layout(template="plotly_dark", height=900, xaxis_rangeslider_visible=False,
                      margin=dict(l=10, r=10, t=40, b=10), legend=dict(orientation="h"))
    return fig
