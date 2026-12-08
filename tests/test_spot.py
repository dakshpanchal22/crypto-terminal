from terminal.spot import compare, parse_bitget, parse_coinbase, parse_gate, parse_kraken, parse_okx, verdict


def q(v, bid, ask, last):
    return {"venue": v, "quote": "USDT", "bid": bid, "ask": ask, "last": last}


def test_parsers():
    assert parse_okx({"data": [{"bidPx": "99", "askPx": "101", "last": "100"}]})["last"] == 100
    assert parse_gate([{"highest_bid": "9", "lowest_ask": "11", "last": "10"}])["ask"] == 11
    assert parse_bitget({"data": [{"bidPr": "9", "askPr": "11", "lastPr": "10"}]})["bid"] == 9
    assert parse_kraken({"result": {"XBTUSDT": {"b": ["9"], "a": ["11"], "c": ["10"]}}})["bid"] == 9
    assert parse_coinbase({"bid": "9", "ask": "11", "price": "10"})["quote"] == "USD"


def test_junk():
    assert not parse_okx({}) and not parse_gate({}) and not parse_kraken({"result": {}})
    assert not parse_okx({"data": [{"bidPx": "0", "askPx": "1", "last": "1"}]})
    assert not parse_gate([{"highest_bid": "x", "lowest_ask": "1", "last": "1"}])


def test_compare_best_and_spread():
    c = compare([q("A", 99, 101, 100), q("B", 100, 102, 101), q("C", 98, 100.5, 99)])
    assert c["best_bid"]["venue"] == "B" and c["best_ask"]["venue"] == "C"
    assert abs(c["spread_pct"] - 2) < 1e-9 and c["cross_pct"] < 0


def test_verdicts():
    assert "crossed" in verdict(compare([q("A", 105, 106, 105), q("B", 99, 100, 100)]))
    assert "agree" in verdict(compare([q("A", 99.99, 100.01, 100), q("B", 100, 100.02, 100.01)]))
    assert "at least two" in verdict(compare([q("A", 1, 2, 1.5)]))
    assert compare([])["best_bid"] is None
