// GENERATED from packages/core/src/rsi-tools.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// RSI reading tools: trendlines drawn on the RSI the way a trader draws them, regular and hidden divergence
// between price and RSI (hội tụ / phân kỳ), small double tops and bottoms (M / W), and volume spikes. Pure functions over arrays and bars
// { time, open, high, low, close, volume }; no DOM, no network. A reading aid, not signals.

const finite = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Pivots of a series: a high beats the `left` values before it and is not beaten by the `right` values after it
 * (lows mirrored). Only pivots with `right` values after them are returned, so each is confirmed `right` bars later.
 * @returns {{ i: number, v: number, kind: "H"|"L" }[]} in order
 */
export function seriesPivots(values, left = 3, right = left) {
  const out = [];
  for (let i = left; i < values.length - right; i++) {
    const v = values[i];
    if (!finite(v)) continue;
    let hi = true, lo = true;
    for (let k = 1; k <= left && (hi || lo); k++) {
      const a = values[i - k];
      if (!finite(a)) { hi = lo = false; break; }
      if (a >= v) hi = false;
      if (a <= v) lo = false;
    }
    for (let k = 1; k <= right && (hi || lo); k++) {
      const a = values[i + k];
      if (!finite(a)) { hi = lo = false; break; }
      if (a > v) hi = false;
      if (a < v) lo = false;
    }
    if (hi) out.push({ i, v, kind: "H" });
    else if (lo) out.push({ i, v, kind: "L" });
  }
  return out;
}

/**
 * Trendlines on an oscillator (RSI): a resistance joins two pivot highs with every value between them under the
 * line, and runs on to the right until the RSI closes above it (a break) or for as long again as the two touches
 * span. Supports mirror that on the lows. Lines touching more pivots win; lines on the same side that overlap
 * most of their length keep only the best one.
 * @param {number[]} values the RSI
 * @param {{ depth?: number, minSpan?: number, maxSpan?: number, tol?: number, breakTol?: number, lookback?: number, max?: number, maxSlope?: number }} [opts]
 *   depth: pivot strength (bars each side); minSpan/maxSpan: bars between the first and last touch; tol: how close
 *   (RSI points) a value must come to count as a touch, and how far over the line it may poke; breakTol: how far
 *   past the line a value must close to break it; lookback: only lines whose last touch is this recent; max: lines per side; maxSlope: steepest line, in RSI
 *   points a bar (a trader's RSI trendline is gentle; a steep one is just two neighbouring swings)
 * @returns {{ side: "res"|"sup", i1: number, v1: number, i2: number, v2: number, end: number, broken: boolean,
 *   touches: number, at: (i: number) => number }[]} oldest first
 */
export function oscTrendlines(values, opts = {}) {
  const o = { ...TREND_DEFAULTS, ...opts }, t = values.length - 1;
  const cands = trendCandidates(values, o);
  return ["res", "sup"].flatMap((side) => linesAt(cands[side], t, o)).map(({ of: _of, ...l }) => l).sort((a, b) => a.i1 - b.i1);
}

/**
 * The breaks of those trendlines as they were seen at the time: at every bar, only with the values up to it. `seen`
 * is the bar whose close showed the break: the one that went through the line, or, when that came before the second
 * touch was known to be a pivot (`depth` bars later), the bar that made it one. Later values never move, add or
 * remove an earlier break, though the line itself may give way to a better one in oscTrendlines.
 * @param {number[]} values the RSI
 * @param {object} [opts] as in oscTrendlines
 * @returns {(ReturnType<typeof oscTrendlines>[number] & { seen: number })[]} in the order they were seen
 */
export function trendlineBreaks(values, opts = {}) {
  const o = { ...TREND_DEFAULTS, ...opts }, n = values.length;
  const cands = trendCandidates(values, o);
  const out = [];
  for (const side of ["res", "sup"]) {
    const byBar = new Map(); // bar -> lines whose break shows on it
    for (const c of cands[side]) {
      if (c.breakAt == null) continue;
      const seen = Math.max(c.breakAt, c.known);
      if (seen < n) byBar.set(seen, (byBar.get(seen) ?? new Set()).add(c));
    }
    for (const [seen, set] of byBar) {
      // one break a bar on each side: the line with the most touches
      const l = linesAt(cands[side], seen, o).find((x) => set.has(x.of));
      if (!l) continue;
      const { of: _of, ...line } = l;
      out.push({ ...line, seen });
    }
  }
  return out.sort((a, b) => a.seen - b.seen);
}

const TREND_DEFAULTS = { depth: 3, minSpan: 6, maxSpan: 90, tol: 1.5, breakTol: 1, lookback: 300, max: 6, maxSlope: 0.6 };

/** Every line through two pivots that nothing between them crosses, by side, the latest second touch first. Each
 * says when it is `known` (its second pivot confirmed) and where the values first close through it (`breakAt`). */
