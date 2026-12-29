// GENERATED from packages/core/src/phase.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// Market phase: up, down or sideways, read bar by bar with no look-ahead (a signal never moves once its bar closed).
//
//   Sideways  price is held in a box: the high and low of the bars since the box began, but no more than the
//             last `rangeLen` bars, so a long sideways tightens around where price is now.
//   Breakout  once the box is at least `minRange` bars old, a close beyond its top (bottom) by `breakAtr` ATR
//             starts an up (down) phase. That bar is the breakout signal.
//   Trend     the wave is followed by a stop that only ratchets with it, the tighter of:
//               structure: the last confirmed swing low (high) made inside the wave, and before there is one,
//                          `failAtr` ATR back inside the broken box, no deeper than its middle (a close there is a
//                          false breakout; a retest of the edge is not);
//               distance:  the wave's extreme less `trailAtr` ATR (the move gave back too much).
//   Wave end  a close through the stop, or `stall` bars without a new extreme (the wave ran out of strength),
//             ends the phase: back to sideways, in a new box from the wave's extreme to the low (high) since.
//
// A swing low (high) at bar j is confirmed `swing` bars later, when it is known, so nothing here repaints.
// Pure functions over bars { time (UTC seconds), open, high, low, close }. A reading aid, not trade advice.

export const PHASE_DEFAULTS = { swing: 5, atrLen: 14, breakAtr: 0.25, trailAtr: 3, stall: 20, minRange: 5, rangeLen: 30, failAtr: 1 };
export const PHASE_LABEL = { "1": "Tăng", "-1": "Giảm", "0": "Sideway" };
export const PHASE_COLOR = { "1": "#26a69a", "-1": "#ef5350", "0": "#9598a1" };
export const END_COLOR = "#f59e0b";
/** Why a wave was judged over. */
export const END_REASON = {
  structure: "gãy cấu trúc",
  distance: "lùi sâu khỏi đỉnh/đáy sóng",
  fakeout: "phá vỡ giả, quay lại hộp",
  stall: "hụt lực, không tạo đỉnh/đáy mới",
};

const N = NaN;
const finite = (v) => typeof v === "number" && Number.isFinite(v);

/** Wilder ATR as in Pine (first value the mean of the first n true ranges). */
function atrOf(bars, n) {
  const out = new Array(bars.length).fill(N);
  let sum = 0, prev = N;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], pc = i ? bars[i - 1].close : N;
    const tr = i ? Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)) : b.high - b.low;
    if (i < n) {
      sum += tr;
      if (i === n - 1) out[i] = prev = sum / n;
    } else out[i] = prev = (prev * (n - 1) + tr) / n;
  }
  return out;
}

/** Swing low (kind "L") or high ("H") at bar j, judged with `k` bars either side (ties on the right allowed). */
function isSwing(bars, j, k, kind) {
  if (j - k < 0 || j + k >= bars.length) return false;
  const v = kind === "L" ? bars[j].low : bars[j].high;
  for (let d = 1; d <= k; d++) {
    if (kind === "L" ? bars[j - d].low <= v || bars[j + d].low < v : bars[j - d].high >= v || bars[j + d].high > v) return false;
  }
  return true;
}

/**
 * The phase of every bar and the events that changed it.
 * state[i] 1 up, -1 down, 0 sideways (NaN until the ATR is ready); trail[i] the stop that ends the wave on the next
 * bar; boxHi/boxLo the sideways box after each bar; events in time order.
 */
