// Tests for the alert engine: the important property is edge-triggering.
// A rule fires once when its condition turns true, is quiet while it stays
// true, and can fire again only after the condition clears.

import { describe, expect, it } from "vitest";
import { newAccount, placeOrder } from "./paper";
import { AlertContext, AlertRule, conditionMet, describeRule, evaluateRules, feedProblem, oiForSymbol, chartMarks, MAX_USEFUL_LIQ_PCT } from "./alerts";

const ctx: AlertContext = { symbol: "BTCUSDT", price: 48000, change24hPct: 3.2, fundingRate: 0.0001, fundingPrev: -0.0002, openInterestUsd: 1.5e9, oiVenue: "OKX", verdict: "LEAN LONG" };

function rule(type: AlertRule["type"], threshold = 0, verdict = ""): AlertRule {
  return { id: "r1", type, threshold, verdict, armed: true };
}

describe("conditionMet", () => {
  it("checks each rule type", () => {
    expect(conditionMet(rule("price_above", 47000), ctx)).toBe(true);
    expect(conditionMet(rule("price_above", 49000), ctx)).toBe(false);
    expect(conditionMet(rule("price_below", 49000), ctx)).toBe(true);
    expect(conditionMet(rule("move_24h_above", 3), ctx)).toBe(true); // |3.2| > 3
    expect(conditionMet(rule("move_24h_above", 4), ctx)).toBe(false);
    expect(conditionMet(rule("funding_above", 0.00005), ctx)).toBe(true);
    expect(conditionMet(rule("funding_below", 0.00005), ctx)).toBe(false);
    expect(conditionMet(rule("signal_is", 0, "LEAN LONG"), ctx)).toBe(true);
    expect(conditionMet(rule("signal_is", 0, "LEAN SHORT"), ctx)).toBe(false);
  });

  it("treats missing data as not met, never as a fire", () => {
    const empty: AlertContext = { symbol: "BTCUSDT", price: null, change24hPct: null, fundingRate: null, fundingPrev: null, openInterestUsd: null, oiVenue: null, verdict: null };
    for (const t of ["price_above", "price_below", "move_24h_above", "funding_above", "funding_below", "signal_is"] as const) {
      expect(conditionMet(rule(t, 1, "LEAN LONG"), empty)).toBe(false);
    }
  });
});

describe("evaluateRules edge triggering", () => {
  it("fires once, stays quiet while true, re-arms after clearing", () => {
    let rules = [rule("price_above", 47000)];
    let r = evaluateRules(rules, ctx, 1000);
    expect(r.events.length).toBe(1);
    expect(r.events[0].message).toContain("BTCUSDT");
    expect(r.rules[0].armed).toBe(false);

    // still true next tick: no new event
    r = evaluateRules(r.rules, ctx, 2000);
    expect(r.events.length).toBe(0);
    expect(r.rules[0].armed).toBe(false);

    // condition clears: rule re-arms silently
    r = evaluateRules(r.rules, { ...ctx, price: 46000 }, 3000);
    expect(r.events.length).toBe(0);
    expect(r.rules[0].armed).toBe(true);

    // condition true again: fires a second time
    r = evaluateRules(r.rules, ctx, 4000);
    expect(r.events.length).toBe(1);
  });

  it("a rule created while its condition is already true fires immediately", () => {
    const r = evaluateRules([rule("signal_is", 0, "LEAN LONG")], ctx, 1000);
    expect(r.events.length).toBe(1);
    expect(r.events[0].message).toContain("LEAN LONG");
  });
});

describe("describeRule", () => {
  it("renders readable text", () => {
    expect(describeRule(rule("price_above", 50000))).toContain("50000");
    expect(describeRule(rule("funding_below", -0.0001))).toContain("-0.0100%");
    expect(describeRule(rule("signal_is", 0, "LEAN SHORT"))).toContain("LEAN SHORT");
  });
});

describe("funding flip and open interest rules", () => {
  it("fires only when funding actually crosses zero", () => {
    expect(conditionMet(rule("funding_flip", 0, "positive"), ctx)).toBe(true); // -0.0002 -> 0.0001
    expect(conditionMet(rule("funding_flip", 0, "negative"), ctx)).toBe(false);
    const stillPositive: AlertContext = { ...ctx, fundingPrev: 0.0002 };
    expect(conditionMet(rule("funding_flip", 0, "positive"), stillPositive)).toBe(false);
    const flippedDown: AlertContext = { ...ctx, fundingRate: -0.0001, fundingPrev: 0.0002 };
    expect(conditionMet(rule("funding_flip", 0, "negative"), flippedDown)).toBe(true);
    expect(conditionMet(rule("funding_flip", 0, "positive"), { ...ctx, fundingPrev: null })).toBe(false);
  });
  it("compares open interest in USD and names the venue in the message", () => {
    expect(conditionMet(rule("oi_above", 1.4e9), ctx)).toBe(true);
    expect(conditionMet(rule("oi_above", 1.6e9), ctx)).toBe(false);
    expect(conditionMet(rule("oi_below", 1.6e9), ctx)).toBe(true);
    const { events } = evaluateRules([rule("oi_above", 1.4e9)], ctx, 1);
    expect(events[0].message).toContain("OKX open interest");
  });
  it("keeps a switched-off rule quiet and still re-arms it when the condition clears", () => {
    const off: AlertRule = { ...rule("price_above", 47000), enabled: false };
    expect(evaluateRules([off], ctx, 1).events).toEqual([]);
    const on = { ...off, enabled: true };
    const { events, rules } = evaluateRules([on], ctx, 1);
    expect(events.length).toBe(1); expect(rules[0].armed).toBe(false);
    expect(evaluateRules(rules, { ...ctx, price: 1000 }, 2).rules[0].armed).toBe(true);
  });
  it("describes the new rules in plain words", () => {
    expect(describeRule(rule("oi_above", 2e9))).toContain("open interest rises above");
    expect(describeRule(rule("funding_flip", 0, "negative"))).toContain("goes negative");
  });
});

