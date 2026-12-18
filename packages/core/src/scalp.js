// Scalp on hidden divergence (hội tụ ẩn / phân kỳ ẩn) between price and RSI, the same reading as the RSI indicator's
// markers (rsi-tools divergences). Each signal gets an entry, a stop and three targets sized by the swing of the moment
// (ATR, widened when volume spikes) and placed on the chart's own levels (key closes, earlier swing highs / lows), and
// is then followed bar by bar: one position at a time, a third off at each target, the stop to entry after TP1 and to
// TP1 after TP2. Everything is causal: a signal only uses bars up to the one that confirms it.
// Pure functions over bars { time, open, high, low, close, volume }. A reading aid, not a recommendation.
import { atr as atrSeries, ema as emaOf, rsiOf } from "./indicators.js";
import { divergences } from "./rsi-tools.js";
import { closeLevels } from "./patterns.js";

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A stop wider than this many ATR is a late entry: taken only with `maxRiskAtr` raised, and sized down by the account. */
export const WIDE_ATR = 3;
export const SCALP_NAMES = { buy: "Hội tụ ẩn · Mua", sell: "Phân kỳ ẩn · Bán" };
export const SCALP_STATUS = {
  pending: "Chờ khớp lệnh chờ", open: "Đang chạy", tp1: "Chạm TP1 rồi về hoà", tp2: "Chạm TP2, phần còn lại chốt ở TP1",
  tp3: "Chạm đủ TP3", sl: "Dừng lỗ", cancelled: "Huỷ (không khớp)", timeout: "Hết giờ, đóng theo giá",
};

/**
 * @param {object[]} bars
 * @param {{ rsiLength?: number, left?: number, right?: number, minGap?: number, maxGap?: number, minDiff?: number,
 *   trend?: "ema"|"main"|"off", main?: (string|null)[], expiry?: number, maxHold?: number, maxRiskAtr?: number }} [opts]
 *   left/right: RSI pivot bars each side (a signal is known `right` bars after the divergence ends); trend "ema" keeps
 *   buys with EMA50 over EMA200 and sells under it, "main" uses `main` (the higher timeframe's trend per bar);
 *   expiry: bars a limit entry waits; maxHold: bars a trade may last; maxRiskAtr: wider stops are skipped (Infinity
 *   when position size follows the account: a wide stop is then taken with a smaller volume, see positionSize)
 * @returns {{ dir: 1|-1, name: string, i1: number, i2: number, p1: number, p2: number, r1: number, r2: number,
 *   divTime: number, time1: number, trend: "with"|"against"|"flat", trendNote: string, i: number, time: number, entryType: "market"|"limit", entry: number, sl: number, tps: number[],
 *   tpSource: ("level"|"swing"|"R")[], atr: number, volRatio: number, risk: number, reasons: string[],
 *   status: keyof typeof SCALP_STATUS, fillTime: number|null, exitTime: number|null, hits: number, r: number|null }[]} oldest first
 */
export function hiddenDivScalp(bars, opts = {}) {
  const { rsiLength = 14, left = 5, right = 3, minGap = 5, maxGap = 60, minDiff = 1, trend = "ema", main = null,
    expiry = 6, maxHold = 96, maxRiskAtr = 3 } = opts;
  const n = bars.length;
  if (n < 60) return [];
  const closes = bars.map((b) => b.close);
  const rsi = rsiOf(closes, rsiLength);
  const atr = atrSeries(bars);
  const e50 = emaOf(closes, 50), e200 = emaOf(closes, 200);
  const divs = divergences(bars, rsi, { left, right, minGap, maxGap, minDiff, hidden: true })
    .filter((d) => d.kind === "hiddenBull" || d.kind === "hiddenBear")
    .sort((a, b) => a.confirmed - b.confirmed);
  const out = [];
  let busyUntil = -1;   // one position at a time: the bar the last trade ended on
  for (const d of divs) {
    const s = d.confirmed, dir = d.kind === "hiddenBull" ? 1 : -1;
    if (s >= n || s <= busyUntil) continue;
    const a = atr[s];
    if (!finite(a) || a <= 0) continue;
    if (trend === "ema" && finite(e200[s]) && (dir > 0 ? !(e50[s] > e200[s]) : !(e50[s] < e200[s]))) continue;
    if (trend === "main" && main && main[s] !== (dir > 0 ? "up" : "down")) continue;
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
    if (dir * (c - sl) <= 0) continue;                                       // the close is already past the stop
    let risk = dir * (entry - sl);
    if (risk < 0.3 * a) risk = 0.3 * a;
    const stop = entry - dir * risk;
    if (risk > maxRiskAtr * a) continue;                                     // too wide for a scalp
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

    const t = { dir, name: dir > 0 ? SCALP_NAMES.buy : SCALP_NAMES.sell, i1: d.i1, i2: d.i2, p1: d.p1, p2: d.p2, r1: d.r1, r2: d.r2,
      divTime: bars[d.i2].time, time1: bars[d.i1].time, trend: tr, trendNote, i: s, time: bars[s].time, entryType, entry, sl: stop, tps, tpSource: src, atr: a, volRatio, risk, reasons,
      status: "pending", fillTime: null, exitTime: null, hits: 0, r: null };
    busyUntil = follow(bars, t, { expiry, maxHold });
    out.push(t);
  }
  return out;
}

/** Walks the trade forward from the bar after its signal; returns the bar it ended on (n - 1 when still live). */
function follow(bars, t, { expiry, maxHold }) {
  const n = bars.length, dir = t.dir;
  let k = t.i + 1, fill = t.entryType === "market" ? t.i : -1;
  if (fill < 0) {
    for (; k < n && k <= t.i + expiry; k++) {
      if (dir > 0 ? bars[k].low <= t.entry : bars[k].high >= t.entry) { fill = k; break; }
      if (dir > 0 ? bars[k].low <= t.sl : bars[k].high >= t.sl) break;
    }
    if (fill < 0) {
      if (k >= n) return n - 1;                       // still waiting
      t.status = "cancelled"; t.exitTime = bars[Math.min(n - 1, k)].time; t.r = 0;
      return Math.min(n - 1, k);
    }
  }
  t.fillTime = bars[fill].time;
  t.status = "open";
  let stop = t.sl, done = 0;                          // R banked by the thirds already closed
  const R = (p) => (dir * (p - t.entry)) / t.risk;
  // a limit filled on bar `fill` may already run on that bar; a market fill starts on the next one
  for (k = t.entryType === "market" ? fill + 1 : fill; k < n; k++) {
    const b = bars[k];
    if (dir > 0 ? b.low <= stop : b.high >= stop) {   // the stop first when a bar touches both
      t.r = done + ((3 - t.hits) / 3) * R(stop);
      t.status = t.hits === 0 ? "sl" : t.hits === 1 ? "tp1" : "tp2";
      t.exitTime = b.time;
      return k;
    }
    while (t.hits < 3 && (dir > 0 ? b.high >= t.tps[t.hits] : b.low <= t.tps[t.hits])) {
      done += R(t.tps[t.hits]) / 3;
      t.hits++;
      stop = t.hits === 1 ? t.entry : t.tps[t.hits - 2];
    }
    if (t.hits === 3) { t.r = done; t.status = "tp3"; t.exitTime = b.time; return k; }
    if (k - fill >= maxHold) {
      t.r = done + ((3 - t.hits) / 3) * R(b.close);
      t.status = "timeout"; t.exitTime = b.time;
      return k;
    }
  }
  return n - 1;                                       // still open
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