export function marketPhase(bars, opts = {}) {
  const o = { ...PHASE_DEFAULTS, ...opts };
  const n = bars.length;
  const atr = atrOf(bars, o.atrLen);
  const state = new Array(n).fill(N), trail = new Array(n).fill(N);
  const boxHi = new Array(n).fill(N), boxLo = new Array(n).fill(N);
  const events = [], boxes = [];

  let phase = N;
  // sideways: the first bar the box may look back to, and the bar it started on (its age counts from here)
  let winFrom = 0, boxStart = 0;
  // trend: start bar, the wave's extreme and its bar, the box it broke, the structure level and the stop
  let start = 0, ext = N, extI = 0, broke = null, fail = N, struct = N, stop = N, stopWhy = "distance";

  /** High and low of the box over bars from..to (to included), no further back than rangeLen bars. */
  const edges = (to) => {
    let h = -Infinity, l = Infinity;
    for (let k = Math.max(winFrom, to - o.rangeLen + 1); k <= to; k++) { h = Math.max(h, bars[k].high); l = Math.min(l, bars[k].low); }
    return [h, l];
  };
  const keepBox = (i) => {
    const [h, l] = edges(i);
    boxHi[i] = h; boxLo[i] = l;
    state[i] = 0;
  };

  for (let i = 0; i < n; i++) {
    const b = bars[i], a = atr[i];
    if (!finite(a)) continue;
    if (!finite(phase)) {
      // the first bar with an ATR opens a box over what came before it
      phase = 0;
      winFrom = boxStart = 0;
      keepBox(i);
      continue;
    }

    if (phase === 0) {
      const [hi, lo] = edges(i - 1);
      const ready = i - boxStart >= o.minRange;
      const dir = ready && b.close > hi + o.breakAtr * a ? 1 : ready && b.close < lo - o.breakAtr * a ? -1 : 0;
      if (!dir) { keepBox(i); continue; }
      events.push({ type: dir > 0 ? "breakUp" : "breakDown", i, time: b.time, price: b.close, level: dir > 0 ? hi : lo, dir });
      boxes.push({ from: winFrom, to: i - 1, hi, lo });
      broke = { winFrom };
      phase = dir;
      start = i;
      ext = dir > 0 ? b.high : b.low;
      extI = i;
      fail = dir > 0 ? Math.max(hi - o.failAtr * a, (hi + lo) / 2) : Math.min(lo + o.failAtr * a, (hi + lo) / 2);
      struct = N;
      stop = N;
    } else {
      const up = phase > 0;
      if (up ? b.high > ext : b.low < ext) { ext = up ? b.high : b.low; extI = i; }
      const through = finite(stop) && (up ? b.close < stop : b.close > stop);
      const stalled = i - extI >= o.stall;
      if (through || stalled) {
        const why = through ? stopWhy : "stall";
        events.push({ type: up ? "endUp" : "endDown", i, time: b.time, price: b.close, level: through ? stop : ext, dir: phase, reason: why, wave: { from: start, to: extI, ext } });
        phase = 0;
        // a failed breakout goes back to the box it left; a finished wave starts a box at its extreme
        winFrom = why === "fakeout" && broke ? broke.winFrom : extI;
        boxStart = i;
        keepBox(i);
        continue;
      }
    }

    // still trending: a swing that has just been confirmed inside the wave becomes the structure level
    const up = phase > 0, j = i - o.swing;
    if (j >= start && isSwing(bars, j, o.swing, up ? "L" : "H")) {
      const v = up ? bars[j].low : bars[j].high;
      if (!finite(struct) || (up ? v > struct : v < struct)) struct = v;
    }
    const base = finite(struct) ? struct : fail;
    const dist = up ? ext - o.trailAtr * a : ext + o.trailAtr * a;
    const cand = up ? Math.max(base, dist) : Math.min(base, dist);
    if (!finite(stop) || (up ? cand > stop : cand < stop)) {
      stop = cand;
      stopWhy = cand === dist ? "distance" : finite(struct) ? "structure" : "fakeout";
    }
    state[i] = phase;
    trail[i] = stop;
  }
  if (phase === 0 && n) boxes.push({ from: winFrom, to: n - 1, hi: boxHi[n - 1], lo: boxLo[n - 1] });
  return { state, trail, boxHi, boxLo, atr, events, boxes };
}

/** Where the phase stands on the last bar: what it is, since when, and the level that would change it. */
export function phaseSummary(bars, opts = {}) {
  const r = marketPhase(bars, opts);
  const i = bars.length - 1;
  if (i < 0 || !finite(r.state[i])) return null;
  const s = r.state[i];
  let k = i;
  while (k > 0 && r.state[k - 1] === s) k--;
  const last = r.events[r.events.length - 1] ?? null;
  const box = s === 0 ? r.boxes[r.boxes.length - 1] : null;
  return {
    state: s,
    label: PHASE_LABEL[String(s)],
    since: bars[k].time,
    bars: i - k + 1,
    close: bars[i].close,
    stop: s === 0 ? null : r.trail[i],
    boxHi: box ? box.hi : null,
    boxLo: box ? box.lo : null,
    atr: r.atr[i],
    last,
  };
}

/** Short marker text for an event. */
export function eventText(e) {
  if (e.type === "breakUp") return "Phá vỡ ↑ · Tăng";
  if (e.type === "breakDown") return "Phá vỡ ↓ · Giảm";
  return `Hết sóng ${e.type === "endUp" ? "tăng" : "giảm"} → Sideway (${END_REASON[e.reason] ?? e.reason})`;
}

/**
 * The phases of a chart as spans to draw, oldest first, the last one still running (`live`):
 * start/end unix seconds (end = where the next span starts, or the close of the newest bar), high/low traded inside,
 * change from its first bar's open to its last close, and for a wave the stop on each bar that followed it.
 * @param step seconds per bar
 */
export function phaseSpans(bars, step, opts = {}) {
  const { state, trail } = marketPhase(bars, opts);
  const out = [];
  for (let i = 0; i < bars.length; i++) {
    const s = state[i], b = bars[i];
    if (!finite(s)) continue;
    let cur = out[out.length - 1];
    if (!cur || cur.state !== s) {
      if (cur) cur.end = b.time;
      cur = { state: s, start: b.time, end: b.time + step, live: false, bars: 0, high: -Infinity, low: Infinity, open: b.open, change: 0, stops: [] };
      out.push(cur);
    }
    cur.end = b.time + step;
    cur.bars++;
    cur.high = Math.max(cur.high, b.high);
    cur.low = Math.min(cur.low, b.low);
    cur.change = cur.open ? (b.close - cur.open) / cur.open : 0;
    if (s !== 0 && finite(trail[i])) cur.stops.push({ t: b.time, p: trail[i] });
  }
  if (out.length) out[out.length - 1].live = true;
  return out.map(({ open: _open, ...x }) => x);
}

/**
 * The phases of a bigger timeframe as they were known at the time, for a strip under a smaller chart: a bar's phase
 * counts from its close, not its open, and the bar still forming is left out, so the strip never shows a phase before
 * it could be read. The last segment has end null: it holds until a new bar closes.
 */
export function phaseStrip(bars, step, opts = {}) {
  const closed = bars.slice(0, -1);
  const { state } = marketPhase(closed, opts);
  const out = [];
  closed.forEach((b, i) => {
    const s = state[i], known = b.time + step;
    if (!finite(s) || out[out.length - 1]?.state === s) return;
    if (out.length) out[out.length - 1].end = known;
    out.push({ state: s, start: known, end: null });
  });
  return out;
}
