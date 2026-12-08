import pytest

from terminal.risk import exposure, position_size


def test_long_loses_exactly_risk_with_fees():
    r = position_size(10000, 1, 100, 95, fee_bps=10)
    assert r["side"] == "long"
    loss = r["qty"] * 5 + r["qty"] * 195 * 0.001
    assert loss == pytest.approx(100)
    assert r["target"] == pytest.approx(110)


def test_short_and_target_floor():
    r = position_size(10000, 2, 100, 104, fee_bps=0, target_r=3)
    assert r["side"] == "short" and r["qty"] == pytest.approx(50) and r["target"] == pytest.approx(88)
    assert position_size(1000, 1, 10, 11, fee_bps=0, target_r=50)["target"] == 0


def test_bad_input():
    for args in [(0, 1, 1, 2), (1, 1, 5, 5), (1, 150, 5, 4), (float("nan"), 1, 5, 4)]:
        with pytest.raises(ValueError):
            position_size(*args)


def test_exposure_sums_and_pnl():
    e = exposure({"BTCUSDT": (0.1, 40000), "ETHUSDT": (-2, 2000)}, {"BTCUSDT": 50000, "ETHUSDT": 2500}, 10000)
    assert e["long_usd"] == 5000 and e["short_usd"] == 5000
    assert e["gross_pct"] == 100 and e["net_pct"] == 0
    assert e["rows"][0]["pnl"] == pytest.approx(1000) and e["rows"][1]["pnl"] == pytest.approx(-1000)


def test_warnings_and_fallbacks():
    e = exposure({"BTCUSDT": (0.3, 40000), "ETHUSDT": (1, 2000)}, {"BTCUSDT": 40000, "ETHUSDT": 2000}, 10000)
    assert any("leverage" in w for w in e["warnings"]) and any("concentrated" in w for w in e["warnings"])
    e2 = exposure({"XUSDT": (1, 10)}, {}, 100)
    assert e2["rows"][0]["notional"] == 10 and "No live price" in e2["warnings"][0]
    assert exposure({}, {}, 100)["rows"] == []
    assert exposure({"A": (1, 1)}, {"A": 1}, 0)["gross_pct"] == 0
