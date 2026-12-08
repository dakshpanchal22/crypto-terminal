import pytest

from terminal.screener import breadth, heatmap, parse_okx_spot, screen


def d(i, last, op, hi, lo, vol):
    return {"instId": i, "last": str(last), "open24h": str(op), "high24h": str(hi), "low24h": str(lo), "volCcy24h": str(vol)}


def row(sym, ch, vol, pos=0.5, rng=5):
    return {"symbol": sym, "change_pct": ch, "vol_usd": vol, "range_pos": pos, "range_pct": rng, "last": 1}


def test_parse_computes_fields():
    r = parse_okx_spot({"data": [d("BTC-USDT", 110, 100, 120, 100, 5e6), d("ETH-EUR", 1, 1, 1, 1, 1)]})
    assert len(r) == 1 and r[0]["symbol"] == "BTC"
    assert r[0]["change_pct"] == pytest.approx(10) and r[0]["range_pct"] == pytest.approx(20) and r[0]["range_pos"] == pytest.approx(0.5)


def test_parse_drops_junk():
    assert parse_okx_spot({"data": [d("USDC-USDT", 1, 1, 1, 1, 1e6), d("X-USDT", 0, 1, 1, 1, 1), d("Y-USDT", 1, 1, 1, 1, "nan"), None, {}]}) == []
    assert parse_okx_spot(None) == []
    assert parse_okx_spot({"data": [d("Z-USDT", 1, 1, 1, 1, 10)]})[0]["range_pos"] == 0.5


ROWS = [row("A", 5, 1e6), row("B", -8, 5e5), row("C", 12, 10), row("D", 1, 9e6, 0.95, 30), row("E", 2, 2e6, 0.05, 2)]


def test_screen_presets():
    assert [r["symbol"] for r in screen(ROWS, "gainers", 1e5)] == ["A", "E", "D", "B"]
    assert screen(ROWS, "gainers", 0)[0]["symbol"] == "C"
    assert screen(ROWS, "losers", 1e5)[0]["symbol"] == "B"
    assert screen(ROWS, "volume", 0)[0]["symbol"] == "D"
    assert screen(ROWS, "nearHigh", 1e5)[0]["symbol"] == "D"
    assert screen(ROWS, "nearLow", 1e5)[0]["symbol"] == "E"
    assert screen(ROWS, "volatile", 1e5)[0]["symbol"] == "D"
    assert len(screen(ROWS, "volume", 0, 2)) == 2


def test_bad_preset():
    with pytest.raises(ValueError):
        screen(ROWS, "moon", 0)


def test_heatmap_and_breadth():
    h = heatmap([row("A", 1, 100), row("B", 1, 400), row("C", 1, 900)], 2)
    assert [x["symbol"] for x in h] == ["C", "B"] and h[0]["weight"] == 30
    assert breadth([row("A", 1, 1), row("B", -1, 1), row("C", 2, 1), row("D", 0, 1)])["pct_up"] == pytest.approx(200 / 3)
    assert breadth([])["pct_up"] == 0
