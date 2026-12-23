// GENERATED from packages/core/src/structure.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// Market structure: swing highs and lows, and the moment one of them is broken.
//   - a close under the last swing low makes a lower low: the structure is broken down ("gãy đáy");
//   - a close over the last swing high makes a higher high: broken up ("phá đỉnh").
// A break against the running structure is a change of character (CHoCH: the first sign of a reversal); a break with
// it continues the structure (BOS). No look-ahead: a swing only counts `depth` bars after it formed, when it is known.
//
// The RSI is read the same way (its own swing highs and lows, and their breaks) and set beside the candles: whether
// its structure points the same way, and whether a break came with momentum (RSI past 70 / 30 in its direction).
// What those readings are worth was measured walk-forward on real candles: see breakOutcomes and STRUCTURE_STATS.
import { atr as atrOf, rsiOf } from "./indicators.js";

export const STRUCTURE_LABEL = { "1": "Tăng", "-1": "Giảm", "0": "Chưa rõ" };

const finite = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Structure of any series given as three arrays (for an oscillator pass the same array three times). A swing high
 * beats the `depth` values before it and is not beaten by the `depth` after it, and becomes the level to watch on
 * the bar that confirms it; lows mirrored. Every bar only uses what was known on it, so a longer series gives the
 * same events for its earlier part.
 * @returns {{
 *   trend: (1 | -1 | 0)[],                                    the structure's direction after each bar
 *   events: { dir: 1 | -1, kind: "bos" | "choch", i: number, level: number, pivot: { i: number, price: number } }[],
 *   high: { i: number, price: number } | null, low: { i: number, price: number } | null,   the unbroken levels
 * }}
 */
export function seriesStructure(high, low, close, depth = 5) {
  const n = close.length;
  const trend = new Array(n).fill(0), events = [];
  let t = 0, hi = null, lo = null;
  for (let j = 0; j < n; j++) {
    const p = j - depth;
    if (p >= depth) {
      let isHi = finite(high[p]), isLo = finite(low[p]);
      for (let k = 1; k <= depth && (isHi || isLo); k++) {
        if (!(high[p - k] < high[p]) || !(high[p + k] <= high[p])) isHi = false;
        if (!(low[p - k] > low[p]) || !(low[p + k] >= low[p])) isLo = false;
      }
      if (isHi) hi = { i: p, price: high[p] };
      if (isLo) lo = { i: p, price: low[p] };
    }
    const c = close[j];
    if (lo && c < lo.price) {
      events.push({ dir: -1, kind: t === 1 ? "choch" : "bos", i: j, level: lo.price, pivot: lo });
      t = -1; lo = null;
    } else if (hi && c > hi.price) {
      events.push({ dir: 1, kind: t === -1 ? "choch" : "bos", i: j, level: hi.price, pivot: hi });
      t = 1; hi = null;
    }
    trend[j] = t;
  }
  return { trend, events, high: hi, low: lo };
}

/**
 * @param {{ time: number, open: number, high: number, low: number, close: number }[]} bars the last one may be the
 *   forming candle: its close is the current price, so a break shows as soon as price crosses the level
 * @param {{ depth?: number }} [opts] bars on each side that a swing must beat
 * @returns {{
 *   trend: 1 | -1 | 0,
 *   high: { i: number, time: number, price: number } | null,   the unbroken swing high (closing over it breaks up)
 *   low: { i: number, time: number, price: number } | null,    the unbroken swing low (closing under it breaks down)
 *   events: { dir: 1 | -1, kind: "bos" | "choch", i: number, time: number, level: number, pivot: { i: number, time: number, price: number } }[],
 * }}
 */
export function structureBreaks(bars, { depth = 5 } = {}) {
  const r = seriesStructure(bars.map((b) => b.high), bars.map((b) => b.low), bars.map((b) => b.close), depth);
  const lv = (x) => x && { ...x, time: bars[x.i].time };
  return {
    trend: bars.length ? r.trend[bars.length - 1] : 0, high: lv(r.high), low: lv(r.low),
    events: r.events.map((e) => ({ ...e, time: bars[e.i].time, pivot: lv(e.pivot) })),
  };
}

/** RSI past this in the break's direction (≤ 30 on a break down, ≥ 70 on a break up): the break came with momentum. */
export const RSI_STRONG = { up: 70, down: 30 };
const isStrong = (dir, v) => finite(v) && (dir < 0 ? v <= RSI_STRONG.down : v >= RSI_STRONG.up);