describe("rules whose feed is down are unchecked, never silently quiet", () => {
  const noOi: AlertContext = { ...ctx, openInterestUsd: null, oiVenue: null };

  it("names the missing feed per rule type", () => {
    expect(feedProblem(rule("oi_above", 1e9), ctx)).toBeNull();
    expect(feedProblem(rule("oi_above", 1e9), noOi)).toBe("the open interest feed did not answer");
    expect(feedProblem(rule("price_above", 1), { ...ctx, price: null })).toBe("the price feed did not answer");
    expect(feedProblem(rule("funding_above", 0), { ...ctx, fundingRate: null })).toBe("the funding feed did not answer");
    expect(feedProblem(rule("funding_flip", 0, "positive"), { ...ctx, fundingPrev: null })).toBe("only one funding reading so far");
    expect(feedProblem(rule("signal_is", 0, "LEAN LONG"), { ...ctx, verdict: null })).toBe("the signal is not available yet");
    expect(feedProblem(rule("move_24h_above", 1), { ...ctx, change24hPct: null })).toBe("the 24h change is not available yet");
    expect(feedProblem(rule("price_above", 1), { ...ctx, change24hPct: null })).toBeNull(); // price rules need only the price
  });

  it("does not fire and does not move a fired rule's armed state while the feed is down", () => {
    const fired: AlertRule = { ...rule("oi_above", 1.4e9), armed: false };
    const r = evaluateRules([fired], noOi, 2000);
    expect(r.events).toEqual([]);
    expect(r.rules[0].armed).toBe(false); // stays disarmed, so it cannot fire twice when the feed returns

    const armed: AlertRule = { ...rule("oi_above", 1e9), armed: true };
    expect(evaluateRules([armed], noOi, 3000).rules[0].armed).toBe(true);
  });

  it("fires once when the feed comes back and the condition holds", () => {
    const fired: AlertRule = { ...rule("oi_above", 1.4e9), armed: false };
    const back = evaluateRules([fired], ctx, 4000); // condition still true: quiet
    expect(back.events).toEqual([]);
    const cleared = evaluateRules(back.rules, { ...ctx, openInterestUsd: 1e9 }, 5000);
    expect(cleared.rules[0].armed).toBe(true);
    expect(evaluateRules(cleared.rules, ctx, 6000).events.length).toBe(1);
  });
});

describe("oiForSymbol", () => {
  it("keeps open interest read for this symbol", () => {
    expect(oiForSymbol({ symbol: "BTCUSDT", venue: "OKX", usd: 1.5e9 }, "BTCUSDT")?.usd).toBe(1.5e9);
  });

  it("drops open interest read for the previous symbol", () => {
    expect(oiForSymbol({ symbol: "BTCUSDT", venue: "OKX", usd: 1.5e9 }, "ETHUSDT")).toBeNull();
  });

  it("stays null when nothing was read", () => {
    expect(oiForSymbol(null, "BTCUSDT")).toBeNull();
  });
});

describe("chart marks", () => {
  const fillBook = () => {
    const r = placeOrder(newAccount(10_000), "BTCUSDT", "buy", 0.01, 46_000, { feeBps: 10, slippageBps: 5 }, 1_700_000_000_000);
    if ("error" in r) throw new Error(r.error);
    return r.account;
  };
  const rule = (over: Partial<AlertRule> = {}): AlertRule => ({ id: "r1", type: "price_above", threshold: 50000, verdict: "", armed: true, enabled: true, ...over });

  it("marks the fill and the open position from the paper book", () => {
    const m = chartMarks(fillBook(), [], "BTCUSDT");
    expect(m.fills).toHaveLength(1);
    expect(m.fills[0].time).toBe(1_700_000_000_000);
    const entry = m.levels.find((l) => l.tone === "entry");
    expect(entry).toBeDefined();
    expect(entry!.price).toBeCloseTo(46_000 * 1.0005, 0);
  });

  it("names the 1x liquidation instead of drawing a line nobody reaches", () => {
    const m = chartMarks(fillBook(), [], "BTCUSDT");
    expect(m.levels.some((l) => l.tone === "liq")).toBe(false);
    expect(m.notes.join(" ")).toContain("no leverage");
    expect(MAX_USEFUL_LIQ_PCT).toBe(50);
  });

  it("draws a live alert level and drops it once the rule fires", () => {
    expect(chartMarks(null, [rule()], "BTCUSDT").levels).toEqual([{ price: 50000, label: "ALERT above 50,000", tone: "alert" }]);
    expect(chartMarks(null, [rule({ armed: false })], "BTCUSDT").levels).toHaveLength(0);
    expect(chartMarks(null, [rule({ enabled: false })], "BTCUSDT").levels).toHaveLength(0);
  });

  it("ignores other pairs and non-price rules", () => {
    const m = chartMarks(fillBook(), [rule({ type: "funding_above" })], "ETHUSDT");
    expect(m.fills).toHaveLength(0);
    expect(m.levels).toHaveLength(0);
  });
});
