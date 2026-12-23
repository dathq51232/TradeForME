// "Phá trendline RSI thuận xu hướng": the RSI closes through one of its own trendlines (rsi-tools.js) on the side
// price already is of its EMA200. Of everything measured on RSI trendlines (first, second and later touches, small
// double tops and bottoms, breaks, retests) this was the only reading left standing after costs, and only from 2H up:
// see RSI_BREAK_STATS. It was found among dozens of variants, so it is watched, not counted as a proven edge.
import { atr, ema, rsiOf } from "./indicators.js";
import { trendlineBreaks } from "./rsi-tools.js";

/** The rule as measured. warmup: bars before the first signal, so the EMA has settled; horizon: bars a trade may run. */
export const RSI_BREAK_RULE = { rsiLength: 14, emaLength: 200, atrLength: 14, slAtr: 1.5, tpR: 2, warmup: 250, horizon: 200 };
/** Timeframes the signal is shown on. */
export const RSI_BREAK_TFS = ["4h", "1D"];

/**
 * The signals in `bars` (closed bars only: leave the forming one out), each read with nothing after its own bar and
 * followed to its target or stop. One trade at a time, as measured: a break while a trade is open is not a signal.
 * A bar that touches both levels counts as the stop. `opts.gate(time)`: the main trend (big-trend.js) at a bar, 1 / -1 / 0;
 * only breaks on its side are signals.
 * @returns {{ i: number, time: number, dir: 1|-1, touches: number, entry: number, stop: number, target: number,
 *   status: "open"|"tp"|"sl"|"time", r: number, end: number, endTime: number }[]} oldest first. r: the result in
 *   units of risk before costs (for an open trade, at the last close); end: the bar it ended on, or the last one
 */
export function rsiBreakSignals(bars, opts = {}) {
  const o = { ...RSI_BREAK_RULE, ...opts }, n = bars.length;
  if (n <= o.warmup) return [];
  const close = bars.map((b) => b.close), a = atr(bars, o.atrLength), e = ema(close, o.emaLength);
  const out = [];
  let busy = -1;
  for (const l of trendlineBreaks(rsiOf(close, o.rsiLength))) {
    const i = l.seen, dir = l.side === "res" ? 1 : -1;
    // a break that came before its line could be drawn (seen later than it happened) was never measured
    if (l.seen !== l.end || i < o.warmup || i <= busy || !(dir * (close[i] - e[i]) > 0) || !(a[i] > 0)) continue;
    if (o.gate && o.gate(bars[i].time) !== dir) continue;
    const entry = close[i], risk = o.slAtr * a[i], stop = entry - dir * risk, target = entry + dir * risk * o.tpR;
    let status = "open", end = n - 1, r = (dir * (close[n - 1] - entry)) / risk;
    for (let j = i + 1; j < n; j++) {
      const b = bars[j];
      if (dir > 0 ? b.low <= stop : b.high >= stop) {
        // a bar that opens past the stop fills there
        const fill = dir > 0 ? Math.min(b.open, stop) : Math.max(b.open, stop);
        status = "sl"; end = j; r = (dir * (fill - entry)) / risk; break;
      }
      if (dir > 0 ? b.high >= target : b.low <= target) { status = "tp"; end = j; r = o.tpR; break; }
      if (j === i + o.horizon) { status = "time"; end = j; r = (dir * (b.close - entry)) / risk; break; }
    }
    busy = status === "open" ? Infinity : end;
    out.push({ i, time: bars[i].time, dir, touches: l.touches, entry, stop, target, status, r, end, endTime: bars[end].time });
  }
  return out;
}

export { RSI_BREAK_STATS } from "./rsi-break-data.js";