/**
 * Price structure and RSI structure of the same bars, bar for bar.
 * @returns {{
 *   price: ReturnType<typeof seriesStructure>, rsi: ReturnType<typeof seriesStructure>, values: number[],
 *   events: (ReturnType<typeof structureBreaks>["events"][number] & { rsi: { value: number, trend: 1 | -1 | 0, strong: boolean, diverge: boolean } })[],
 * }} events: the price breaks, each with the RSI on its bar: `trend` the RSI structure then, `strong` RSI past
 *   70 / 30 in the break's direction, `diverge` the RSI did not pass its own value at the broken swing (price made
 *   the lower low, the RSI did not)
 */
export function structureRead(bars, { depth = 5, rsiLength = 14 } = {}) {
  const close = bars.map((b) => b.close);
  const values = rsiOf(close, rsiLength);
  const price = seriesStructure(bars.map((b) => b.high), bars.map((b) => b.low), close, depth);
  const rsi = seriesStructure(values, values, values, depth);
  const events = price.events.map((e) => {
    const v = values[e.i], p = e.pivot.i;
    // the RSI's extreme within two bars of the broken swing: its value "at" that swing
    let at = values[p];
    for (let k = Math.max(0, p - 2); k <= Math.min(bars.length - 1, p + 2); k++) if (finite(values[k])) at = e.dir < 0 ? Math.min(at, values[k]) : Math.max(at, values[k]);
    return {
      ...e, time: bars[e.i].time, pivot: { ...e.pivot, time: bars[p].time },
      rsi: { value: v, trend: rsi.trend[e.i], strong: isStrong(e.dir, v), diverge: finite(v) && finite(at) ? (e.dir < 0 ? v >= at : v <= at) : false },
    };
  });
  return { price, rsi, values, events };
}

/**
 * Where the structure stands on the last bar: its direction, the two levels whose break would continue or turn it,
 * and the latest break with its age in bars (0: on the forming candle). `rsi`: the same for the RSI's own structure,
 * and whether it agrees with the candles.
 */
export function structureSummary(bars, opts = {}) {
  if (!bars.length) return null;
  const r = structureRead(bars, opts), n = bars.length;
  const lv = (x) => x && { ...x, time: bars[x.i].time };
  const e = r.events[r.events.length - 1] ?? null;
  const re = r.rsi.events[r.rsi.events.length - 1] ?? null;
  const trend = r.price.trend[n - 1], rt = r.rsi.trend[n - 1];
  return {
    trend, label: STRUCTURE_LABEL[String(trend)], high: lv(r.price.high), low: lv(r.price.low), close: bars[n - 1].close,
    last: e && { ...e, ago: n - 1 - e.i },
    breaks: r.events.length,
    rsi: {
      value: r.values[n - 1], trend: rt, label: STRUCTURE_LABEL[String(rt)],
      high: r.rsi.high && r.rsi.high.price, low: r.rsi.low && r.rsi.low.price,
      last: re && { dir: re.dir, kind: re.kind, level: re.level, time: bars[re.i].time, ago: n - 1 - re.i },
      /** null while either structure is still unknown */
      agree: trend && rt ? trend === rt : null,
    },
  };
}

/**
 * The break a newer price makes on a summary computed from older bars (another timeframe's bars are refreshed less
 * often than the price ticks): the level it crossed, or null while both levels hold. `strong` from the last RSI known.
 */
export function structureLive(summary, price) {
  if (!summary || !Number.isFinite(price)) return null;
  const hit = (dir, lv) => ({ dir, kind: summary.trend === -dir ? "choch" : "bos", level: lv.price, pivot: lv, strong: isStrong(dir, summary.rsi?.value) });
  if (summary.low && price < summary.low.price) return hit(-1, summary.low);
  if (summary.high && price > summary.high.price) return hit(1, summary.high);
  return null;
}

// ---------- what a break is worth: walk-forward measurement ----------

