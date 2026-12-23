// GENERATED from packages/core/src/big-trend.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// The main trend every signal has to follow: H4 and D1 pointing the same way, and the week not against them.
//   H4, D1  trendSeries (EMA50 against EMA200, the close against EMA200, two closes to flip)
//   W       the weekly close against its EMA50 (few markets have the 200 weeks an EMA200 needs)
// Anything else is no trend (0): stand aside, no signal either way. Only candles already closed when the signal's own
// candle closes are read, so a signal keeps its verdict and none is judged with later prices.
// Pure functions over bars { time (UTC seconds), open, high, low, close }.
import { ema } from "./indicators.js";
import { trendSeries } from "./trend.js";

export const BIG_FRAMES = [
  { key: "h4", tf: "4h", label: "H4", seconds: 14400, bars: 1000 },
  { key: "d1", tf: "1D", label: "D1", seconds: 86400, bars: 1000 },
  { key: "w", tf: "1W", label: "W", seconds: 604800, bars: 520 },
];
/** Weeks before the weekly EMA50 says anything; a younger market's week is neutral. */
const WEEKS = 75;

/**
 * What the rule did to the signals (the kinds of signal-stats.js, 15m to 4H, gold, silver, oil, BTC and ETH, 2019-2026):
 * n signals and r, their mean result in units of risk before costs.
 */
export const BIG_TREND_STATS = {
  measured: "2026-12-23", all: { n: 492384, r: -0.011 },
  with: { n: 123207, r: 0.024 }, against: { n: 114854, r: -0.032 }, aside: { n: 254323, r: -0.018 },
};

const trendStates = (bars) => trendSeries(bars).state.map((s) => (s === "up" ? 1 : s === "down" ? -1 : 0));
function weekStates(bars) {
  const e = ema(bars.map((b) => b.close), 50);
  return bars.map((b, i) => (i < WEEKS || !Number.isFinite(e[i]) ? 0 : Math.sign(b.close - e[i])));
}

/**
 * @param {{ h4: object[], d1: object[], w: object[] }} frames bars of each timeframe, oldest first
 * @param {number} readAt when they were loaded (UTC seconds): a candle still forming then is left out
 * @returns {{ at: (time: number, tfSeconds: number) => { h4: number, d1: number, w: number, dir: 1|-1|0 },
 *   gate: (tfSeconds: number) => (time: number) => 1|-1|0, now: (tfSeconds: number) => { h4: number, d1: number, w: number, dir: 1|-1|0 } }}
 *   at: the trend when the candle that opened at `time` closed; gate: its `dir` alone, as the signals take
 *   it; now: as of the newest closed candles. A timeframe
 *   smaller than the signal's own is not asked (a 1D signal follows D1 and W, a weekly one W).
 */
export function bigTrend(frames, readAt) {
  const read = {};
  for (const { key, seconds } of BIG_FRAMES) {
    const bars = (frames[key] ?? []).filter((b) => b.time + seconds <= readAt);
    read[key] = { bars, seconds, state: key === "w" ? weekStates(bars) : trendStates(bars) };
  }
  const stateAt = ({ bars, seconds, state }, end) => {
    let lo = 0, hi = bars.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (bars[m].time + seconds <= end) { k = m; lo = m + 1; } else hi = m - 1;
    }
    return k < 0 ? 0 : state[k];
  };
  const judge = (end, tfSeconds) => {
    const h4 = stateAt(read.h4, end), d1 = stateAt(read.d1, end), w = stateAt(read.w, end);
    let dir;
    if (tfSeconds > 86400) dir = w;
    else {
      dir = tfSeconds > 14400 || h4 === d1 ? d1 : 0;
      if (dir && w === -dir) dir = 0;
    }
    return { h4, d1, w, dir };
  };
  const at = (time, tfSeconds) => judge(time + tfSeconds, tfSeconds);
  return { at, gate: (tfSeconds) => (time) => at(time, tfSeconds).dir, now: (tfSeconds) => judge(readAt, tfSeconds) };
}
