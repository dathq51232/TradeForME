// Scalp on hidden divergence (hội tụ ẩn / phân kỳ ẩn) between price and RSI, the same reading as the RSI indicator's
// markers (rsi-tools divergences). Each signal gets an entry, a stop and three targets sized by the swing of the moment
// (ATR, widened when volume spikes) and placed on the chart's own levels (key closes, earlier swing highs / lows), and
// is then followed bar by bar: one position at a time, a third off at each target, the stop to entry after TP1 and to
// TP1 after TP2. Everything is causal: a signal only uses bars up to the one that confirms it.
// A second way in, mode "early", enters at the close of the divergence's last candle, before the RSI pivot is confirmed
// (see earlyDivergences): the stop past the first pivot, one target at EARLY_RR.
// Pure functions over bars { time, open, high, low, close, volume }. A reading aid, not a recommendation.
import { atr as atrSeries, ema as emaOf, rsiOf } from "./indicators.js";
import { DIVERGENCE_NAMES, divergences, seriesPivots } from "./rsi-tools.js";
import { closeLevels } from "./patterns.js";

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A stop wider than this many ATR is a late entry: taken only with `maxRiskAtr` raised, and sized down by the account. */
export const WIDE_ATR = 3;
export const SCALP_NAMES = { buy: "Hội tụ ẩn · Mua", sell: "Phân kỳ ẩn · Bán" };
export const SCALP_STATUS = {
  pending: "Chờ khớp lệnh chờ", open: "Đang chạy", tp1: "Chạm TP1 rồi về hoà", tp2: "Chạm TP2, phần còn lại chốt ở TP1",
  tp3: "Chạm đủ TP3", tp: "Chạm TP", sl: "Dừng lỗ", cancelled: "Huỷ (không khớp)", timeout: "Hết giờ, đóng theo giá",
  lost: "Không rõ kết quả (trang đóng quá lâu)",
};
/** Bars a chart needs before a signal is taken: without EMA200 the trend filter lets everything through, and RSI and
 * ATR still carry the first bar of the window, so such a signal comes and goes as the window moves. */
export const SCALP_WARMUP = 200;
/** Mode "early": the one target, in R. */
export const EARLY_RR = 3.5;
const DEFAULTS = { mode: "confirm", rsiLength: 14, left: 5, right: 3, minGap: 5, maxGap: 60, minDiff: 1, trend: "ema", main: null, gate: null, expiry: 6, maxHold: 96, maxRiskAtr: 3, warmup: 0, forming: false };

/**
 * @param {object[]} bars
 * @param {{ mode?: "confirm"|"early", rsiLength?: number, left?: number, right?: number, minGap?: number, maxGap?: number, minDiff?: number,
 *   trend?: "ema"|"main"|"off", main?: (string|null)[], gate?: ((time: number) => number) | null, expiry?: number, maxHold?: number, maxRiskAtr?: number,
 *   warmup?: number, forming?: boolean }} [opts]
 *   mode: "confirm" waits for the pivot, "early" enters on the pivot candle itself (`right` then only confirms the first pivot);
 *   left/right: RSI pivot bars each side (a signal is known `right` bars after the divergence ends); trend "ema" keeps
 *   buys with EMA50 over EMA200 and sells under it, "main" uses `main` (the higher timeframe's trend per bar);
 *   gate: the main trend (big-trend.js) at a bar, 1 / -1 / 0: only signals on its side are taken;
 *   expiry: bars a limit entry waits; maxHold: bars a trade may last; maxRiskAtr: wider stops are skipped (Infinity
 *   when position size follows the account: a wide stop is then taken with a smaller volume, see positionSize);
 *   warmup: no signal before this bar (SCALP_WARMUP); forming: the last bar has not closed, so it gives no signal
 * @returns {{ dir: 1|-1, name: string, i1: number, i2: number, p1: number, p2: number, r1: number, r2: number,
 *   divTime: number, time1: number, trend: "with"|"against"|"flat", trendNote: string, i: number, time: number, entryType: "market"|"limit", entry: number, sl: number, tps: number[],
 *   tpSource: ("level"|"swing"|"R")[], atr: number, volRatio: number, risk: number, reasons: string[],
 *   status: keyof typeof SCALP_STATUS, fillTime: number|null, exitTime: number|null, hits: number, r: number|null }[]} oldest first
 */
