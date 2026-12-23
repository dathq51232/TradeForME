// GENERATED from packages/core/src/signal-test.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// Walk-forward test of the automatic chart reading: how often its predictions come true.
//
// At each bar t the detector sees only bars[0..t] (what was on the chart then). Every prediction is taken the first
// time it appears, with two price levels fixed at that moment: `hit` (it came true) and `fail` (the reading was
// wrong). The bars after t decide which is reached first; neither within `horizon` bars = "open".
// Inside one bar that touches both, it counts as a miss (the worst case, as a trader could not know the order).
//
// Elliott readings tested:
//   wave4    (1)-(4) counted: wave 5 comes             hit = beyond the end of 3    fail = into wave 1's territory
//   top      (5) done, price closed beyond the 2-4 line: a correction comes
//                                                      hit = 38.2% retrace of 0-5  fail = beyond the end of 5
//   waveC    B done, price not past A yet: C comes     hit = beyond the end of A    fail = B beyond 138.2% of A
//   resume   A-B-C done: the trend resumes             hit = beyond the end of B    fail = beyond the end of C
// (topAfter24: false / cAfterB: false test the early calls instead: at the wave-5 pivot, while B still runs. On
// 15 000 bars of gold, oil, silver, BTC and ETH those early calls did no better than a coin; see summarize's edge.)
// Micro wedges (stage "broken"): hit = TP1, fail = stop. Chart patterns (breakout with a target): hit = target,
// fail = back beyond the breakout bar's opposite extreme.
// Reversal candles at the EMA (maRejections: engulfing / evening-morning star): hit = its 2R target, fail = its stop. Each carries
// its confluence checklist (trend, hiddenDiv, ema200, volume) so results can be filtered by any combination later.
// A prediction already settled when it is first read is not one. The count labels a C only once it is beyond A, so
// reading "C goes past A" off a labelled C predicted what had already happened; it is read at the end of B instead.
// signalTest also drops any reading whose close is already past either level (counted in `settled`).
// Also: how often the Elliott count repaints (a wave point already confirmed moves or disappears later).
// Every signal also has `r`: what it pays in units of its risk (|hit - close| / |fail - close| on a hit, -1 on a miss).
// Pure functions over bars { time, open, high, low, close }.
import { elliottWaves } from "./elliott.js";
import { chartPatterns, mainTrend, maRejections, microWedges } from "./patterns.js";

/** Which of the two levels the bars from `from` on reach first. dir 1: hit above, fail below; -1: the reverse. */
export function resolve(bars, from, { dir, hit, fail }, horizon = 200) {
  const end = Math.min(bars.length, from + horizon);
  for (let i = from; i < end; i++) {
    const b = bars[i];
    const reachedHit = dir > 0 ? b.high >= hit : b.low <= hit;
    const reachedFail = dir > 0 ? b.low <= fail : b.high >= fail;
    if (reachedFail) return { outcome: "miss", at: i };
    if (reachedHit) return { outcome: "hit", at: i };
  }
  return { outcome: end - from >= horizon ? "expired" : "open", at: null };
}

/**
 * The Elliott predictions in one count (see the table above), each with a key that stays the same while it holds.
 * One that has already come true in the count's own points is left out: nothing is left to predict.
 */
export function elliottPredictions(count, { topNeedsDivergence = false, topAfter24 = true, cAfterB = true } = {}) {
  if (!count) return [];
  const pts = count.points;
  const at = (label) => pts.findIndex((p) => p.label === label);
  const firm = (k) => k >= 0 && !pts[k].provisional;
  const key = (n) => pts.slice(0, n).map((p) => `${p.label}@${p.time}`).join(",");
  const dir = count.dir;
  const out = [];
  const i1 = at("(1)"), i3 = at("(3)"), i4 = at("(4)"), i5 = at("(5)"), iA = at("A"), iB = at("B"), iC = at("C");
  if (count.stage === "w4" && firm(i3)) {
    out.push({ kind: "wave4", key: `w4:${key(i3 + 1)}`, dir, hit: pts[i3].price, fail: pts[i1].price, label: "Sau sóng 4 có sóng 5" });
  }
  if ((count.stage === "w5" || count.stage === "A") && firm(i5) && (!topNeedsDivergence || count.divergence) && (!topAfter24 || count.endConfirmed)) {
    const span = pts[i5].price - pts[0].price;
    const hit = pts[i5].price - 0.382 * span;
    const done = iA >= 0 && (pts[iA].price - hit) * dir <= 0;
    if (!done) out.push({ kind: "top", key: `top:${key(i5 + 1)}`, dir: -dir, hit, fail: pts[i5].price, label: "Sóng 5 xong → điều chỉnh" });
  }
  // C itself is labelled only once it is beyond A, when there is nothing left to predict
  if (count.stage === "B" && (!cAfterB || firm(iB)) && firm(iA)) {
    // the wave before A ends where A starts: (5), or the top of a correction counted on its own
    const startA = pts[iA - 1];
    const d = pts[iA].price < startA.price ? -1 : 1;
    // B may run past the start of A up to bMax of A (an expanded flat); beyond that the count is wrong
    const lenA = Math.abs(pts[iA].price - startA.price);
    const fail = pts[iA].price - d * (count.bMax ?? 1.382) * lenA;
    out.push({ kind: "waveC", key: `C:${key(iA + 1)}`, dir: d, hit: pts[iA].price, fail, label: "B xong → C vượt A" });
  }
  if (count.stage === "C" && firm(iC) && iB >= 0) {
    const d = pts[iC].price < pts[iB].price ? 1 : -1;
    out.push({ kind: "resume", key: `R:${key(iC + 1)}`, dir: d, hit: pts[iB].price, fail: pts[iC].price, label: "Sau A-B-C xu hướng chạy tiếp" });
  }
  return out;
}

