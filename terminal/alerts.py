"""Alert rules: check "tell me when X happens" conditions against live data.

This module is the engine plus a one-shot CLI. The browser panel checks rules
on every refresh while the tab is open; this CLI checks once and prints what
fired, so you can wire it into cron or any notifier:

    python -m terminal.alerts BTCUSDT --price-above 50000 --funding-above 0.0001

The engine is edge-triggered: a rule fires once when its condition turns true
and re-arms only after it clears, so a crossed level does not spam every run
(armed state can be persisted by the caller; the CLI is stateless and treats
every rule as armed).
"""
from dataclasses import dataclass

from terminal import data, derivatives


@dataclass
class Rule:
    type: str  # price_above, price_below, move_24h_above, funding_above, funding_below
    threshold: float
    armed: bool = True


@dataclass
class Context:
    symbol: str
    price: float | None
    change_24h_pct: float | None
    funding_rate: float | None


def condition_met(rule: Rule, ctx: Context) -> bool:
    """True when the rule's condition holds. Missing data is never a fire."""
    if rule.type == "price_above":
        return ctx.price is not None and ctx.price > rule.threshold
    if rule.type == "price_below":
        return ctx.price is not None and ctx.price < rule.threshold
    if rule.type == "move_24h_above":
        return ctx.change_24h_pct is not None and abs(ctx.change_24h_pct) > rule.threshold
    if rule.type == "funding_above":
        return ctx.funding_rate is not None and ctx.funding_rate > rule.threshold
    if rule.type == "funding_below":
        return ctx.funding_rate is not None and ctx.funding_rate < rule.threshold
    raise ValueError(f"unknown rule type: {rule.type}")


def describe(rule: Rule) -> str:
    if rule.type == "price_above":
        return f"price rises above {rule.threshold}"
    if rule.type == "price_below":
        return f"price falls below {rule.threshold}"
    if rule.type == "move_24h_above":
        return f"24h move is bigger than {rule.threshold}% (either direction)"
    if rule.type == "funding_above":
        return f"funding rises above {rule.threshold * 100:.4f}%"
    if rule.type == "funding_below":
        return f"funding falls below {rule.threshold * 100:.4f}%"
    return rule.type


def evaluate(rules: list[Rule], ctx: Context) -> tuple[list[str], list[Rule]]:
    """Check every rule. Returns (fired messages, updated rules).

    A fired rule comes back disarmed; a rule whose condition cleared comes
    back armed again. Callers that persist rules get once-per-crossing alerts.
    """
    fired, updated = [], []
    for r in rules:
        met = condition_met(r, ctx)
        if met and r.armed:
            fired.append(f"{ctx.symbol}: {describe(r)}")
            updated.append(Rule(r.type, r.threshold, armed=False))
        elif not met and not r.armed:
            updated.append(Rule(r.type, r.threshold, armed=True))
        else:
            updated.append(r)
    return fired, updated


def current_context(symbol: str) -> Context:
    """Build the live snapshot: spot price/24h change plus best available funding."""
    t = data.get_ticker_24h([symbol]).iloc[0]
    funding = None
    for row in derivatives.fetch_all(symbol):
        if row["error"] is None and row["funding_rate"] is not None:
            funding = row["funding_rate"]
            break
    return Context(symbol, float(t["price"]), float(t["change_24h_%"]), funding)


def main() -> None:
    import argparse

    p = argparse.ArgumentParser(description="Check alert rules once against live data.")
    p.add_argument("symbol", nargs="?", default="BTCUSDT")
    p.add_argument("--price-above", type=float)
    p.add_argument("--price-below", type=float)
    p.add_argument("--move-24h-above", type=float, help="absolute 24h change, percent")
    p.add_argument("--funding-above", type=float)
    p.add_argument("--funding-below", type=float)
    args = p.parse_args()

    rules = [Rule(t, v) for t, v in [
        ("price_above", args.price_above), ("price_below", args.price_below),
        ("move_24h_above", args.move_24h_above), ("funding_above", args.funding_above),
        ("funding_below", args.funding_below)] if v is not None]
    if not rules:
        p.error("give at least one rule, e.g. --price-above 50000")

    ctx = current_context(args.symbol)
    print(f"{args.symbol}: price {ctx.price}, 24h {ctx.change_24h_pct}%, funding {ctx.funding_rate}")
    fired, _ = evaluate(rules, ctx)
    if fired:
        print("FIRED:")
        for msg in fired:
            print(" ", msg)
    else:
        print("No alerts fired.")


if __name__ == "__main__":
    main()
