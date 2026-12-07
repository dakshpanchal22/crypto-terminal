// Indicator maths in plain TypeScript. Each function takes an array of closing
// prices and returns an array of the same length (NaN where there is not enough data yet).

export function sma(values: number[], period: number): number[] {
  return values.map((_, i) => {
    if (i + 1 < period) return NaN;
    let sum = 0;
    for (let j = i + 1 - period; j <= i; j++) sum += values[j];
    return sum / period;
  });
}

/** Exponential moving average: recent prices count more than old ones. */
export function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = NaN;
  values.forEach((v, i) => {
    prev = i === 0 ? v : v * k + prev * (1 - k);
    out.push(i + 1 < period ? NaN : prev);
  });
  return out;
}

/** RSI (Wilder). Below 30 = "oversold", above 70 = "overbought". */
export function rsi(values: number[], period = 14): number[] {
  const out: number[] = values.map(() => NaN);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** MACD = fast EMA - slow EMA. The "signal" line is an EMA of MACD. */
export function macd(values: number[], fast = 12, slow = 26, signalPeriod = 9) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => f[i] - s[i]);
  const valid = line.map((v) => (Number.isNaN(v) ? 0 : v));
  const sig = ema(valid, signalPeriod).map((v, i) => (Number.isNaN(line[i]) ? NaN : v));
  const hist = line.map((v, i) => v - sig[i]);
  return { line, signal: sig, hist };
}

/** Bollinger Bands: moving average +/- 2 standard deviations. */
export function bollinger(values: number[], period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper: number[] = [];
  const lower: number[] = [];
  values.forEach((_, i) => {
    if (Number.isNaN(mid[i])) {
      upper.push(NaN);
      lower.push(NaN);
      return;
    }
    let sq = 0;
    for (let j = i + 1 - period; j <= i; j++) sq += (values[j] - mid[i]) ** 2;
    const sd = Math.sqrt(sq / period);
    upper.push(mid[i] + mult * sd);
    lower.push(mid[i] - mult * sd);
  });
  return { mid, upper, lower };
}
