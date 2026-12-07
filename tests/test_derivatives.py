"""Tests for terminal/derivatives.py using real sample API payloads."""
from terminal.derivatives import (annualize, funding_tone, parse_binance,
                                  parse_bitget, parse_bybit, parse_okx)


def test_parse_binance():
    r = parse_binance({"lastFundingRate": "0.0001", "markPrice": "47800.5", "nextFundingTime": 1796659200000},
                      {"openInterest": "51234.56"})
    assert r["funding_rate"] == 0.0001
    assert r["mark_price"] == 47800.5
    assert r["open_interest_base"] == 51234.56


def test_parse_okx():
    r = parse_okx({"data": [{"fundingRate": "-0.0000875", "fundingTime": "1796659200000"}]},
                  {"data": [{"oiCcy": "34566.97", "oiUsd": "1647538276.03"}]})
    assert r["funding_rate"] == -0.0000875
    assert r["open_interest_base"] == 34566.97
    assert r["open_interest_usd"] == 1647538276.03


def test_parse_bitget_keeps_its_interval():
    r = parse_bitget({"data": [{"fundingRate": "-0.000103", "fundingRateInterval": "4", "nextUpdate": "1796659200000"}]},
                     {"data": {"openInterestList": [{"size": "36747.23"}]}})
    assert r["funding_rate"] == -0.000103
    assert r["interval_hours"] == 4
    assert r["open_interest_base"] == 36747.23


def test_parse_bybit():
    r = parse_bybit({"result": {"list": [{"fundingRate": "0.0001", "nextFundingTime": "1796659200000",
                                          "openInterest": "40000", "markPrice": "47900"}]}})
    assert r["funding_rate"] == 0.0001
    assert r["open_interest_base"] == 40000.0
    assert r["mark_price"] == 47900.0


def test_parsers_survive_empty_payloads():
    for fn, args in [(parse_okx, ({},)), (parse_bybit, ({},)), (parse_bitget, ({},))]:
        r = fn(*args)
        assert r["funding_rate"] is None


def test_annualize():
    assert abs(annualize(0.0001) - 0.1095) < 1e-9
    assert abs(annualize(0.0001, 4) - 0.219) < 1e-9


def test_funding_tone():
    assert "crowded long" in funding_tone(0.001)
    assert "longs pay shorts" in funding_tone(0.0001)
    assert "crowded short" in funding_tone(-0.001)
    assert "balanced" in funding_tone(0)