function trendCandidates(values, { depth, minSpan, maxSpan, tol, breakTol, maxSlope }) {
  const n = values.length;
  const piv = seriesPivots(values, depth, depth);
  const out = {};
  for (const side of ["res", "sup"]) {
    const s = side === "res" ? 1 : -1; // +1: values must stay under the line
    const pts = piv.filter((p) => p.kind === (side === "res" ? "H" : "L"));
    const cands = (out[side] = []);
    for (let b = pts.length - 1; b >= 1; b--) {
      const q = pts[b];
      for (let a = b - 1; a >= Math.max(0, b - 4); a--) {
        const p = pts[a];
        const span = q.i - p.i;
        if (span < minSpan) continue;
        if (span > maxSpan) break;
        const slope = (q.v - p.v) / span;
        if (Math.abs(slope) > maxSlope) continue;
        const at = (i) => p.v + slope * (i - p.i);
        let ok = true;
        for (let k = p.i + 1; k < q.i && ok; k++) if (finite(values[k]) && s * (values[k] - at(k)) > tol) ok = false;
        if (!ok) continue;
        let touches = 0;
        for (let m = a; m <= b; m++) if (Math.abs(pts[m].v - at(pts[m].i)) <= tol) touches++;
        // run on to the right until the oscillator closes through the line
        const limit = q.i + Math.max(span, 12);
        let breakAt = null;
        for (let k = q.i + 1; k <= Math.min(n - 1, limit); k++) {
          if (finite(values[k]) && s * (values[k] - at(k)) > breakTol) { breakAt = k; break; }
        }
        cands.push({ side, i1: p.i, v1: p.v, i2: q.i, v2: q.v, touches, at, known: q.i + depth, limit, breakAt });
      }
    }
  }
  return out;
}

/** The lines to draw at bar `t` out of one side's candidates, best first, using nothing after it. */
function linesAt(cands, t, { lookback, max }) {
  // the candidates run from the latest second touch to the earliest: skip to the first one known at `t`
  let lo = 0, hi = cands.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cands[m].known > t) lo = m + 1; else hi = m; }
  const live = [];
  for (let j = lo; j < cands.length && cands[j].i2 > t - lookback; j++) {
    const c = cands[j], broken = c.breakAt != null && c.breakAt <= t;
    const end = broken ? c.breakAt : Math.min(t, c.limit);
    if (Math.min(c.v1, c.at(end)) < 0 || Math.max(c.v1, c.at(end)) > 100) continue;
    live.push({ side: c.side, i1: c.i1, v1: c.v1, i2: c.i2, v2: c.v2, end, broken, touches: c.touches, at: c.at, of: c });
  }
  live.sort((x, y) => y.touches - x.touches || (y.i2 - y.i1) - (x.i2 - x.i1) || y.i2 - x.i2);
  const kept = [];
  for (const c of live) {
    const clash = kept.some((k) => {
      const from = Math.max(k.i1, c.i1), to = Math.min(k.end, c.end);
      return to - from > 0.4 * Math.min(k.end - k.i1, c.end - c.i1);
    });
    if (!clash) kept.push(c);
    if (kept.length >= max) break;
  }
  return kept;
}

/**
 * Small double tops (M) and double bottoms (W) on an oscillator: it runs at least `leg` points into a high, comes
 * back to about the same level (`tol`) within `maxGap` values, and then closes under the dip between the two and at
 * least `turn` points off the second high. That close is `confirmed`: nothing after it moves or removes the pattern.
 * A close more than 1 point past the two highs first, or `wait` values without a turn, and there is none.
 * The dip itself may be small: what tells an M from noise is the run before it and the turn after it.
 * @param {number[]} values the RSI
 * @param {{ minGap?: number, maxGap?: number, tol?: number, back?: number, leg?: number, turn?: number, wait?: number }} [opts]
 *   back: the values before the first high it must top, and within which the run into it is measured
 * @returns {{ kind: "M"|"W", i1: number, v1: number, i2: number, v2: number, neck: number, confirmed: number }[]}
 *   in the order they were confirmed; on each side a pattern starts after the one before it was confirmed
 */
export function doublePatterns(values, opts = {}) {
  const { minGap = 2, maxGap = 12, tol = 6, back = 10, leg = 8, turn = 4, wait = 10 } = opts;
  const piv = seriesPivots(values, 1, 1);
  const out = [];
  for (const kind of ["M", "W"]) {
    const s = kind === "M" ? 1 : -1; // W: the same on the values turned upside down
    const pts = piv.filter((p) => p.kind === (s > 0 ? "H" : "L"));
    const found = [];
    for (let a = 0; a < pts.length; a++) {
      const p = pts[a];
      if (p.i < back) continue;
      let hi = -Infinity, lo = Infinity;
      for (let k = p.i - back; k < p.i; k++) { hi = Math.max(hi, s * values[k]); lo = Math.min(lo, s * values[k]); }
      if (!(hi <= s * p.v && s * p.v - lo >= leg)) continue;
      for (let b = a + 1; b < pts.length && pts[b].i - p.i <= maxGap; b++) {
        const q = pts[b];
        const top = Math.max(s * p.v, s * q.v);
        let dip = Infinity, over = false;
        for (let k = p.i + 1; k < q.i; k++) { dip = Math.min(dip, s * values[k]); if (s * values[k] > top) over = true; }
        if (over || q.i - p.i < minGap || Math.abs(p.v - q.v) > tol) continue;
        const under = Math.min(dip, s * q.v - turn);
        for (let k = q.i + 1; k <= Math.min(values.length - 1, q.i + wait); k++) {
          if (!finite(values[k]) || s * values[k] > top + 1) break;
          if (s * values[k] < under) { found.push({ kind, i1: p.i, v1: p.v, i2: q.i, v2: q.v, neck: s * dip, confirmed: k }); break; }
        }
      }
    }
    // several pairs can turn on the same bar: the two highs closest in level stand for them
    found.sort((x, y) => x.confirmed - y.confirmed || Math.abs(x.v1 - x.v2) - Math.abs(y.v1 - y.v2) || x.i1 - y.i1);
    let last = -1;
    for (const f of found) if (f.i1 > last) { out.push(f); last = f.confirmed; }
  }
  return out.sort((x, y) => x.confirmed - y.confirmed);
}

