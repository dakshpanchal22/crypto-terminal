// Transparent rule-based signal. Same four rules as the Python version
// (terminal/signals.py). Every rule votes +1, 0 or -1 and explains itself.
// These are textbook rules. They are NOT proven to make money.

import { bollinger, ema, macd, rsi } from "./indicators";

export interface RuleResult {
  name: string;
  vote: -1 | 0 | 1;
  reason: string;
}

export interface SignalResult {
  rules: RuleResult[];
  score: number;
  verdict: "LEAN LONG" | "LEAN SHORT" | "NO CLEAR SIGNAL";
}

export function evaluate(closes: number[]): SignalResult | null {
  if (closes.length < 60) return null; // not enough history for the slowest indicator
  const i = closes.length - 1;
  const price = closes[i];
  const e20 = ema(closes, 20)[i];
  const e50 = ema(closes, 50)[i];
  const r = rsi(closes)[i];
  const m = macd(closes);
  const bb = bollinger(closes);

  const rules: RuleResult[] = [];

  rules.push(
    e20 > e50
      ? { name: "Trend", vote: 1, reason: `EMA20 (${e20.toFixed(2)}) is above EMA50 (${e50.toFixed(2)}): short-term average is above long-term, so the trend is up.` }
      : e20 < e50
        ? { name: "Trend", vote: -1, reason: `EMA20 (${e20.toFixed(2)}) is below EMA50 (${e50.toFixed(2)}): the trend is down.` }
        : { name: "Trend", vote: 0, reason: "EMA20 equals EMA50: no trend." },
  );

  rules.push(
    r < 30
      ? { name: "RSI", vote: 1, reason: `RSI is ${r.toFixed(1)} (under 30): price fell fast, often called oversold.` }
      : r > 70
        ? { name: "RSI", vote: -1, reason: `RSI is ${r.toFixed(1)} (over 70): price rose fast, often called overbought.` }
        : { name: "RSI", vote: 0, reason: `RSI is ${r.toFixed(1)}, between 30 and 70: neutral.` },
  );

  rules.push(
    m.line[i] > m.signal[i]
      ? { name: "MACD", vote: 1, reason: "MACD line is above its signal line: momentum is turning up." }
      : m.line[i] < m.signal[i]
        ? { name: "MACD", vote: -1, reason: "MACD line is below its signal line: momentum is turning down." }
        : { name: "MACD", vote: 0, reason: "MACD equals its signal line." },
  );

  rules.push(
    price < bb.lower[i]
      ? { name: "Bollinger", vote: 1, reason: "Price is under the lower band: stretched down, may bounce." }
      : price > bb.upper[i]
        ? { name: "Bollinger", vote: -1, reason: "Price is above the upper band: stretched up, may pull back." }
        : { name: "Bollinger", vote: 0, reason: "Price is inside the bands: normal range." },
  );

  const score = rules.reduce((sum, rule) => sum + rule.vote, 0);
  const verdict = score >= 2 ? "LEAN LONG" : score <= -2 ? "LEAN SHORT" : "NO CLEAR SIGNAL";
  return { rules, score, verdict };
}
