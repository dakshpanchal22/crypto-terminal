// Tests for the alert engine: the important property is edge-triggering.
// A rule fires once when its condition turns true, is quiet while it stays
// true, and can fire again only after the condition clears.

import { describe, expect, it } from "vitest";
import { AlertContext, AlertRule, conditionMet, describeRule, evaluateRules } from "./alerts";

const ctx: AlertContext = { symbol: "BTCUSDT", price: 48000, change24hPct: 3.2, fundingRate: 0.0001, verdict: "LEAN LONG" };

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
    const empty: AlertContext = { symbol: "BTCUSDT", price: null, change24hPct: null, fundingRate: null, verdict: null };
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