/**
 * Measured 2026-12-21 with scripts/structure-study.mjs on 983,169 real candles (gold, silver, WTI, Brent, BTC and ETH
 * perpetuals on Binance; 1m to 1D), 45,067 breaks, depth 5.
 *   follow: share of breaks after which price went a further 1.5 ATR the break's way before coming back 1.5 ATR;
 *           `coin` is what random entries got on the same bars. n: breaks measured.
 * What held for every setting tried (depth 3 / 5 / 8 / 13, barriers of 1, 1.5 and 3 ATR), in both halves of each
 * history and in 5-6 of the 6 markets:
 *   - a break on 30m and up is a little better than a coin (51-52.5%); on 1m-15m it is not (48-49%);
 *   - a break with the RSI past 70 / 30 in its direction (`strong`, 30m and up) follows through about 1.5 points more
 *     often, and the next break is the same way 52% of the time against 48.6% (`next`).
 * What did not hold: the direction of the RSI's own structure, and RSI divergence at the break (the RSI not passing
 * its value at the broken swing): each was better in some settings and worse in others, so neither tells a real
 * break from a false one. 1D has few breaks (two markets with a long enough history): read it loosely.
 */
export const STRUCTURE_STATS = {
  measured: "2026-12-23", candles: 984573, breaks: 45140, coin: 0.498,
  byTf: {
    "1m": { follow: 0.489, n: 10963 }, "5m": { follow: 0.484, n: 11328 }, "15m": { follow: 0.481, n: 9223 },
    "30m": { follow: 0.512, n: 6465 }, "1h": { follow: 0.521, n: 4953 }, "4h": { follow: 0.524, n: 1711 },
    "1D": { follow: 0.605, n: 210, few: true },
  },
  strong: { follow: 0.533, next: 0.521, n: 2791 },
  plain: { follow: 0.515, next: 0.486, n: 10548 },
};
/** A break on this timeframe followed through measurably more often than a coin. */
export const structureReliable = (tf) => {
  const s = STRUCTURE_STATS.byTf[tf];
  return !!s && s.follow > STRUCTURE_STATS.coin + 0.01;
};

/** Which side of a symmetric barrier `dist` from bar j's close is touched first: 1 with `dir`, 0 against (also when
 * one bar touches both: the worst case), null neither within `horizon` bars. */
function firstTouch(bars, j, dir, dist, horizon) {
  const c = bars[j].close, hit = c + dir * dist, fail = c - dir * dist, end = Math.min(bars.length, j + 1 + horizon);
  for (let i = j + 1; i < end; i++) {
    const b = bars[i];
    if (dir > 0 ? b.low <= fail : b.high >= fail) return 0;
    if (dir > 0 ? b.high >= hit : b.low <= hit) return 1;
  }
  return null;
}

/**
 * Every structure break of `bars` with what came after it, each break seen only with the bars up to its own:
 *   follow: price went a further `k` ATR in the break's direction before it came back `k` ATR (1 / 0, null: neither
 *           within `horizon` bars). A coin gets `base` on the same bars (measured on every 3rd bar, both directions).
 *   next:   the next break was in the same direction (1: the structure continued, 0: it turned; null: none yet).
 * @returns {{ rows: { i: number, time: number, dir: 1 | -1, kind: "bos" | "choch", follow: 0 | 1 | null, next: 0 | 1 | null,
 *   rsi: { value: number, trend: 1 | -1 | 0, strong: boolean, diverge: boolean } }[], base: { up: number | null, down: number | null } }}
 */
export function breakOutcomes(bars, { depth = 5, rsiLength = 14, k = 1.5, horizon = 100, warmup = 200 } = {}) {
  const atr = atrOf(bars, 14), n = bars.length;
  const { events } = structureRead(bars, { depth, rsiLength });
  const rows = [];
  events.forEach((e, q) => {
    if (e.i < warmup || !(atr[e.i] > 0)) return;
    const nx = events[q + 1];
    rows.push({
      i: e.i, time: e.time, dir: e.dir, kind: e.kind, rsi: e.rsi,
      follow: e.i < n - 1 - horizon ? firstTouch(bars, e.i, e.dir, k * atr[e.i], horizon) : null,
      next: nx ? (nx.dir === e.dir ? 1 : 0) : null,
    });
  });
  const tally = { 1: [0, 0], "-1": [0, 0] };
  for (let j = warmup; j < n - 1 - horizon; j += 3) for (const d of [1, -1]) {
    if (!(atr[j] > 0)) continue;
    const o = firstTouch(bars, j, d, k * atr[j], horizon);
    if (o != null) { tally[d][0] += o; tally[d][1]++; }
  }
  const rate = ([h, t]) => (t ? h / t : null);
  return { rows, base: { up: rate(tally[1]), down: rate(tally[-1]) } };
}
