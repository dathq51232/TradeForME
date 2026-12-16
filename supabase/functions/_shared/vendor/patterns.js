// GENERATED from packages/core/src/patterns.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// Automatic chart reading: swing pivots, chart patterns (triangles, wedges, broadening, double tops/bottoms,
// head and shoulders), candlestick patterns, key levels from candle closes, and forex trading sessions.
// Pure functions over bars { time (UTC seconds), open, high, low, close, volume }; no DOM, no network.
// The rules are this project's own, written from the textbook descriptions of each pattern. Results are a
// reading aid, not signals.
import { atr as atrOf, ema as emaOf, periodKey, rsiOf } from "./indicators.js";
import { trendSeries } from "./trend.js";

const finite = (v) => typeof v === "number" && Number.isFinite(v);

/** ATR(14) per bar, falling back to the average range where ATR is not ready yet. */
function atrSeries(bars) {
  const a = atrOf(bars, 14);
  let sum = 0;
  return bars.map((b, i) => {
    sum += b.high - b.low;
    return finite(a[i]) && a[i] > 0 ? a[i] : sum / (i + 1) || 1e-9;
  });
}

// ---------- swing pivots ----------

/**
 * Swing highs and lows: a high beats the `depth` bars before it and is not beaten by the `depth` bars after it
 * (lows mirrored). Consecutive pivots of the same kind keep only the more extreme one, so the list alternates.
 * @returns {{ i: number, time: number, price: number, kind: "H" | "L" }[]}
 */
export function swingPivots(bars, depth = 5) {
  const raw = [];
  for (let i = depth; i < bars.length - depth; i++) {
    let hi = true, lo = true;
    for (let k = 1; k <= depth && (hi || lo); k++) {
      if (bars[i - k].high >= bars[i].high || bars[i + k].high > bars[i].high) hi = false;
      if (bars[i - k].low <= bars[i].low || bars[i + k].low < bars[i].low) lo = false;
    }
    if (hi) raw.push({ i, time: bars[i].time, price: bars[i].high, kind: "H" });
    if (lo) raw.push({ i, time: bars[i].time, price: bars[i].low, kind: "L" });
  }
  const out = [];
  for (const p of raw) {
    const last = out[out.length - 1];
    if (last && last.kind === p.kind) {
      if ((p.kind === "H" && p.price > last.price) || (p.kind === "L" && p.price < last.price)) out[out.length - 1] = p;
    } else out.push(p);
  }
  return out;
}

// ---------- chart patterns ----------

export const CHART_PATTERN_NAMES = {
  ascTriangle: "Tam giác tăng",
  descTriangle: "Tam giác giảm",
  symTriangle: "Tam giác cân",
  broadening: "Tam giác mở rộng (tam giác ngược)",
  risingWedge: "Nêm tăng",
  fallingWedge: "Nêm giảm",
  doubleTop: "Hai đỉnh",
  doubleBottom: "Hai đáy",
  headShoulders: "Vai đầu vai",
  invHeadShoulders: "Vai đầu vai ngược",
};

const line = (a, b) => ({ a: { t: a.time, p: a.price }, b: { t: b.time, p: b.price } });
/** Price of the line through pivots a and b at bar index i (lines are straight in bar-index space). */
const at = (a, b, i) => a.price + ((b.price - a.price) * (i - a.i)) / (b.i - a.i || 1);
const pt = (bars, i, p) => ({ t: bars[i].time, p });

/** Does every bar between i0 and i1 stay inside the two lines (a few wicks may poke out)? */
function contained(bars, i0, i1, upper, lower, tol) {
  let out = 0;
  for (let i = i0; i <= i1; i++) {
    if (bars[i].high > at(upper[0], upper[1], i) + tol || bars[i].low < at(lower[0], lower[1], i) - tol) out++;
  }
  return out <= Math.max(1, Math.floor((i1 - i0 + 1) * 0.08));
}

/** The highs (or lows) of a window lie on the line through the first and last of them. */
function onLine(points, tol) {
  const a = points[0], b = points[points.length - 1];
  return points.every((p) => Math.abs(p.price - at(a, b, p.i)) <= tol);
}

/** Triangles, wedges and the broadening triangle from a window of alternating pivots. */
function convergence(bars, atr, win) {
  const highs = win.filter((p) => p.kind === "H"), lows = win.filter((p) => p.kind === "L");
  if (highs.length < 2 || lows.length < 2) return null;
  const i0 = win[0].i, i1 = win[win.length - 1].i, span = i1 - i0;
  const a = atr[i1], tol = 0.35 * a;
  if (span < 10 || !onLine(highs, tol) || !onLine(lows, tol)) return null;
  const U = [highs[0], highs[highs.length - 1]], L = [lows[0], lows[lows.length - 1]];
  const wStart = at(U[0], U[1], i0) - at(L[0], L[1], i0), wEnd = at(U[0], U[1], i1) - at(L[0], L[1], i1);
  if (wStart <= 0 || wEnd <= 0) return null;
  const du = (at(U[0], U[1], i1) - at(U[0], U[1], i0)) / a, dl = (at(L[0], L[1], i1) - at(L[0], L[1], i0)) / a;
  const flat = (d) => Math.abs(d) < 0.8, up = (d) => d >= 0.8, down = (d) => d <= -0.8;
  let kind = null;
  if (wEnd < wStart * 0.8) {
    if (flat(du) && up(dl)) kind = "ascTriangle";
    else if (down(du) && flat(dl)) kind = "descTriangle";
    else if (down(du) && up(dl)) kind = "symTriangle";
    else if (up(du) && up(dl)) kind = "risingWedge";
    else if (down(du) && down(dl)) kind = "fallingWedge";
  } else if (wEnd > wStart * 1.25 && up(du) && down(dl)) kind = "broadening";
  if (!kind || !contained(bars, i0, i1, U, L, tol)) return null;

  // breakout: the first close beyond a line after the last pivot, within as many bars as the pattern took
  const limit = Math.min(bars.length - 1, i1 + span);
  let status = "forming", end = limit, target = null;
  for (let i = i1 + 1; i <= limit; i++) {
    const u = at(U[0], U[1], i), l = at(L[0], L[1], i);
    if (u - l <= 0) { end = i; status = "expired"; break; }   // lines met without a breakout
    if (bars[i].close > u + 0.1 * atr[i]) { status = "breakoutUp"; end = i; target = bars[i].close + wStart; break; }
    if (bars[i].close < l - 0.1 * atr[i]) { status = "breakoutDown"; end = i; target = bars[i].close - wStart; break; }
  }
  if (status === "forming" && limit < bars.length - 1) status = "expired";
  const bias = { ascTriangle: 1, fallingWedge: 1, descTriangle: -1, risingWedge: -1, symTriangle: 0, broadening: 0 }[kind];
  return {
    kind, bias, status, start: bars[i0].time, end: bars[end].time, target,
    lines: [
      { role: "upper", a: pt(bars, i0, at(U[0], U[1], i0)), b: pt(bars, end, at(U[0], U[1], end)) },
      { role: "lower", a: pt(bars, i0, at(L[0], L[1], i0)), b: pt(bars, end, at(L[0], L[1], end)) },
    ],
    label: pt(bars, i0, at(U[0], U[1], i0)),
    pivots: win.length,
  };
}