export const DIVERGENCE_NAMES = {
  bull: "Hội tụ",            // price lower low, RSI higher low
  bear: "Phân kỳ",           // price higher high, RSI lower high
  hiddenBull: "Hội tụ ẩn",   // price higher low, RSI lower low (uptrend continuation)
  hiddenBear: "Phân kỳ ẩn",  // price lower high, RSI higher high (downtrend continuation)
};

/**
 * Divergence between price and an oscillator, on consecutive oscillator pivots (`left` bars before, `right` after,
 * so each is known `right` bars later) between `minGap` and `maxGap` bars apart. Price is the bar's low at pivot
 * lows and its high at pivot highs.
 * @returns {{ kind: "bull"|"bear"|"hiddenBull"|"hiddenBear", name: string, i1: number, i2: number, p1: number, p2: number,
 *   r1: number, r2: number, confirmed: number }[]} oldest first
 */
export function divergences(bars, values, opts = {}) {
  const { left = 5, right = 5, minGap = 5, maxGap = 60, hidden = true, minDiff = 1 } = opts;
  const piv = seriesPivots(values, left, right);
  const out = [];
  for (const kind of ["L", "H"]) {
    const pts = piv.filter((p) => p.kind === kind);
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      const gap = b.i - a.i;
      if (gap < minGap || gap > maxGap) continue;
      const pa = kind === "L" ? bars[a.i].low : bars[a.i].high;
      const pb = kind === "L" ? bars[b.i].low : bars[b.i].high;
      const dr = b.v - a.v;
      if (Math.abs(dr) < minDiff) continue;
      let type = null;
      if (kind === "L") {
        if (pb < pa && dr > 0) type = "bull";
        else if (hidden && pb > pa && dr < 0) type = "hiddenBull";
      } else {
        if (pb > pa && dr < 0) type = "bear";
        else if (hidden && pb < pa && dr > 0) type = "hiddenBear";
      }
      if (type) out.push({ kind: type, name: DIVERGENCE_NAMES[type], i1: a.i, i2: b.i, p1: pa, p2: pb, r1: a.v, r2: b.v, confirmed: b.i + right });
    }
  }
  return out.sort((x, y) => x.i2 - y.i2);
}

/**
 * Bars whose volume is at least `mult` times the average of the `length` bars before them.
 * @returns {{ i: number, ratio: number, up: boolean }[]} up: the bar closed above its open (buying came in)
 */
export function volumeSpikes(bars, { length = 20, mult = 2.5 } = {}) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i >= length) {
      const avg = sum / length;
      const v = bars[i].volume;
      if (avg > 0 && finite(v) && v >= mult * avg) out.push({ i, ratio: v / avg, up: bars[i].close >= bars[i].open });
      sum -= bars[i - length].volume || 0;
    }
    sum += bars[i].volume || 0;
  }
  return out;
}

/**
 * Lays straight segments into a few series of one value per bar (NaN elsewhere), so each can be drawn as a line
 * series: segments that overlap in time go to different series, and two in the same series keep a gap between them.
 * Segments beyond `slots` series are dropped (the oldest first, as segments come oldest first).
 * @param {{ i1: number, v1: number, i2: number, v2: number }[]} segs drawn from (i1, v1) to (i2, v2)
 * @returns {number[][]} `slots` arrays of length `n`
 */
export function layoutSegments(segs, n, slots) {
  const out = Array.from({ length: slots }, () => new Array(n).fill(NaN));
  // newest first, so the lines that matter now are the ones kept when there are too many
  for (const s of [...segs].sort((a, b) => b.i2 - a.i2)) {
    const lo = Math.max(0, Math.min(s.i1, s.i2)), hi = Math.min(n - 1, Math.max(s.i1, s.i2));
    const slot = out.findIndex((arr) => {
      for (let i = Math.max(0, lo - 1); i <= Math.min(n - 1, hi + 1); i++) if (finite(arr[i])) return false;
      return true;
    });
    if (slot < 0) continue;
    const slope = s.i2 === s.i1 ? 0 : (s.v2 - s.v1) / (s.i2 - s.i1);
    for (let i = lo; i <= hi; i++) out[slot][i] = s.v1 + slope * (i - s.i1);
  }
  return out;
}