export function hiddenDivScalp(bars, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const read = reader(bars, o);
  if (!read) return [];
  const last = bars.length - (o.forming ? 2 : 1);
  const out = [];
  let busyUntil = -1;   // one position at a time: the bar the last trade ended on
  for (const d of read.divs) {
    if (d.confirmed < o.warmup || d.confirmed > last || d.confirmed <= busyUntil) continue;
    const t = read.trade(d);
    if (!t) continue;
    busyUntil = follow(bars, t, o, t.i + 1, last);
    out.push(o.forming ? withForming(t, bars[last + 1], o) : t);
  }
  return out;
}

/**
 * Hidden divergences read at the close of their second pivot's candle, when the RSI beats the `left` bars before it but
 * nobody knows yet whether the next ones go further (about two in three do). The candle runs into the pivot: up for a
 * sell, down for a buy. The first pivot is the latest one already confirmed. Same shape as divergences().
 */
function earlyDivergences(bars, rsi, { left, right, minGap, maxGap, minDiff }) {
  const pivots = seriesPivots(rsi, left, right), out = [];
  for (const kind of ["H", "L"]) {
    const g = kind === "H" ? 1 : -1, pts = pivots.filter((p) => p.kind === kind);
    const price = (i) => (g > 0 ? bars[i].high : bars[i].low);
    let k = -1;
    for (let i = left; i < bars.length; i++) {
      while (k + 1 < pts.length && pts[k + 1].i + right <= i) k++;
      const a = pts[k];
      if (!a || i - a.i < minGap || i - a.i > maxGap) continue;
      if (g * (rsi[i] - a.v) < minDiff || g * (price(i) - price(a.i)) >= 0 || g * (bars[i].close - bars[i].open) <= 0) continue;
      let beats = true;
      for (let m = 1; m <= left && beats; m++) if (!(g * (rsi[i] - rsi[i - m]) > 0)) beats = false;
      if (!beats) continue;
      const type = g > 0 ? "hiddenBear" : "hiddenBull";
      out.push({ kind: type, name: DIVERGENCE_NAMES[type], i1: a.i, i2: i, p1: price(a.i), p2: price(i), r1: a.v, r2: rsi[i], confirmed: i });
    }
  }
  return out;
}