/** Double top (dir 1) or double bottom (dir -1) from pivots X1, Y, X2. */
function double(bars, atr, [x1, y, x2], dir) {
  const a = atr[x2.i];
  if (dir * (x1.price - y.price) <= 0 || Math.abs(x1.price - x2.price) > 0.6 * a) return null;
  const peak = dir > 0 ? Math.max(x1.price, x2.price) : Math.min(x1.price, x2.price);
  const shallower = dir > 0 ? Math.min(x1.price, x2.price) : Math.max(x1.price, x2.price);
  const height = dir * (shallower - y.price);
  if (height < 2 * a || x2.i - x1.i < 8) return null;
  const span = x2.i - x1.i, limit = Math.min(bars.length - 1, x2.i + span);
  let status = "forming", end = limit, target = null;
  for (let i = x2.i + 1; i <= limit; i++) {
    if (dir * (bars[i].close - peak) > 0.3 * atr[i]) return null;   // went on to a new extreme: no pattern
    if (dir * (y.price - bars[i].close) > 0.1 * atr[i]) { status = dir > 0 ? "breakoutDown" : "breakoutUp"; end = i; target = y.price - dir * height; break; }
  }
  if (status === "forming" && limit < bars.length - 1) status = "expired";
  return {
    kind: dir > 0 ? "doubleTop" : "doubleBottom", bias: -dir, status, start: x1.time, end: bars[end].time, target,
    lines: [
      { role: "path", ...line(x1, y) }, { role: "path", ...line(y, x2) },
      { role: "neck", a: { t: x1.time, p: y.price }, b: { t: bars[end].time, p: y.price } },
    ],
    label: { t: x1.time, p: x1.price },
    pivots: 3,
  };
}

/** Head and shoulders (dir 1) or inverse (dir -1) from pivots S1, N1, H, N2, S2. */
function headShoulders(bars, atr, [s1, n1, h, n2, s2], dir) {
  const a = atr[s2.i];
  if (dir * (h.price - s1.price) < 0.5 * a || dir * (h.price - s2.price) < 0.5 * a) return null;
  if (Math.abs(s1.price - s2.price) > 1.2 * a) return null;
  if (dir * (s1.price - n1.price) <= 0 || dir * (s2.price - n2.price) <= 0) return null;
  const neckAt = (i) => at(n1, n2, i);
  const height = dir * (h.price - neckAt(h.i));
  if (height < 2 * a || s2.i - s1.i < 12) return null;
  const span = s2.i - s1.i, limit = Math.min(bars.length - 1, s2.i + Math.ceil(span / 2));
  let status = "forming", end = limit, target = null;
  for (let i = s2.i + 1; i <= limit; i++) {
    if (dir * (bars[i].close - h.price) > 0) return null;   // beyond the head: no pattern
    if (dir * (neckAt(i) - bars[i].close) > 0.1 * atr[i]) { status = dir > 0 ? "breakoutDown" : "breakoutUp"; end = i; target = neckAt(i) - dir * height; break; }
  }
  if (status === "forming" && limit < bars.length - 1) status = "expired";
  return {
    kind: dir > 0 ? "headShoulders" : "invHeadShoulders", bias: -dir, status, start: s1.time, end: bars[end].time, target,
    lines: [
      { role: "path", ...line(s1, n1) }, { role: "path", ...line(n1, h) }, { role: "path", ...line(h, n2) }, { role: "path", ...line(n2, s2) },
      { role: "neck", a: pt(bars, s1.i, neckAt(s1.i)), b: pt(bars, end, neckAt(end)) },
    ],
    label: { t: h.time, p: h.price },
    pivots: 5,
  };
}

/**
 * Chart patterns on the pivots of `bars`, newest first. Patterns do not share pivots; a pattern found on more
 * pivots wins over a smaller one ending at the same place.
 * @param {{ depth?: number, max?: number }} [opts] depth: pivot strength (bars each side); max: how many to return.
 * @returns {{ kind: string, name: string, bias: -1|0|1, status: "forming"|"breakoutUp"|"breakoutDown"|"expired",
 *   start: number, end: number, target: number|null, lines: { role: string, a: {t:number,p:number}, b: {t:number,p:number} }[],
 *   label: {t:number,p:number} }[]}
 */
export function chartPatterns(bars, { depth = 5, max = 8 } = {}) {
  if (bars.length < depth * 4 + 10) return [];
  const atr = atrSeries(bars);
  const piv = swingPivots(bars, depth);
  const found = [];
  let e = piv.length - 1;
  while (e >= 2 && found.length < max) {
    let best = null;
    // triangles and wedges need five touches (three on one line, two on the other)
    for (const n of [6, 5]) {
      if (e - n + 1 < 0) continue;
      const r = convergence(bars, atr, piv.slice(e - n + 1, e + 1));
      if (r) { best = r; break; }
    }
    if (!best && e >= 4) {
      const w = piv.slice(e - 4, e + 1);
      best = headShoulders(bars, atr, w, w[0].kind === "H" ? 1 : -1);
    }
    if (!best) {
      const w = piv.slice(e - 2, e + 1);
      best = double(bars, atr, w, w[0].kind === "H" ? 1 : -1);
    }
    if (best) { found.push({ ...best, name: CHART_PATTERN_NAMES[best.kind] }); e -= best.pivots; }
    else e -= 1;
  }
  return found.map(({ pivots: _p, ...r }) => r);
}

// ---------- small continuation wedges (nêm nhỏ tiếp diễn) ----------

export const MICRO_WEDGE_NAMES = { microWedgeDown: "Nêm nhỏ giảm (tiếp diễn)", microWedgeUp: "Nêm nhỏ tăng (tiếp diễn)" };

/**
 * Small continuation wedge after a sharp leg: price drops hard (an impulse of at least `impulseAtr` ATR within
 * `maxImpulseBars` bars), then pulls back in a narrowing wedge (lows rising, often faster and faster; highs flat,
 * falling, or rising more slowly) and usually breaks out the way the impulse went. Mirrored for a sharp rise.
 * The support is the lower convex hull of the lows since the impulse low (up to 2 bars ago), so it bends with a
 * curving, accelerating support the way a trader draws it and is drawn as that curve; its newest segment (at least
 * `minEdge` bars long, at most 0.6 ATR a bar) is the line that must hold. The resistance is the newest segment of
 * the highs' upper hull. A 0–100 score comes from the context that tends to come before the break:
 *   +25 the top of the wedge sits on a key level or the EMA21 (within 0.3 ATR)
 *   +20 volume in the wedge under 70% of the impulse's
 *   +15 the range is shrinking (mean range of 5 bars / 20 bars < 0.8)
 *   +15 the support is steeper than the resistance
 *   +10 RSI pulled back only to 40–60 (mirrored for the bullish wedge)
 *   +15 at most 5 bars left to the apex
 * stage: "forming" → "ready" (score ≥ readyScore and ≥ 60% of the way to the apex, not broken yet) → "broken"
 * (a close `breakAtr` ATR beyond the support), or "failed" (a close beyond the resistance) / "expired" (past the apex).
 * A reading aid, not a signal.
 * @param {{ depth?: number, lookback?: number, impulseAtr?: number, maxImpulseBars?: number, readyScore?: number,
 *   max?: number, levels?: number[], minEdge?: number, breakAtr?: number }} [opts] depth: pivot strength for the impulse
 *   low; levels: key-level prices (default: closeLevels of the bars); minEdge: shortest line segment in bars (3);
 *   breakAtr: how far past the support a close must be to count as a break (0.25 ATR)
 * @returns {{ kind: "microWedgeDown"|"microWedgeUp", name: string, bias: -1|1, status: string,
 *   stage: "forming"|"ready"|"broken"|"failed"|"expired", score: number, reasons: string[], start: number, end: number,
 *   apex: number, target: number|null, entry: number|null, stop: number|null, tp1: number|null,
 *   lines: { role: string, a: {t:number,p:number}, b: {t:number,p:number} }[], label: {t:number,p:number} }[]} newest first
 */
