// Alert rules: "tell me when X happens" without staring at the screen.
//
// The engine is edge-triggered: a rule fires ONCE when its condition becomes
// true, then stays quiet until the condition goes false and becomes true
// again (re-arming). That is what stops a crossed price from pinging you
// every refresh.
//
// Rules live in the browser (localStorage). Nothing is sent anywhere.

export type RuleType = "price_above" | "price_below" | "move_24h_above" | "funding_above" | "funding_below" | "signal_is";

export interface AlertRule {
  id: string;
  type: RuleType;
  threshold: number; // price level, % move, or funding rate as a fraction
  verdict: string; // only for signal_is: "LEAN LONG" or "LEAN SHORT"
  armed: boolean; // false after firing, true again once the condition clears
}

export interface AlertContext {
  symbol: string;
  price: number | null;
  change24hPct: number | null;
  fundingRate: number | null; // best available across venues
  verdict: string | null; // current signal verdict
}

export interface AlertEvent {
  ruleId: string;
  message: string;
  time: number; // ms since 1970
}

/** The plain-English condition, used both in the list and in the message. */
export function describeRule(r: AlertRule): string {
  switch (r.type) {
    case "price_above": return `price rises above ${r.threshold}`;
    case "price_below": return `price falls below ${r.threshold}`;
    case "move_24h_above": return `24h move is bigger than ${r.threshold}% (either direction)`;
    case "funding_above": return `funding rises above ${(r.threshold * 100).toFixed(4)}%`;
    case "funding_below": return `funding falls below ${(r.threshold * 100).toFixed(4)}%`;
    case "signal_is": return `signal becomes ${r.verdict}`;
  }
}

/** Is the rule's condition true right now? Null data means "cannot know", so false. */
export function conditionMet(r: AlertRule, ctx: AlertContext): boolean {
  switch (r.type) {
    case "price_above": return ctx.price !== null && ctx.price > r.threshold;
    case "price_below": return ctx.price !== null && ctx.price < r.threshold;
    case "move_24h_above": return ctx.change24hPct !== null && Math.abs(ctx.change24hPct) > r.threshold;
    case "funding_above": return ctx.fundingRate !== null && ctx.fundingRate > r.threshold;
    case "funding_below": return ctx.fundingRate !== null && ctx.fundingRate < r.threshold;
    case "signal_is": return ctx.verdict !== null && ctx.verdict === r.verdict;
  }
}

/**
 * Check every rule against the latest data. Returns the events that fired and
 * the updated rule list (fired rules disarmed, cleared rules re-armed).
 */
export function evaluateRules(rules: AlertRule[], ctx: AlertContext, now: number): { events: AlertEvent[]; rules: AlertRule[] } {
  const events: AlertEvent[] = [];
  const updated = rules.map((r) => {
    const met = conditionMet(r, ctx);
    if (met && r.armed) {
      events.push({ ruleId: r.id, message: `${ctx.symbol}: ${describeRule(r)}`, time: now });
      return { ...r, armed: false };
    }
    if (!met && !r.armed) return { ...r, armed: true }; // condition cleared: ready for next time
    return r;
  });
  return { events, rules: updated };
}

/** Fire a browser notification when the user allowed it. Returns whether it did. */
export function notify(event: AlertEvent): boolean {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
  new Notification("Crypto Terminal alert", { body: event.message });
  return true;
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}