/** The hidden divergences of `bars` by the bar that confirms them, and `trade(d)`: the trade one gives, or null. */
function reader(bars, { mode, rsiLength, left, right, minGap, maxGap, minDiff, trend, main, gate, maxRiskAtr }) {
  const n = bars.length;
  if (n < 60) return null;
  const closes = bars.map((b) => b.close);
  const rsi = rsiOf(closes, rsiLength);
  const atr = atrSeries(bars);
  const e50 = emaOf(closes, 50), e200 = emaOf(closes, 200);
  const early = mode === "early";
  const divs = (early ? earlyDivergences(bars, rsi, { left, right, minGap, maxGap, minDiff }) : divergences(bars, rsi, { left, right, minGap, maxGap, minDiff, hidden: true }))
    .filter((d) => d.kind === "hiddenBull" || d.kind === "hiddenBear")
    .sort((a, b) => a.confirmed - b.confirmed);
  const trade = (d) => {
    const s = d.confirmed, dir = d.kind === "hiddenBull" ? 1 : -1;
    const a = atr[s];
    if (s >= n || !finite(a) || a <= 0) return null;
    if (gate && gate(bars[s].time) !== dir) return null;
    if (trend === "ema" && finite(e200[s]) && (dir > 0 ? !(e50[s] > e200[s]) : !(e50[s] < e200[s]))) return null;
    if (trend === "main" && main && main[s] !== (dir > 0 ? "up" : "down")) return null;
    // with or against the trend, read the same way the filter does ("main" when given, else EMA50 against EMA200),
    // so a trade let through with the filter off still says which side it is on
    let up = null, basis;
    if (main && main[s]) { up = main[s] === "up" ? true : main[s] === "down" ? false : null; basis = `xu hướng chính ${up == null ? "đi ngang" : up ? "tăng" : "giảm"}`; }
    else if (finite(e50[s]) && finite(e200[s])) { up = e50[s] > e200[s]; basis = `EMA50 ${up ? "trên" : "dưới"} EMA200`; }
    else basis = "chưa đủ nến cho EMA200";
    const tr = up == null ? "flat" : up === dir > 0 ? "with" : "against";
    const trendNote = `${tr === "with" ? "Thuận xu hướng" : tr === "against" ? "Ngược xu hướng" : "Không rõ xu hướng"} (${basis})`;

    // the swing of the moment: volume from the divergence's end to the signal against the 20 bars before it
    let vmax = 0, vs = 0, vn = 0;
    for (let k = d.i2; k <= s; k++) vmax = Math.max(vmax, bars[k].volume || 0);
    for (let k = Math.max(0, d.i2 - 20); k < d.i2; k++) { vs += bars[k].volume || 0; vn++; }
    const volRatio = vn && vs > 0 ? vmax / (vs / vn) : 1;
    const kv = clamp(volRatio, 0.7, 2.5);
    const reasons = [
      dir > 0
        ? `${d.name} (RSI): giá đáy sau cao hơn đáy trước, RSI đáy sau thấp hơn (${d.r1.toFixed(0)} → ${d.r2.toFixed(0)}): lực bán yếu, xu hướng tăng tiếp diễn`
        : `${d.name} (RSI): giá đỉnh sau thấp hơn đỉnh trước, RSI đỉnh sau cao hơn (${d.r1.toFixed(0)} → ${d.r2.toFixed(0)}): lực mua yếu, xu hướng giảm tiếp diễn`,
      trendNote,
    ];
    const base = { dir, name: dir > 0 ? SCALP_NAMES.buy : SCALP_NAMES.sell, i1: d.i1, i2: d.i2, p1: d.p1, p2: d.p2, r1: d.r1, r2: d.r2,
      divTime: bars[d.i2].time, time1: bars[d.i1].time, trend: tr, trendNote, i: s, time: bars[s].time, atr: a, volRatio, reasons,
      exitTime: null, hits: 0, r: null,
      // where following it stands: the last closed bar read, bars waited for the fill and held since, R banked so far
      walk: { at: bars[s].time, wait: 0, held: 0, done: 0 } };
    if (early) {
      // past the first pivot the divergence is no longer one, so the stop goes there; past the second, still so close
      // that the usual overshoot of a pivot not confirmed yet would take it out
      const entry = bars[s].close, sl = d.p1 - dir * 0.15 * a, risk = dir * (entry - sl);
      if (risk < 0.3 * a || risk > maxRiskAtr * a) return null;
      reasons.push(`Vào sớm: vào ngay khi nến ${dir > 0 ? "đáy" : "đỉnh"} đóng, ${dir > 0 ? "đáy" : "đỉnh"} RSI chưa được xác nhận (khoảng 2/3 số lần RSI còn đi tiếp)`,
        `SL qua ${dir > 0 ? "đáy" : "đỉnh"} thứ nhất của phân kỳ (${d.p1.toFixed(2)}), một TP ở ${EARLY_RR}R`);
      if (risk > WIDE_ATR * a) reasons.push(`SL xa ${(risk / a).toFixed(1)} ATR: giữ lệnh, giảm khối lượng theo % vốn`);
      return { ...base, early: true, entryType: "market", entry, sl, tps: [entry + dir * EARLY_RR * risk], tpSource: ["R"], risk, status: "open", fillTime: bars[s].time };
    }
    // the stop sits past the divergence's extreme, with more room when volume (and so the swing) is bigger
    const sl = d.p2 - dir * (0.15 + 0.1 * kv) * a;
    // a volume spike leaves a wide bar: wait for a pullback (limit) instead of chasing its close
    const c = bars[s].close;
    let entryType = "market", entry = c;
    if (volRatio >= 1.5) {
      entryType = "limit";
      entry = c - dir * 0.25 * kv * a;
      if (dir * (entry - sl) < 0.4 * a) entry = sl + dir * 0.4 * a;
      if (dir * (entry - c) >= 0) { entryType = "market"; entry = c; }
    }
    reasons.push(entryType === "limit" ? `Volume gấp ${volRatio.toFixed(1)}× trung bình: chờ hồi về ${entry.toFixed(2)} (lệnh chờ)`
      : `Volume ${volRatio.toFixed(1)}× trung bình: vào theo giá đóng nến`);
    if (dir * (c - sl) <= 0) return null;                                    // the close is already past the stop
    let risk = dir * (entry - sl);
    if (risk < 0.3 * a) risk = 0.3 * a;
    const stop = entry - dir * risk;
    if (risk > maxRiskAtr * a) return null;                                  // too wide for a scalp
    if (risk > WIDE_ATR * a) reasons.push(`SL xa ${(risk / a).toFixed(1)} ATR (giá đã chạy trước khi xác nhận): giữ lệnh, giảm khối lượng theo % vốn`);

    // targets: the chart's levels beyond entry (at least 0.8R away, 0.3 ATR apart), filled up with 1R / 2R / 3R
    const cands = [];
    for (const l of closeLevels(bars.slice(0, s + 1), { max: 8 })) cands.push({ p: l.price, src: "level" });
    for (let k = Math.max(left, s - 150); k <= s - right; k++) {
      let ok = true;
      for (let m = 1; m <= right && ok; m++) {
        if (dir > 0 ? bars[k - m].high >= bars[k].high || bars[k + m].high > bars[k].high : bars[k - m].low <= bars[k].low || bars[k + m].low < bars[k].low) ok = false;
      }
      if (ok) cands.push({ p: dir > 0 ? bars[k].high : bars[k].low, src: "swing" });
    }
    const tps = [], src = [];
    for (const q of cands.filter((q) => dir * (q.p - entry) >= 0.8 * risk).sort((x, y) => dir * (x.p - y.p))) {
      if (tps.length >= 3) break;
      if (tps.length && dir * (q.p - tps[tps.length - 1]) < 0.3 * a) continue;
      tps.push(q.p); src.push(q.src);
    }
    for (let m = 1; tps.length < 3; m++) {
      const p = entry + dir * m * risk;
      if (tps.length && dir * (p - tps[tps.length - 1]) < 0.5 * risk) continue;
      tps.push(p); src.push("R");
    }

    const market = entryType === "market";
    return { ...base, entryType, entry, sl: stop, tps, tpSource: src, risk,
      status: market ? "open" : "pending", fillTime: market ? bars[s].time : null };
  };
  return { divs, trade };
}