export function microWedges(bars, opts = {}) {
  const { depth = 2, lookback = 200, impulseAtr = 3, maxImpulseBars = 25, readyScore = 60, max = 3, minEdge = 3, breakAtr = 0.25 } = opts;
  if (bars.length < 40) return [];
  const levels = opts.levels ?? closeLevels(bars, { max: 8 }).map((l) => l.price);
  const neg = (v) => (v == null ? null : -v);
  const flip = (b) => ({ time: b.time, open: -b.open, high: -b.low, low: -b.high, close: -b.close, volume: b.volume });
  const unflip = (w) => ({
    ...w, kind: "microWedgeUp", name: MICRO_WEDGE_NAMES.microWedgeUp, bias: 1,
    status: w.status === "breakoutDown" ? "breakoutUp" : w.status,
    target: neg(w.target), entry: neg(w.entry), stop: neg(w.stop), tp1: neg(w.tp1),
    lines: w.lines.map((l) => ({ ...l, a: { t: l.a.t, p: -l.a.p }, b: { t: l.b.t, p: -l.b.p } })),
    label: { t: w.label.t, p: -w.label.p },
  });
  const cfg = { depth, lookback, impulseAtr, maxImpulseBars, readyScore, minEdge, breakAtr };
  const down = bearWedges(bars, levels, cfg);
  const up = bearWedges(bars.map(flip), levels.map((p) => -p), cfg).map(unflip);
  return [...down, ...up].sort((a, b) => b.end - a.end).slice(0, max);
}

/** Mean true range over the `n` bars ending at i. */
function meanRange(bars, i, n) {
  let s = 0, k = 0;
  for (let j = Math.max(1, i - n + 1); j <= i; j++, k++) {
    s += Math.max(bars[j].high, bars[j - 1].close) - Math.min(bars[j].low, bars[j - 1].close);
  }
  return k ? s / k : 0;
}
function meanVol(bars, i0, i1) {
  let s = 0;
  for (let i = i0; i <= i1; i++) s += bars[i].volume || 0;
  return s / Math.max(1, i1 - i0 + 1);
}
const lineAt = (ln, i) => ln.a.price + ((ln.b.price - ln.a.price) * (i - ln.a.i)) / (ln.b.i - ln.a.i || 1);
const cross = (o, a, b) => (a.i - o.i) * (b.price - o.price) - (a.price - o.price) * (b.i - o.i);

