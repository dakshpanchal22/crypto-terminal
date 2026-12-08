from terminal.liquidations import parse_gate, parse_okx, summarize, tone


def test_parse_okx_uses_contract_value():
    j = {"data": [{"details": [{"bkPx": "47634.6", "posSide": "long", "sz": "1.84", "ts": "1796712333603"},
                               {"bkPx": "47621.4", "posSide": "short", "sz": "5.96", "ts": "1796712322557"}]}]}
    l = parse_okx(j, 0.01)
    assert len(l) == 2 and l[0]["side"] == "long" and l[1]["side"] == "short"
    assert abs(l[0]["usd"] - 1.84 * 0.01 * 47634.6) < 1e-6


def test_parse_gate_sign_means_side():
    l = parse_gate([{"size": "168", "fill_price": "47464.4", "time": 1796710223},
                    {"size": "-1619", "fill_price": "47602.2", "time": 1796711202}], 0.0001)
    assert l[0]["side"] == "long" and l[1]["side"] == "short"
    assert l[0]["time"] == 1796710223000


def test_junk_payloads():
    assert parse_okx({}, 1) == [] and parse_gate({}, 1) == []


def test_summary_and_tone():
    mk = lambda side, usd, t: {"side": side, "usd": usd, "time": t}
    s = summarize([mk("long", 100, 1000), mk("short", 50, 2000), mk("long", 900, 10)], 500)
    assert s["long_usd"] == 100 and s["short_usd"] == 50 and s["count"] == 2
    assert "flush down" in tone(summarize([mk("long", 90, 1), mk("short", 10, 1)], 0))
    assert "squeeze up" in tone(summarize([mk("long", 10, 1), mk("short", 90, 1)], 0))
    assert "No liquidations" in tone(summarize([], 0))