/** Confirmed (not provisional) wave points of a count, as "label@time". */
const confirmed = (count) => new Set((count?.points ?? []).filter((p) => !p.provisional && p.label).map((p) => `${p.label}@${p.time}`));

export const SIGNAL_KINDS = {
  wave4: "Elliott: sau sóng 4 có sóng 5",
  top: "Elliott: sóng 5 xong (đã phá đường 2-4) → điều chỉnh",
  waveC: "Elliott: B xong → sóng C vượt A",
  resume: "Elliott: sau A-B-C xu hướng chạy tiếp",
  wedge: "Nêm nhỏ đã phá: chạm TP1 trước SL",
  pattern: "Mô hình giá đã phá: chạm mục tiêu",
  upthrust: "Nến đảo chiều giảm tại EMA (Nhấn chìm / Sao Hôm, bán): chạm 2R trước SL",
  spring: "Nến đảo chiều tăng tại EMA (Nhấn chìm / Sao Mai, mua): chạm 2R trước SL",
};
export const CONFLUENCE_IDS = ["trend", "hiddenDiv", "ema200", "volume"];

/**
 * Walk forward over `bars` and test the readings.
 * @param {object} o
 * @param {("elliott"|"wedges"|"patterns"|"upthrust")[]} [o.detectors]
 * @param {number} [o.warmup] bars before the first reading
 * @param {number} [o.every] read every n bars (1 = every bar; larger is faster, a prediction is then seen later)
 * @param {number} [o.horizon] bars a prediction has to come true
 * @param {object} [o.elliott] options for elliottWaves (depth, minAtr, upOnly)
 * @param {number} [o.window] the detectors see at most this many bars back (like the chart, which loads about 1500);
 *   keeps a long test linear in its length. 0 = everything since the first bar
 * @param {{ period?: number, htfBars?: object[] }} [o.upthrust] EMA period (200) and the main-trend timeframe's bars
 * @param {(done: number) => void} [o.onProgress]
 * @returns {{ signals: object[], summary: Record<string, {n:number, hit:number, miss:number, open:number, rate:number|null, bars:number|null}>,
 *   repaints: number, repaintPer100: number|null, steps: number, settled: Record<string, number> }}
 *   settled: readings dropped by kind, because price was already past one of their levels
 */