/** Convex hull of points sorted by i: lower (sign 1) or upper (sign -1). */
function hull(points, sign) {
  const h = [];
  for (const p of points) {
    while (h.length >= 2 && sign * cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
    h.push(p);
  }
  return h;
}

/**
 * The wedge after impulse low L0 using bars L0.i..i1, or null.
 * Lower line: the newest edge (at least `minEdge` bars long) of the lows' lower hull; upper line: the newest edge
 * (at least `minEdge` bars long) of the highs' upper hull. The top may be flat, falling, or rising more slowly than
 * the support (a rising wedge); the two lines must converge.
 */
function wedgeAt(bars, atr, L0, i1, impulse, minEdge = 3) {
  const span = i1 - L0.i;
  if (span < 6 || span > 60) return null;
  const lowsPts = [], highsPts = [];
  // the support hugs every low up to 2 bars ago (a dip still in progress does not drag the line down to itself);
  // its lower hull bends upward the way an accelerating support is drawn by hand
  for (let i = L0.i; i <= i1 - 2; i++) lowsPts.push({ i, price: bars[i].low });
  let m = L0.i + 1;
  for (let i = L0.i + 1; i <= i1; i++) {
    highsPts.push({ i, price: bars[i].high });
    if (bars[i].high >= bars[m].high) m = i;
  }
  const lh = hull(lowsPts, 1), uh = hull(highsPts, -1);
  const newest = (h) => {
    let k = h.length - 1;
    while (k > 0 && h[k].i - h[k - 1].i < minEdge) k--;
    return k;
  };
  const k = newest(lh), q = newest(uh);
  if (k < 1 || q < 1) return null;
  const Lw = { a: lh[k - 1], b: lh[k] }, U = { a: uh[q - 1], b: uh[q] };
  const a = atr[i1];
  // highs after the resistance's last touch may poke out by a little
  if (highsPts.some((p) => p.i > U.b.i && p.price > lineAt(U, p.i) + 0.3 * a)) return null;
  const sl = (Lw.b.price - Lw.a.price) / (Lw.b.i - Lw.a.i) / a;
  const su = (U.b.price - U.a.price) / (U.b.i - U.a.i) / a;
  // support rising (but under 0.6 ATR a bar: steeper is a rally, not a wedge) and faster than the top
  if (sl <= 0 || sl > 0.6 || sl <= su) return null;
  const height = bars[m].high - L0.price, w1 = lineAt(U, i1) - lineAt(Lw, i1);
  if (w1 <= 0 || w1 > 0.65 * height) return null;
  const retrace = height / impulse;
  if (retrace < 0.2 || retrace > 0.8) return null;
  const apex = i1 + Math.ceil(w1 / ((sl - su) * a));
  if (apex - i1 > 40) return null;
  return { U, Lw, support: lh.slice(0, k + 1), top: bars[m].high, j: i1, apex, sl, su };
}

/** Bearish micro wedges (the bullish ones run through this on flipped bars). */
function bearWedges(bars, levels, { depth, lookback, impulseAtr, maxImpulseBars, readyScore, minEdge, breakAtr }) {
  const n = bars.length, last = n - 1;
  const atr = atrSeries(bars);
  const closes = bars.map((b) => b.close);
  const e21 = emaOf(closes, 21);
  const rsi = rsiOf(closes, 14);
  const piv = swingPivots(bars, depth);
  const step = bars[last].time - bars[last - 1].time || 60;
  const timeAt = (i) => (i <= last ? bars[i].time : bars[last].time + (i - last) * step);
  const P = (i, p) => ({ t: timeAt(i), p });
  const out = [];
  // a newer wedge owns the bars from its base low on; its impulse may be the leg that broke the older wedge
  let usedFrom = Infinity;

  for (let k = piv.length - 1; k >= 0; k--) {
    const L0 = piv[k];
    if (L0.kind !== "L" || L0.i < n - lookback || L0.i >= usedFrom) continue;
    // impulse: the highest high in the bars before L0, with nothing lower than L0 in between
    let h = L0.i;
    for (let i = L0.i - 1; i >= Math.max(0, L0.i - maxImpulseBars); i--) {
      if (bars[i].low < L0.price) break;
      if (bars[i].high > bars[h].high) h = i;
    }
    const impulse = bars[h].high - L0.price;
    if (h === L0.i || impulse < impulseAtr * atr[L0.i]) continue;
    if (!(e21[L0.i] < e21[h])) continue; // the EMA21 turned down with the leg

    // walk forward: the wedge drawn on the bars so far, then whether the next bar closes outside it
    let best = null, status = "forming", e = last;
    for (let i = L0.i + 7; i <= Math.min(last, L0.i + 61, usedFrom - 1); i++) {
      if (bars[i].low < L0.price) break; // a new low: L0 was not the bottom of a pullback
      const w = wedgeAt(bars, atr, L0, i, impulse, minEdge);
      if (best) {
        if (i > best.apex + 2) { status = "expired"; e = i; break; }
        if (bars[i].close < lineAt(best.Lw, i) - breakAtr * atr[i]) { status = "breakoutDown"; e = i; break; }
        // a close over the resistance fails the wedge, unless the pullback is still shallow and young: then its top
        // is redrawn from the bars that follow (the first touches of a wedge are often made this way)
        if (bars[i].close > lineAt(best.U, i) + 0.1 * atr[i] && !w) {
          if (bars[i].high - L0.price > 0.8 * impulse || i - L0.i > 20) { status = "failed"; e = i; break; }
          best = null;
          continue;
        }
      }
      if (w) best = w;
      else if (best && i - best.j > 3) { status = "expired"; e = best.j; break; } // no longer a wedge
    }
    if (!best) continue;
    if (status === "forming" && last > L0.i + 61) { status = "expired"; e = best.j; }

    // score at the break bar (or now)
    const { U, Lw, apex } = best;
    const reasons = [];
    let score = 0;
    const a = atr[e];
    const near = (p) => levels.some((lv) => Math.abs(lv - p) <= 0.3 * a) || (finite(e21[e]) && Math.abs(e21[e] - p) <= 0.3 * a);
    if (near(best.top) || near(lineAt(U, Math.min(e, apex)))) { score += 25; reasons.push("Đỉnh nêm chạm key level / EMA21"); }
    const vImp = meanVol(bars, h, L0.i), vW = meanVol(bars, L0.i + 1, e);
    if (vImp > 0 && vW < 0.7 * vImp) { score += 20; reasons.push("Khối lượng co lại"); }
    const r20 = meanRange(bars, e, 20);
    if (r20 > 0 && meanRange(bars, e, 5) / r20 < 0.8) { score += 15; reasons.push("Biên độ thu hẹp"); }
    if (best.sl > Math.abs(best.su)) { score += 15; reasons.push("Đường đáy dốc hơn đường đỉnh"); }
    let rMax = -Infinity;
    for (let i = L0.i + 1; i <= e; i++) if (finite(rsi[i])) rMax = Math.max(rMax, rsi[i]);
    if (rMax >= 40 && rMax <= 60) { score += 10; reasons.push("RSI hồi yếu (40–60)"); }
    if (status === "forming" && apex - last <= 5) { score += 15; reasons.push("Sắp tới đỉnh nêm"); }

    const progress = (e - L0.i) / Math.max(1, apex - L0.i);
    const stage = status === "breakoutDown" ? "broken" : status === "failed" ? "failed" : status === "expired" ? "expired"
      : score >= readyScore && progress >= 0.6 ? "ready" : "forming";
    const broke = status === "breakoutDown";
    const entry = broke ? bars[e].close : null;
    let lastHigh = -Infinity; // stop: above the highest high of the last 5 bars of the wedge
    for (let i = Math.max(L0.i, best.j - 4); i <= best.j; i++) lastHigh = Math.max(lastHigh, bars[i].high);
    const stop = broke ? lastHigh + 0.1 * a : null;
    const target = broke ? entry - impulse : null;
    const nextLevel = broke ? levels.filter((lv) => lv < entry - 0.5 * a).sort((x, y) => y - x)[0] : undefined;
    const drawTo = status === "forming" ? apex : Math.min(e, apex);
    const sup = best.support;
    out.push({
      kind: "microWedgeDown", name: MICRO_WEDGE_NAMES.microWedgeDown, bias: -1,
      status: stage === "ready" ? "ready" : status, stage, score, reasons,
      start: bars[h].time, end: timeAt(status === "forming" ? Math.max(apex, last) : e), apex: timeAt(apex),
      target, entry, stop, tp1: nextLevel ?? target,
      lines: [
        // resistance from its first touch (not stretched back to the impulse low)
        { role: "upper", a: P(U.a.i, U.a.price), b: P(drawTo, lineAt(U, drawTo)) },
        // the curving support: earlier hull edges, then the active edge out to the apex
        ...sup.slice(1, -1).map((p, q) => ({ role: "support", a: P(sup[q].i, sup[q].price), b: P(p.i, p.price) })),
        { role: "lower", a: P(Lw.a.i, Lw.a.price), b: P(drawTo, lineAt(Lw, drawTo)) },
      ],
      label: P(U.a.i, U.a.price),
    });
    usedFrom = L0.i;
  }
  return out;
}

// ---------- candlestick patterns ----------

export const CANDLE_PATTERN_NAMES = {
  hammer: "Búa", hangingMan: "Người treo cổ", invHammer: "Búa ngược", shootingStar: "Sao băng",
  bullEngulfing: "Nhấn chìm tăng", bearEngulfing: "Nhấn chìm giảm", bullHarami: "Harami tăng", bearHarami: "Harami giảm",
  piercing: "Xuyên thủng", darkCloud: "Mây đen che phủ", morningStar: "Sao mai", eveningStar: "Sao hôm",
  threeSoldiers: "Ba chàng lính", threeCrows: "Ba con quạ", tweezerBottom: "Đáy nhíp", tweezerTop: "Đỉnh nhíp",
  bullMarubozu: "Marubozu tăng", bearMarubozu: "Marubozu giảm", doji: "Doji",
};

/**
 * Candlestick patterns, at most one per bar (three-bar patterns first, then two-bar, then one-bar). Reversal
 * patterns need the trend they reverse: the close before the pattern below (or above) both its 10-bar average
 * and the close 5 bars earlier.
 * @param {{ doji?: boolean }} [opts] doji: also report plain dojis (off by default: they are very common).
 * @returns {{ i: number, time: number, kind: string, name: string, bias: -1|0|1 }[]}
 */
export function candlestickPatterns(bars, { doji = false } = {}) {
  const atr = atrSeries(bars);
  const out = [];
  const body = (b) => Math.abs(b.close - b.open), green = (b) => b.close > b.open, red = (b) => b.close < b.open;
  const upperW = (b) => b.high - Math.max(b.open, b.close), lowerW = (b) => Math.min(b.open, b.close) - b.low;
  const mid = (b) => (b.open + b.close) / 2;
  const pre = [0];
  for (const b of bars) pre.push(pre[pre.length - 1] + b.close);
  for (let i = 10; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1], q = bars[i - 2], a = atr[i];
    const ref = p.close, sma = (pre[i] - pre[i - 10]) / 10;   // average of the 10 closes before this bar
    // trend into this bar (uses closes up to the previous bar)
    const before = i >= 3 ? bars[i - 3].close : ref, five = bars[i - 6].close;
    const down = ref < sma && ref < five, up = ref > sma && ref > five;
    const down3 = before < five, up3 = before > five;   // trend before a three-bar pattern
    const range = b.high - b.low, bb = body(b);
    let kind = null;
    // three bars
    if (down3 && red(q) && body(q) >= 0.8 * a && body(p) <= 0.35 * body(q) && green(b) && b.close > mid(q)) kind = "morningStar";
    else if (up3 && green(q) && body(q) >= 0.8 * a && body(p) <= 0.35 * body(q) && red(b) && b.close < mid(q)) kind = "eveningStar";
    else if ([q, p, b].every(green) && p.close > q.close && b.close > p.close && [q, p, b].every((x) => body(x) >= 0.5 * a && upperW(x) <= 0.3 * body(x))
      && p.open >= q.open && p.open <= q.close && b.open >= p.open && b.open <= p.close) kind = "threeSoldiers";
    else if ([q, p, b].every(red) && p.close < q.close && b.close < p.close && [q, p, b].every((x) => body(x) >= 0.5 * a && lowerW(x) <= 0.3 * body(x))
      && p.open <= q.open && p.open >= q.close && b.open <= p.open && b.open >= p.close) kind = "threeCrows";
    // two bars
    else if (down && red(p) && green(b) && b.close >= p.open && b.open <= p.close && bb > body(p) && bb >= 0.5 * a) kind = "bullEngulfing";
    else if (up && green(p) && red(b) && b.close <= p.open && b.open >= p.close && bb > body(p) && bb >= 0.5 * a) kind = "bearEngulfing";
    else if (down && red(p) && body(p) >= a && green(b) && b.open <= p.close && b.close > mid(p) && b.close < p.open) kind = "piercing";
    else if (up && green(p) && body(p) >= a && red(b) && b.open >= p.close && b.close < mid(p) && b.close > p.open) kind = "darkCloud";
    else if (down && red(p) && body(p) >= a && green(b) && bb <= 0.5 * body(p) && b.open >= p.close && b.close <= p.open) kind = "bullHarami";
    else if (up && green(p) && body(p) >= a && red(b) && bb <= 0.5 * body(p) && b.open <= p.close && b.close >= p.open) kind = "bearHarami";
    else if (down && red(p) && green(b) && Math.abs(b.low - p.low) <= 0.05 * a && body(p) >= 0.4 * a && bb >= 0.4 * a) kind = "tweezerBottom";
    else if (up && green(p) && red(b) && Math.abs(b.high - p.high) <= 0.05 * a && body(p) >= 0.4 * a && bb >= 0.4 * a) kind = "tweezerTop";
    // one bar
    else if (range >= 0.6 * a && lowerW(b) >= 2 * bb && upperW(b) <= 0.15 * range && bb >= 0.05 * range) kind = down ? "hammer" : up ? "hangingMan" : null;
    else if (range >= 0.6 * a && upperW(b) >= 2 * bb && lowerW(b) <= 0.15 * range && bb >= 0.05 * range) kind = down ? "invHammer" : up ? "shootingStar" : null;
    else if (range >= 1.2 * a && bb >= 0.9 * range) kind = green(b) ? "bullMarubozu" : "bearMarubozu";
    else if (doji && range >= 0.5 * a && bb <= 0.1 * range) kind = "doji";
    if (!kind) continue;
    const bias = ["hammer", "invHammer", "bullEngulfing", "bullHarami", "piercing", "morningStar", "threeSoldiers", "tweezerBottom", "bullMarubozu"].includes(kind) ? 1
      : kind === "doji" ? 0 : -1;
    out.push({ i, time: b.time, kind, name: CANDLE_PATTERN_NAMES[kind], bias });
  }
  return out;
}

