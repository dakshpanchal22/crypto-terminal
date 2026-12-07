import pytest

from terminal.paper import Account, equity, place_order


def test_long_round_trip():
    a = place_order(Account(1000, 1000), "X", "buy", 1, 100, 0, 0)
    a = place_order(a, "X", "sell", 1, 110, 0, 0)
    assert a.cash == 1010 and a.realized == 10 and a.positions == {}


def test_short_profit():
    a = place_order(Account(1000, 1000), "X", "sell", 2, 100, 0, 0)
    assert equity(a, {"X": 90}) == 1020


def test_costs_reduce_equity():
    a = place_order(Account(1000, 1000), "X", "buy", 1, 100)
    a = place_order(a, "X", "sell", 1, 100)
    assert equity(a, {}) < 1000 and a.fees > 0


def test_rejects_bad_orders():
    with pytest.raises(ValueError):
        place_order(Account(100, 100), "X", "buy", 0, 10)
    with pytest.raises(ValueError):
        place_order(Account(100, 100), "X", "buy", 100, 10)


def test_flip_realizes_closed_part():
    a = place_order(Account(1000, 1000), "X", "buy", 1, 100, 0, 0)
    a = place_order(a, "X", "sell", 2, 110, 0, 0)
    assert a.realized == 10 and a.positions["X"] == [-1, 110]