export function signalTest(bars, { detectors = ["elliott", "wedges", "patterns"], warmup = 150, every = 1, horizon = 200, elliott = {}, predict = {}, window = 1500, upthrust = {}, onProgress } = {}) {
  const seen = new Set();
  const signals = [], settled = {};
  let prevFirm = null, repaints = 0, steps = 0, countedSteps = 0;
  const add = (t, p) => {
    if (seen.has(p.key)) return;
    seen.add(p.key);
    if ((p.hit - bars[t].close) * p.dir <= 0 || (bars[t].close - p.fail) * p.dir <= 0) { settled[p.kind] = (settled[p.kind] ?? 0) + 1; return; }
    const r = resolve(bars, t + 1, p, horizon);
    // what a coin would score: a random walk from the close reaches the nearer level first, in proportion
    const c = bars[t].close, dh = Math.abs(p.hit - c), df = Math.abs(p.fail - c);
    const base = dh + df > 0 ? df / (dh + df) : 0.5;
    const rr = r.outcome === "hit" ? (df > 0 ? dh / df : 0) : r.outcome === "miss" ? -1 : null;
    signals.push({ ...p, degree: p.degree, time: bars[t].time, i: t, close: c, base, r: rr, outcome: r.outcome, at: r.at, resolvedTime: r.at != null ? bars[r.at].time : null });
  };
  // the main trend is causal (closed higher-timeframe bars only): read once for the whole test
  const main = detectors.includes("upthrust") ? mainTrend(bars, upthrust.htfBars).state : null;
  for (let t = Math.max(warmup, 30); t < bars.length; t += every) {
    const from = window > 0 ? Math.max(0, t + 1 - window) : 0;
    const view = bars.slice(from, t + 1);
    steps++;
    if (detectors.includes("elliott")) {
      const c = elliottWaves(view, elliott);
      for (const p of elliottPredictions(c, predict)) add(t, { ...p, degree: c.degree });
      // repaint: a point that was confirmed at the last reading is gone now (moved or relabelled)
      const firm = confirmed(c);
      if (prevFirm && prevFirm.size) {
        countedSteps++;
        for (const k of prevFirm) if (!firm.has(k)) { repaints++; break; }
      }
      prevFirm = firm;
    }
    if (detectors.includes("wedges")) {
      for (const w of microWedges(view, { max: 3 })) {
        if (w.stage !== "broken" || w.entry == null || w.stop == null || w.tp1 == null) continue;
        add(t, { kind: "wedge", key: `wedge:${w.kind}:${w.start}`, dir: w.bias, hit: w.tp1, fail: w.stop, label: w.name });
      }
    }
    if (detectors.includes("patterns")) {
      for (const p of chartPatterns(view, { depth: elliott.depth ?? 5, max: 6 })) {
        if (p.target == null || (p.status !== "breakoutUp" && p.status !== "breakoutDown")) continue;
        const bi = view.findIndex((b) => b.time === p.end);
        if (bi < 0 || t - bi > every) continue; // only when the breakout is new: older ones were taken already or are stale
        const dir = p.status === "breakoutUp" ? 1 : -1;
        add(t, { kind: "pattern", key: `pat:${p.kind}:${p.start}`, dir, hit: p.target, fail: dir > 0 ? view[bi].low : view[bi].high, label: p.name });
      }
    }
    if (detectors.includes("upthrust")) {
      // only readings that confirm on the bars read this step (the walk sees each bar once)
      const since = bars[Math.max(0, t - every + 1)].time;
      const got = maRejections(view, { period: upthrust.period ?? 200, lookback: every + 10, max: 6, main: main.slice(from, t + 1) });
      for (const r of got) {
        if (r.stage !== "confirmed" || r.zone.end < since || r.entry == null) continue;
        const checks = Object.fromEntries(r.checks.map((c) => [c.id, c.ok]));
        add(t, { kind: r.bias < 0 ? "upthrust" : "spring", key: `ut:${r.kind}:${r.time}`, dir: r.bias, hit: r.target, fail: r.stop,
          label: r.name, score: r.score, checks, confluence: r.confluence });
      }
    }
    onProgress?.(t);
  }
  return { signals, summary: summarize(signals), repaints, repaintPer100: countedSteps ? (100 * repaints) / countedSteps : null, steps, settled };
}

/**
 * By kind: hit rate = hits / (hits + misses) (open and expired ones left out); `base` the rate a coin would get on
 * the same levels (see signalTest), so `edge` = rate - base is what the reading adds; `bars` the average wait for a hit;
 * `avgR` / `totalR` what the signals paid in units of their risk (open ones left out).
 */
export function summarize(signals) {
  const out = {};
  for (const s of signals) {
    const r = (out[s.kind] ??= { n: 0, hit: 0, miss: 0, open: 0, rate: null, base: null, edge: null, bars: null, avgR: null, totalR: 0, _bars: 0, _base: 0 });
    r.n++;
    if (s.outcome === "hit") { r.hit++; r._bars += s.at - s.i; } else if (s.outcome === "miss") r.miss++; else { r.open++; continue; }
    r._base += s.base ?? 0.5;
    r.totalR += s.r ?? (s.outcome === "miss" ? -1 : 0);
  }
  for (const r of Object.values(out)) {
    const done = r.hit + r.miss;
    r.rate = done ? r.hit / done : null;
    r.base = done ? r._base / done : null;
    r.edge = done ? r.rate - r.base : null;
    r.bars = r.hit ? r._bars / r.hit : null;
    r.avgR = done ? r.totalR / done : null;
    delete r._bars; delete r._base;
  }
  return out;
}