// ---------- Reversal candles at a slow EMA (bearish engulfing / evening star and mirrors), with a confluence checklist ----------

export const MA_REJECTION_NAMES = { maRejectBear: "Đảo chiều giảm tại EMA", maRejectBull: "Đảo chiều tăng tại EMA" };
/** The two shapes read, by side: two candles (engulfing) or three with a star in the middle. */
export const MA_REVERSAL_VARIANTS = {
  bear: { engulfing: "Nhấn chìm giảm tại EMA", star: "Sao Hôm tại EMA" },
  bull: { engulfing: "Nhấn chìm tăng tại EMA", star: "Sao Mai tại EMA" },
};
export const CONFLUENCE_LABELS = { trend: "Thuận xu hướng chính", hiddenDiv: "Phân kỳ / hội tụ ẩn (RSI)", ema200: "Tín hiệu ngay EMA200", volume: "Volume tăng đột biến" };

/**
 * Main (higher-timeframe) trend for every bar of `bars`: "up" | "down" | "side" | null, from trendSeries (EMA50 vs
 * EMA200 and the close vs EMA200, two closes to flip) on `htfBars`, using only higher-timeframe bars already closed
 * when the chart bar closes (no look-ahead). Without enough higher-timeframe bars (210) the chart's own bars are used.
 * @returns {{ state: (string|null)[], source: "htf"|"chart" }}
 */
export function mainTrend(bars, htfBars) {
  if (!htfBars || htfBars.length < 210) return { state: trendSeries(bars).state, source: "chart" };
  const { state } = trendSeries(htfBars);
  const stepOf = (bs) => {
    let s = Infinity;
    for (let k = Math.max(1, bs.length - 20); k < bs.length; k++) s = Math.min(s, bs[k].time - bs[k - 1].time);
    return Number.isFinite(s) && s > 0 ? s : 0;
  };
  const hs = stepOf(htfBars), cs = stepOf(bars);
  const out = [];
  let k = -1;
  for (const b of bars) {
    while (k + 1 < htfBars.length && htfBars[k + 1].time + hs <= b.time + cs) k++;
    out.push(k >= 0 ? state[k] : null);
  }
  return { state: out, source: "htf" };
}

/**
 * The confluence checklist for a setup of side `bias` (-1 sell / Upthrust, 1 buy / Spring) at bar `i`:
 *   trend      the main trend at i agrees (down for a sell, up for a buy)
 *   hiddenDiv  hidden divergence on RSI(14), drawn the way a trader draws it: an earlier swing high (3 bars each side,
 *              5–60 bars back, nothing higher since) above the setup's high, while RSI there (its highest within 2 bars)
 *              is at least 1 point under RSI at the setup (sell: lower high in price, higher high in RSI; buy mirrored)
 *   ema200     the bars i-2..i+1 trade within 0.3 ATR of EMA200
 *   volume     the biggest volume of bars i-2..i+1 is at least 1.5× the average of the 20 bars before them
 * @returns {{ id: "trend"|"hiddenDiv"|"ema200"|"volume", label: string, ok: boolean, detail: string }[]}
 */
function checklistAt(bars, i, bias, ctx, last = bars.length - 1) {
  const a = ctx.atr[i];
  const want = bias < 0 ? "down" : "up", st = ctx.main[i];
  const trend = { id: "trend", label: CONFLUENCE_LABELS.trend, ok: st === want,
    detail: st == null ? "Chưa đủ dữ liệu khung lớn" : `Xu hướng chính: ${TREND_TEXT[st]}` };
  const d = hiddenDivAt(bars, i, bias, { rsi: ctx.rsi, swings: bias < 0 ? ctx.highs : ctx.lows }, last);
  const hiddenDiv = { id: "hiddenDiv", label: CONFLUENCE_LABELS.hiddenDiv, ok: !!d,
    detail: d ? `${bias < 0 ? "Giá đỉnh thấp hơn, RSI đỉnh cao hơn" : "Giá đáy cao hơn, RSI đáy thấp hơn"} (RSI ${d.r1.toFixed(0)} → ${d.r2.toFixed(0)})`
      : "Không thấy phân kỳ ẩn so với đỉnh/đáy sóng trước" };
  let dist = Infinity;
  for (let k = Math.max(0, i - 2); k <= Math.min(last, i + 1); k++) {
    const e = ctx.e200[k];
    if (!finite(e)) continue;
    dist = Math.min(dist, e > bars[k].high ? e - bars[k].high : e < bars[k].low ? bars[k].low - e : 0);
  }
  const ema200 = { id: "ema200", label: CONFLUENCE_LABELS.ema200, ok: dist <= 0.3 * a,
    detail: !Number.isFinite(dist) ? "EMA200 chưa đủ dữ liệu" : dist === 0 ? "Nến chạm / xuyên EMA200" : `Cách EMA200 ${(dist / a).toFixed(1)} ATR` };
  return [trend, hiddenDiv, ema200, volumeCheck(bars, Math.max(0, i - 2), Math.min(last, i + 1))];
}