/** One more bar for a waiting or running trade; true when it ends on it. `live`: the bar is still forming (no close yet). */
function step(t, b, { expiry, maxHold }, live = false) {
  const dir = t.dir, w = t.walk, n = t.tps.length;     // an equal part off at each target
  if (t.status === "pending") {
    w.wait++;
    const touched = w.wait <= expiry && (dir > 0 ? b.low <= t.entry : b.high >= t.entry);
    if (!touched) {
      if (w.wait <= expiry && !(dir > 0 ? b.low <= t.sl : b.high >= t.sl)) return false;   // still waiting
      t.status = "cancelled"; t.exitTime = b.time; t.r = 0;
      return true;
    }
    t.status = "open"; t.fillTime = b.time; w.held = 0;   // a limit filled on this bar may already run on it
  } else w.held++;
  const R = (p) => (dir * (p - t.entry)) / t.risk;
  const stop = () => (t.hits === 0 ? t.sl : t.hits === 1 ? t.entry : t.tps[t.hits - 2]);
  if (dir > 0 ? b.low <= stop() : b.high >= stop()) {     // the stop first when a bar touches both
    t.r = w.done + ((n - t.hits) / n) * R(stop());
    t.status = t.hits === 0 ? "sl" : t.hits === 1 ? "tp1" : "tp2";
    t.exitTime = b.time;
    return true;
  }
  while (t.hits < n && (dir > 0 ? b.high >= t.tps[t.hits] : b.low <= t.tps[t.hits])) {
    w.done += R(t.tps[t.hits]) / n;
    t.hits++;
  }
  if (t.hits === n) { t.r = w.done; t.status = n === 1 ? "tp" : "tp3"; t.exitTime = b.time; return true; }
  if (!live && w.held >= maxHold) {
    t.r = w.done + ((n - t.hits) / n) * R(b.close);
    t.status = "timeout"; t.exitTime = b.time;
    return true;
  }
  return false;
}

const isLive = (t) => t.status === "pending" || t.status === "open";

/** Walks the trade over bars `from`..`last`; returns the bar it ended on (`last` when still live). */
function follow(bars, t, o, from, last) {
  for (let k = from; k <= last; k++) {
    const end = step(t, bars[k], o);
    t.walk.at = bars[k].time;
    if (end) return k;
  }
  return last;
}

/** The trade as it stands with the forming candle on top; the kept one is left as it is. */
function withForming(t, bar, o) {
  if (!isLive(t) || bar.time <= t.walk.at) return t;
  const x = { ...t, walk: { ...t.walk } };
  step(x, bar, o, true);
  return x;
}

/** Index of the bar at `time`, -1 when it is not in `bars`. */
function indexOfTime(bars, time) {
  let lo = 0, hi = bars.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].time === time) return m;
    if (bars[m].time < time) lo = m + 1; else hi = m - 1;
  }
  return -1;
}

