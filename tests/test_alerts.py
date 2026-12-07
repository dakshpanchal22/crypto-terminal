"""Tests for the alert engine: edge-triggering is the important property."""
import pytest

from terminal.alerts import Context, Rule, condition_met, describe, evaluate

CTX = Context(symbol="BTCUSDT", price=48000.0, change_24h_pct=3.2, funding_rate=0.0001)


def test_each_rule_type():
    assert condition_met(Rule("price_above", 47000), CTX)
    assert not condition_met(Rule("price_above", 49000), CTX)
    assert condition_met(Rule("price_below", 49000), CTX)
    assert condition_met(Rule("move_24h_above", 3), CTX)  # |3.2| > 3
    assert not condition_met(Rule("move_24h_above", 4), CTX)
    assert condition_met(Rule("funding_above", 0.00005), CTX)
    assert condition_met(Rule("funding_below", 0.0002), CTX)


def test_missing_data_never_fires():
    empty = Context(symbol="BTCUSDT", price=None, change_24h_pct=None, funding_rate=None)
    for t in ["price_above", "price_below", "move_24h_above", "funding_above", "funding_below"]:
        assert not condition_met(Rule(t, 1), empty)


def test_unknown_rule_type_rejected():
    with pytest.raises(ValueError):
        condition_met(Rule("nonsense", 1), CTX)


def test_fires_once_and_rearms_after_clearing():
    rules = [Rule("price_above", 47000)]
    fired, rules = evaluate(rules, CTX)
    assert len(fired) == 1 and "BTCUSDT" in fired[0]
    assert not rules[0].armed

    fired, rules = evaluate(rules, CTX)  # still true: quiet
    assert fired == [] and not rules[0].armed

    fired, rules = evaluate(rules, Context("BTCUSDT", 46000, 1.0, 0.0))  # clears: re-arm
    assert fired == [] and rules[0].armed

    fired, rules = evaluate(rules, CTX)  # true again: fires again
    assert len(fired) == 1


def test_describe_is_readable():
    assert "50000" in describe(Rule("price_above", 50000))
    assert "-0.0100%" in describe(Rule("funding_below", -0.0001))