/** Volume item: the biggest volume of bars from..to against the mean of the 20 bars before `from`. */
function volumeCheck(bars, from, to) {
  let peak = 0, sum = 0, n = 0;
  for (let k = from; k <= to; k++) peak = Math.max(peak, bars[k].volume || 0);
  for (let k = Math.max(0, from - 20); k < from; k++) { sum += bars[k].volume || 0; n++; }
  const avg = n ? sum / n : 0;
  const label = CONFLUENCE_LABELS.volume;
  if (!(avg > 0) || !(peak > 0)) return { id: "volume", label, ok: false, detail: "Không có dữ liệu volume" };
  const x = peak / avg;
  return { id: "volume", label, ok: x >= 1.5, detail: `Volume gấp ${x.toFixed(1)}× trung bình 20 nến` };
}
/** The hidden divergence of `checklistAt` at bar i (price high/low of bars i-2..i+1), or null. */
function hiddenDivAt(bars, i, bias, ctx, last = bars.length - 1) {
  const rsi = ctx.rsi;
  const ext = (k) => {
    let p = bias < 0 ? -Infinity : Infinity, r = bias < 0 ? -Infinity : Infinity;
    for (let m = Math.max(0, k - 2); m <= Math.min(last, k + 1); m++) {
      p = bias < 0 ? Math.max(p, bars[m].high) : Math.min(p, bars[m].low);
      if (finite(rsi[m])) r = bias < 0 ? Math.max(r, rsi[m]) : Math.min(r, rsi[m]);
    }
    return { p, r };
  };
  const now = ext(i);
  if (!finite(now.r)) return null;
  let best = null, beyond = bias < 0 ? -Infinity : Infinity; // the most extreme price since the candidate swing
  for (let k = i - 3; k >= Math.max(0, i - 60); k--) {
    beyond = bias < 0 ? Math.max(beyond, bars[k + 1].high) : Math.min(beyond, bars[k + 1].low);
    const q = ctx.swings.get(k);
    if (q == null || i - k < 5) continue;
    if (bias < 0 ? beyond > q : beyond < q) continue;          // something went past this swing since: not the structure
    const then = ext(k);
    if (!finite(then.r)) continue;
    if (bias < 0 ? q > now.p && then.r <= now.r - 1 : q < now.p && then.r >= now.r + 1) { best = { r1: then.r, r2: now.r, i1: k }; break; }
  }
  return best;
}
const TREND_TEXT = { up: "Tăng", down: "Giảm", side: "Đi ngang / chưa rõ" };

function confluenceCtx(bars, opts) {
  const closes = bars.map((b) => b.close);
  const rsi = rsiOf(closes, 14);
  return {
    atr: atrSeries(bars), e200: emaOf(closes, 200), rsi,
    main: opts.main ?? mainTrend(bars, opts.htfBars).state,
    // swing highs by bar for a sell, swing lows for a buy: both kept, looked up by side
    highs: new Map(swingPivots(bars, 3).filter((p) => p.kind === "H").map((p) => [p.i, p.price])),
    lows: new Map(swingPivots(bars, 3).filter((p) => p.kind === "L").map((p) => [p.i, p.price])),
  };
}

/**
 * The checklist as it stands on the last bar, for the side the main trend points to (a down trend looks for an
 * Upthrust, an up trend for a Spring; sideways checks the sell side and fails the trend item). The hidden
 * divergence is read at the last bar; EMA200 counts when the last 5 bars came within 0.3 ATR of it, and the volume
 * item looks at the biggest volume of the last 5 bars.
 * @param {{ htfBars?: object[], main?: (string|null)[] }} [opts]
 * @returns {{ bias: -1|1, items: { id: string, label: string, ok: boolean, detail: string }[], count: number } | null}
 */
export function confluenceChecklist(bars, opts = {}) {
  if (bars.length < 30) return null;
  return liveChecklist(bars, bars.length - 1, confluenceCtx(bars, opts));
}

/** The checklist as it stood when bar `last` closed (nothing after it is read). */
function liveChecklist(bars, last, ctx) {
  const bias = ctx.main[last] === "up" ? 1 : -1;
  const items = checklistAt(bars, last, bias, ctx, last);
  // EMA200 over the last 5 bars, not just around the last one
  const e = items[2];
  if (!e.ok) {
    let dist = Infinity;
    for (let k = last - 4; k <= last; k++) {
      const v = ctx.e200[k];
      if (finite(v)) dist = Math.min(dist, v > bars[k].high ? v - bars[k].high : v < bars[k].low ? bars[k].low - v : 0);
    }
    if (dist <= 0.3 * ctx.atr[last]) items[2] = { ...e, ok: true, detail: "Giá vừa chạm EMA200 trong 5 nến gần nhất" };
  }
  // volume over the last 5 bars, like EMA200
  items[3] = volumeCheck(bars, Math.max(0, last - 4), last);
  return { bias, items, count: items.filter((x) => x.ok).length };
}

/**
 * The history of the confluence checklist: the live checklist replayed bar by bar (each bar read as if it were the
 * last one, so nothing ahead of it is used), kept as episodes of at least `minCount` items met on one side. An
 * episode starts on the first bar that reaches `minCount` and lasts while the count stays there on the same side;
 * it reports the bar where the most items were met (`i`, `time`, `count`, `items`) and the price move over the
 * `ahead` bars after its start in ATR (`mfe` best for the side, `mae` worst; null when those bars are not there yet).
 * @param {{ htfBars?: object[], main?: (string|null)[], minCount?: number, ahead?: number, from?: number }} [opts]
 *   from: first time (unix s) to report; earlier bars still feed the indicators
 * @returns {{ bias: -1|1, start: number, end: number, startTime: number, endTime: number, i: number, time: number,
 *   count: number, items: { id: string, label: string, ok: boolean, detail: string }[], price: number, atr: number,
 *   mfe: number|null, mae: number|null }[]} oldest first
 */
export function confluenceHistory(bars, opts = {}) {
  const { minCount = 2, ahead = 12, from = -Infinity } = opts;
  if (bars.length < 60) return [];
  const ctx = confluenceCtx(bars, opts);
  const out = [];
  let cur = null;
  const close = () => {
    if (!cur) return;
    const a = cur.atr, s = cur.start, p = cur.price;
    if (s + ahead < bars.length && finite(a) && a > 0) {
      let hi = -Infinity, lo = Infinity;
      for (let k = s + 1; k <= s + ahead; k++) { hi = Math.max(hi, bars[k].high); lo = Math.min(lo, bars[k].low); }
      cur.mfe = (cur.bias > 0 ? hi - p : p - lo) / a;
      cur.mae = (cur.bias > 0 ? p - lo : hi - p) / a;
    }
    out.push(cur);
    cur = null;
  };
  for (let i = 50; i < bars.length; i++) {
    const c = liveChecklist(bars, i, ctx);
    if (c.count < minCount || (cur && cur.bias !== c.bias)) close();
    if (c.count < minCount) continue;
    if (!cur) {
      if (bars[i].time < from) continue;
      cur = { bias: c.bias, start: i, end: i, startTime: bars[i].time, endTime: bars[i].time, i, time: bars[i].time,
        count: c.count, items: c.items, price: bars[i].close, atr: ctx.atr[i], mfe: null, mae: null };
    } else {
      cur.end = i; cur.endTime = bars[i].time;
      if (c.count > cur.count) { cur.i = i; cur.time = bars[i].time; cur.count = c.count; cur.items = c.items; }
    }
  }
  if (cur) out.push(cur);   // still running: its move ahead is not known yet
  return out;
}