/**
 * The scalp trades as a book that is only ever added to. hiddenDivScalp reads the whole window again each time, so a
 * trade shown earlier can come out with another entry, or not at all: the last candle is still moving, the window has
 * slid (EMA200, RSI and "one position at a time" all start from its first bar), or the prices were converted to USD
 * again at another rate. Here
 *   - a signal is taken only when the candle that confirms the divergence has closed (the last bar counts as forming);
 *   - from then on its entry, stop and targets are the ones of that moment, whatever is loaded later;
 *   - each closed candle moves a running trade once, and no trade is ever added before the last candle already read.
 * @param {object[]} bars  the last one still forming
 * @param {{ seen: number, trades: object[] } | null} prev  the book as this function last returned it
 * @param {Parameters<typeof hiddenDivScalp>[1] & { keep?: number }} [opts]  keep: trades held at most
 * @returns {{ book: { seen: number, trades: object[] }, trades: object[] }} book: to keep (`prev` itself when no candle
 *   closed since); trades: to show, the running one with the forming candle played, i / i1 / i2 as indexes into `bars`
 *   (-1 when older than them)
 */
export function scalpBook(bars, prev, opts = {}) {
  const o = { ...DEFAULTS, warmup: SCALP_WARMUP, ...opts };
  const n = bars.length, last = n - 2;
  let book = prev ?? { seen: 0, trades: [] };
  if (last >= 0 && bars[last].time > book.seen) {
    const trades = book.trades.slice();
    let busy = -Infinity;                               // the time the last trade ended on
    const k = trades.length - 1;
    if (k >= 0 && isLive(trades[k])) {
      const t = (trades[k] = { ...trades[k], walk: { ...trades[k].walk } });
      if (bars[0].time > t.walk.at) {                   // closed candles are missing in between: how it went is unknown
        const own = indexOfTime(bars, t.walk.at + (bars[1].time - bars[0].time));
        if (own < 0) { t.status = "lost"; t.exitTime = t.walk.at; }
      }
      if (isLive(t)) {
        let from = 0;
        while (from <= last && bars[from].time <= t.walk.at) from++;
        follow(bars, t, o, from, last);
      }
    }
    const tail = trades[k];
    if (tail) busy = isLive(tail) ? Infinity : tail.exitTime;
    if (busy < Infinity) {
      const read = reader(bars, o);
      for (const d of read?.divs ?? []) {
        const s = d.confirmed;
        if (s < o.warmup || s > last || bars[s].time <= book.seen || bars[s].time <= busy) continue;
        const t = read.trade(d);
        if (!t) continue;
        follow(bars, t, o, s + 1, last);
        trades.push(t);
        if (isLive(t)) break;
        busy = t.exitTime;
      }
    }
    book = { seen: bars[last].time, trades: trades.slice(-(o.keep ?? 80)) };
  }
  const shown = book.trades.map((t) => ({
    ...(n ? withForming(t, bars[n - 1], o) : t), i: indexOfTime(bars, t.time), i1: indexOfTime(bars, t.time1), i2: indexOfTime(bars, t.divTime),
  }));
  return { book, trades: shown };
}

/** Totals over trades: count, wins (r > 0), losses (r < 0), sum and average of the closed ones' R. */
export function scalpStats(trades) {
  const closed = trades.filter((t) => t.r != null && t.status !== "cancelled");
  const total = closed.reduce((s, t) => s + t.r, 0);
  return {
    n: trades.length, closed: closed.length, wins: closed.filter((t) => t.r > 0.001).length, losses: closed.filter((t) => t.r < -0.001).length,
    totalR: total, avgR: closed.length ? total / closed.length : null,
  };
}

/**
 * Lots for a trade that loses `riskPct`% of `balance` at its stop: `risk` price units to the stop, `contract` units per
 * lot (100 oz of gold, 1 BTC...). Rounded down to the lot `step`; below `minLot` the smallest lot is taken and
 * `overRisk` says it risks more than asked. Null without a balance, a percentage, a contract size or a risk.
 * @returns {{ lots: number, riskCash: number, targetCash: number, pct: number, overRisk: boolean } | null}
 */
export function positionSize(risk, { balance, riskPct, contract, step = 0.01, minLot = 0.01 }) {
  if (!(balance > 0) || !(riskPct > 0) || !(contract > 0) || !(risk > 0)) return null;
  const targetCash = (balance * riskPct) / 100;
  const raw = targetCash / (risk * contract);
  let lots = Math.floor(raw / step + 1e-9) * step;
  const overRisk = lots < minLot;
  if (overRisk) lots = minLot;
  lots = Math.round(lots / step) * step;
  const riskCash = lots * risk * contract;
  return { lots: Number(lots.toFixed(8)), riskCash, targetCash, pct: (riskCash / balance) * 100, overRisk };
}
