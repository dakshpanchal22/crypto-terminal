"""Paper trading: a FAKE-money portfolio. Never places real orders.

Same rules as ui/src/paper.ts: market fills with slippage and fee, long and
short, no leverage, average entry price, realized PnL.
"""
from dataclasses import dataclass, field


@dataclass
class Account:
    cash: float = 10000.0
    start_cash: float = 10000.0
    positions: dict = field(default_factory=dict)  # symbol -> [qty, avg_price]
    realized: float = 0.0
    fees: float = 0.0


def place_order(acc: Account, symbol: str, side: str, qty: float, price: float,
                fee_bps: float = 10, slippage_bps: float = 5) -> Account:
    """Return a new Account after a simulated market order. Raises ValueError on bad input."""
    if qty <= 0 or price <= 0:
        raise ValueError("quantity and price must be above 0")
    d = 1 if side == "buy" else -1
    fill = price * (1 + d * slippage_bps * 1e-4)
    fee = qty * fill * fee_bps * 1e-4
    old_qty, avg = acc.positions.get(symbol, [0.0, 0.0])
    new_qty = old_qty + d * qty
    realized = 0.0
    if old_qty != 0 and (old_qty > 0) != (d > 0):
        realized = min(abs(old_qty), qty) * (fill - avg) * (1 if old_qty > 0 else -1)
    if old_qty == 0 or (old_qty > 0) == (d > 0):
        avg = (abs(old_qty) * avg + qty * fill) / (abs(old_qty) + qty)
    elif abs(new_qty) > 1e-12 and (new_qty > 0) == (d > 0):
        avg = fill
    cash = acc.cash - d * qty * fill - fee
    if cash < 0:
        raise ValueError("not enough fake cash (no leverage in paper mode)")
    positions = {k: list(v) for k, v in acc.positions.items() if k != symbol}
    if abs(new_qty) > 1e-12:
        positions[symbol] = [new_qty, avg]
    return Account(cash, acc.start_cash, positions, acc.realized + realized - fee, acc.fees + fee)


def equity(acc: Account, prices: dict) -> float:
    return acc.cash + sum(q * prices.get(s, a) for s, (q, a) in acc.positions.items())