/**
 * Reversal candles at a slow EMA. Sell side: price rallies into the EMA (a run of at least `rallyAtr` ATR off the low
 * of the 12 bars before, after living mostly under it), reaches it or pokes through it, and the candles turn it back:
 *   engulfing  (Nhấn chìm giảm) a bullish candle, then a bearish one with a real body (≥ `bodyAtr` ATR) closing
 *              under the bullish candle's open
 *   star       (Sao Hôm)       a bullish candle, a small-bodied "star" (often a long upper wick: the poke through the
 *              EMA), then a bearish candle with a real body closing under the middle of the first candle's body
 * The buy side mirrors both (Nhấn chìm tăng, Sao Mai) on a drop into the EMA from above. The zone is exactly the
 * pattern's candles; the reading is confirmed on the close of its last candle (entry there, stop just past the
 * pattern's extreme, target 2R) and "failed" once a later close goes past the stop.
 * Score 0–100: the pattern 40, a poke through the EMA closing back 20, a long wick 10, the reversal body's size 10,
 * EMA slope 10, volume 5, key level 5. Each reading carries the confluence checklist (`checks`, `confluence` = items
 * met) and `withTrend`. With `trendOnly`, readings against the main trend are left out. A reading aid, not a signal.
 * @param {{ period?: number, lookback?: number, tolAtr?: number, rallyAtr?: number, bodyAtr?: number,
 *   minScore?: number, max?: number, levels?: number[], htfBars?: object[], main?: (string|null)[], trendOnly?: boolean }} [opts]
 * @returns {{ kind: "maRejectBear"|"maRejectBull", variant: "engulfing"|"star", name: string, bias: -1|1, i: number,
 *   time: number, peak: number, ma: number, stage: "confirmed"|"failed", score: number, reasons: string[],
 *   zone: { start: number, end: number, high: number, low: number }, entry: number, stop: number, target: number,
 *   checks: { id: string, label: string, ok: boolean, detail: string }[], confluence: number, withTrend: boolean }[]} newest first
 */
export function maRejections(bars, opts = {}) {
  const { period = 200, lookback = 300, tolAtr = 0.3, rallyAtr = 1.5, bodyAtr = 0.6, minScore = 40, max = 10, trendOnly = false } = opts;
  if (bars.length < Math.min(period, 50) + 25) return [];
  const levels = opts.levels ?? closeLevels(bars, { max: 8 }).map((l) => l.price);
  const flip = (b) => ({ time: b.time, open: -b.open, high: -b.low, low: -b.high, close: -b.close, volume: b.volume });
  const neg = (v) => (v == null ? null : -v);
  const cfg = { period, lookback, tolAtr, rallyAtr, bodyAtr, minScore };
  const down = bearRejections(bars, levels, cfg);
  const up = bearRejections(bars.map(flip), levels.map((p) => -p), cfg).map((r) => ({
    ...r, kind: "maRejectBull", name: MA_REVERSAL_VARIANTS.bull[r.variant], bias: 1, peak: -r.peak, ma: -r.ma,
    zone: { ...r.zone, high: -r.zone.low, low: -r.zone.high }, entry: neg(r.entry), stop: neg(r.stop), target: neg(r.target),
    reasons: r.reasons.map((s) => BULL_REASON[s] ?? s),
  }));
  const ctx = confluenceCtx(bars, opts);
  return [...down, ...up]
    .map((r) => {
      const checks = checklistAt(bars, r.i, r.bias, ctx);
      return { ...r, checks, confluence: checks.filter((c) => c.ok).length, withTrend: checks[0].ok };
    })
    .filter((r) => !trendOnly || r.withTrend)
    .sort((a, b) => b.time - a.time).slice(0, max);
}

const BULL_REASON = {
  "Râu trên dài": "Râu dưới dài",
  "Xuyên lên EMA rồi đóng lại dưới (bẫy tăng)": "Xuyên xuống EMA rồi đóng lại trên (bẫy giảm)",
  "EMA dốc xuống": "EMA dốc lên",
  "Trùng key level / đỉnh cũ": "Trùng key level / đáy cũ",
  "Nến giảm thân dài": "Nến tăng thân dài",
  "Sao Hôm": "Sao Mai",
  "Nhấn chìm giảm": "Nhấn chìm tăng",
};

/** Sell-side reversals (the buy side runs through this on flipped bars). */
function bearRejections(bars, levels, { period, lookback, tolAtr, rallyAtr, bodyAtr, minScore }) {
  const n = bars.length, last = n - 1;
  const atr = atrSeries(bars);
  const ma = emaOf(bars.map((b) => b.close), period);
  const piv = swingPivots(bars, 3).filter((p) => p.kind === "H");
  const body = (b) => Math.abs(b.close - b.open);
  const bull = (b) => b.close > b.open;
  const bear = (b) => b.close < b.open;
  const out = [];
  let next = Math.max(30, n - lookback);
  for (let r = next + 1; r <= last; r++) {
    if (r < next) continue;
    const R = bars[r], ar = atr[r];
    if (!bear(R) || !finite(ar) || body(R) < bodyAtr * ar) continue;    // the reversal candle: bearish with a real body
    // engulfing: r-1 bullish, close under its open. star: r-2 bullish, r-1 small, close under the middle of r-2's body
    let a = -1, variant = null;
    const A1 = bars[r - 1];
    if (bull(A1) && R.close < A1.open) { a = r - 1; variant = "engulfing"; }
    else if (r >= 2) {
      const A2 = bars[r - 2], S = bars[r - 1];
      if (bull(A2) && body(S) <= 0.5 * Math.max(body(A2), body(R)) && R.close < (A2.open + A2.close) / 2) { a = r - 2; variant = "star"; }
    }
    if (a < 21) continue;
    // the pattern's high: where it met the EMA
    let p = a;
    for (let k = a + 1; k <= r; k++) if (bars[k].high > bars[p].high) p = k;
    const pk = bars[p], ap = atr[p], ep = ma[p];
    if (!finite(ep) || !finite(ma[a - 20])) continue;
    if (pk.high < ep - tolAtr * ap) continue;                           // did not reach the EMA
    if (R.close > ma[r] + tolAtr * ar) continue;                        // still holding above it: not turned back
    let under = 0;
    for (let k = a - 20; k < a; k++) if (bars[k].close < ma[k]) under++;
    if (under < 12) continue;                                           // was not coming from under it
    let lowBefore = Infinity;
    for (let k = Math.max(0, a - 12); k <= a; k++) lowBefore = Math.min(lowBefore, bars[k].low);
    if (pk.high - lowBefore < rallyAtr * ap) continue;                  // drifting along the EMA, not a rally into it

    const reasons = [variant === "star" ? "Sao Hôm" : "Nhấn chìm giảm"];
    let score = 40;
    let trap = false;
    for (let k = a; k <= r; k++) if (bars[k].high > ma[k] + 0.1 * atr[k] && bars[k].close < ma[k] + 0.1 * atr[k]) trap = true;
    if (trap) { score += 20; reasons.push("Xuyên lên EMA rồi đóng lại dưới (bẫy tăng)"); }
    const range = pk.high - pk.low;
    if (range > 0 && pk.high - Math.max(pk.open, pk.close) >= 0.5 * range) { score += 10; reasons.push("Râu trên dài"); }
    if (body(R) >= 1.2 * ar) { score += 10; reasons.push("Nến giảm thân dài"); }
    if (ep < ma[p - 10]) { score += 10; reasons.push("EMA dốc xuống"); }
    let vs = 0;
    for (let k = a - 20; k < a; k++) vs += bars[k].volume || 0;
    let vmax = 0;
    for (let k = a; k <= r; k++) vmax = Math.max(vmax, bars[k].volume || 0);
    if (vs > 0 && vmax >= 1.5 * (vs / 20)) { score += 5; reasons.push("Khối lượng tăng vọt"); }
    const near = (x) => Math.abs(x - pk.high) <= 0.3 * ap;
    if (levels.some(near) || piv.some((q) => q.i < a - 5 && q.i >= a - 150 && near(q.price))) { score += 5; reasons.push("Trùng key level / đỉnh cũ"); }
    next = r + 1;
    if (score < minScore) continue;

    let zh = -Infinity, zl = Infinity;
    for (let k = a; k <= r; k++) { zh = Math.max(zh, bars[k].high); zl = Math.min(zl, bars[k].low); }
    const entry = R.close, stop = zh + 0.1 * ap, target = entry - 2 * (stop - entry);
    let stage = "confirmed";
    for (let k = r + 1; k <= last; k++) {
      if (bars[k].low <= target) break;
      if (bars[k].close > stop) { stage = "failed"; break; }
    }
    out.push({
      kind: "maRejectBear", variant, name: MA_REVERSAL_VARIANTS.bear[variant], bias: -1, i: r, time: R.time, peak: pk.high, ma: ep,
      stage, score: Math.min(100, score), reasons,
      zone: { start: bars[a].time, end: R.time, high: zh, low: zl },
      entry, stop, target,
    });
  }
  return out;
}

// ---------- key levels from candle closes ----------

/**
 * Price levels where candles keep closing and turning: closes at swing points (on the close series) are grouped
 * when they lie within 0.35 ATR of each other. A level needs at least two swing closes. Score = 2 per swing
 * close + 0.5 per other close near the level + a bonus when the level was used in the last quarter of the window.
 * @param {{ lookback?: number, max?: number, depth?: number }} [opts]
 * @returns {{ price: number, swings: number, touches: number, first: number, last: number, strength: 1|2|3, side: "support"|"resistance" }[]}
 *   Sorted from the highest price to the lowest.
 */
export function closeLevels(bars, { lookback = 400, max = 8, depth = 3 } = {}) {
  const from = Math.max(0, bars.length - lookback);
  const win = bars.slice(from);
  if (win.length < depth * 2 + 5) return [];
  const atr = atrSeries(bars);
  const tol = 0.35 * atr[bars.length - 1];
  const closes = win.map((b) => b.close);
  const cands = [];
  for (let i = depth; i < win.length - depth; i++) {
    let hi = true, lo = true;
    for (let k = 1; k <= depth; k++) {
      if (closes[i - k] >= closes[i] || closes[i + k] > closes[i]) hi = false;
      if (closes[i - k] <= closes[i] || closes[i + k] < closes[i]) lo = false;
    }
    if (hi || lo) cands.push({ price: closes[i], i });
  }
  cands.sort((a, b) => a.price - b.price);
  const clusters = [];
  for (const c of cands) {
    const last = clusters[clusters.length - 1];
    if (last && c.price - last.lowest <= tol) last.items.push(c);
    else clusters.push({ lowest: c.price, items: [c] });
  }
  const now = bars[bars.length - 1].close;
  const recentFrom = Math.floor(win.length * 0.75);
  const levels = clusters.filter((c) => c.items.length >= 2).map((c) => {
    const price = c.items.reduce((s, x) => s + x.price, 0) / c.items.length;
    const used = new Set(c.items.map((x) => x.i));
    let touches = 0;
    for (let i = 0; i < closes.length; i++) if (!used.has(i) && Math.abs(closes[i] - price) <= tol / 2) touches++;
    const idx = c.items.map((x) => x.i);
    const lastI = Math.max(...idx);
    return {
      price, swings: c.items.length, touches, first: win[Math.min(...idx)].time, last: win[lastI].time,
      score: c.items.length * 2 + touches * 0.5 + (lastI >= recentFrom ? 2 : 0),
      side: price >= now ? "resistance" : "support",
    };
  });
  // strongest first; a weaker level too close to a stronger one is dropped (closer than 1.2 ATR or 4% of the
  // window's price range, whichever is wider), so the chart shows distinct zones rather than a stack of lines
  let hi = -Infinity, lo = Infinity;
  for (const b of win) { hi = Math.max(hi, b.high); lo = Math.min(lo, b.low); }
  const gap = Math.max(tol * 1.5, atr[bars.length - 1] * 1.2, (hi - lo) * 0.04);
  const top = [];
  for (const l of levels.sort((a, b) => b.score - a.score)) {
    if (top.length >= max) break;
    if (top.every((t) => Math.abs(t.price - l.price) > gap)) top.push(l);
  }
  const scores = top.map((l) => l.score).sort((a, b) => b - a);
  const cut1 = scores[Math.floor(scores.length / 3)] ?? 0, cut2 = scores[Math.floor((scores.length * 2) / 3)] ?? 0;
  return top
    .map(({ score, ...l }) => ({ ...l, strength: score > cut1 ? 3 : score > cut2 ? 2 : 1 }))
    .sort((a, b) => b.price - a.price);
}

/**
 * Close of the previous day, week and month (UTC calendar periods; a forex "day" that ends at 17:00 New York
 * differs by a few hours). A period is skipped when the bars do not reach back to it.
 * @returns {{ period: "day"|"week"|"month", label: string, price: number, time: number }[]}
 */
export function periodCloses(bars) {
  const out = [];
  const labels = { day: "Đóng cửa ngày trước", week: "Đóng cửa tuần trước", month: "Đóng cửa tháng trước" };
  if (!bars.length) return out;
  for (const period of ["day", "week", "month"]) {
    const cur = periodKey(bars[bars.length - 1].time, period);
    for (let i = bars.length - 2; i >= 0; i--) {
      if (periodKey(bars[i].time, period) !== cur) { out.push({ period, label: labels[period], price: bars[i].close, time: bars[i].time }); break; }
    }
  }
  return out;
}

// ---------- trading sessions ----------

/** Forex sessions in each centre's local time, so daylight saving moves them on its own. */
export const SESSIONS = [
  { id: "sydney", name: "Sydney", tz: "Australia/Sydney", open: 7, close: 16, color: "#c58af9" },
  { id: "tokyo", name: "Tokyo", tz: "Asia/Tokyo", open: 9, close: 18, color: "#f5a142" },
  { id: "london", name: "London", tz: "Europe/London", open: 8, close: 17, color: "#4f8cff" },
  { id: "newyork", name: "New York", tz: "America/New_York", open: 8, close: 17, color: "#00c087" },
];

const formatters = new Map();
/** Offset of a time zone from UTC at the given instant, in milliseconds. */
function tzOffset(ms, tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formatters.set(tz, f);
  }
  const v = Object.fromEntries(f.formatToParts(new Date(ms)).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]));
  return Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute, v.second) - Math.floor(ms / 1000) * 1000;
}
/** UTC milliseconds of a wall-clock hour on a calendar date in a time zone. */
function zoned(y, m, d, h, tz) {
  const guess = Date.UTC(y, m, d, h);
  let t = guess - tzOffset(guess, tz);
  const again = guess - tzOffset(t, tz);
  if (again !== t) t = again;
  return t;
}

/**
 * Sessions (Monday to Friday, local dates) that overlap [from, to], in UTC seconds, sorted by start.
 * @returns {{ id: string, name: string, color: string, start: number, end: number }[]}
 */
export function sessionsBetween(from, to) {
  const out = [];
  const day0 = Math.floor(from / 86400) - 1, day1 = Math.floor(to / 86400) + 1;
  for (let day = day0; day <= day1; day++) {
    const date = new Date(day * 86400000);
    const y = date.getUTCFullYear(), m = date.getUTCMonth(), d = date.getUTCDate(), wd = date.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    for (const s of SESSIONS) {
      const start = zoned(y, m, d, s.open, s.tz) / 1000, end = zoned(y, m, d, s.close, s.tz) / 1000;
      if (end > from && start < to) out.push({ id: s.id, name: s.name, color: s.color, start, end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Which sessions are open at `now` (UTC seconds), and the next open or close.
 * @returns {{ open: { id: string, name: string, color: string, end: number }[], next: { name: string, kind: "open"|"close", at: number } | null }}
 */
export function sessionStatus(now) {
  const list = sessionsBetween(now - 86400, now + 4 * 86400);
  const open = list.filter((s) => s.start <= now && now < s.end).map((s) => ({ id: s.id, name: s.name, color: s.color, end: s.end }));
  let next = null;
  for (const s of list) {
    for (const [kind, at] of [["open", s.start], ["close", s.end]]) {
      if (at > now && (!next || at < next.at)) next = { name: s.name, kind, at };
    }
  }
  return { open, next };
}
