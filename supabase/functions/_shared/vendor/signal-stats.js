// GENERATED from packages/core/src/signal-stats.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// The measured track record of each signal the chart shows (signal-stats-data.js, written by
// scripts/signal-study.mjs from real candles: gold, silver, oil, BTC, ETH on every timeframe), and what follows from
// it: a verdict per signal and timeframe, and one conclusion built only from the signals that are live now and did
// better than a coin on their own timeframe and on a neighbouring one. Nothing here is an opinion: a signal without
// a measured edge says so.
import { SIGNAL_DATA } from "./signal-stats-data.js";

export const SIGNAL_STATS = SIGNAL_DATA;

const BARRIER = "giá đi tiếp 1,5 ATR theo hướng tín hiệu trước khi quay lại 1,5 ATR";
/** What each measured signal is, what counts as right, and the chart layer that draws it. */
export const SIGNAL_INFO = {
  structure: { label: "Gãy cấu trúc (gãy đáy / phá đỉnh)", goal: BARRIER, layer: "structure" },
  phase: { label: "Phá vỡ hộp sideway (giai đoạn thị trường)", goal: BARRIER, layer: "structure" },
  upthrust: { label: "Nến đảo chiều giảm tại EMA (bán)", goal: "chạm mục tiêu 2R trước điểm dừng", layer: "rejects" },
  spring: { label: "Nến đảo chiều tăng tại EMA (mua)", goal: "chạm mục tiêu 2R trước điểm dừng", layer: "rejects" },
  scalp: { label: "Scalp phân kỳ ẩn / hội tụ ẩn", goal: "R trung bình mỗi lệnh, chưa tính phí và spread", layer: "scalp" },
  div: { label: "Phân kỳ / hội tụ RSI", goal: BARRIER, layer: null },
  hiddenDiv: { label: "Phân kỳ ẩn / hội tụ ẩn RSI", goal: BARRIER, layer: null },
  candle: { label: "Mô hình nến", goal: BARRIER, layer: "candles" },
  wedge: { label: "Nêm nhỏ đã phá", goal: "chạm TP1 trước điểm dừng", layer: "wedges" },
  pattern: { label: "Mô hình giá đã phá", goal: "chạm mục tiêu trước khi về lại nến phá", layer: "chart" },
  wave4: { label: "Elliott: sau sóng 4 có sóng 5", goal: "vượt đỉnh sóng 3 trước khi thủng đỉnh sóng 1", layer: "elliott" },
  top: { label: "Elliott: sóng 5 xong → điều chỉnh", goal: "lùi 38,2% cả sóng trước khi vượt đỉnh sóng 5", layer: "elliott" },
  waveC: { label: "Elliott: B xong → sóng C vượt A", goal: "vượt đầu sóng A trước khi B đi quá xa", layer: "elliott" },
  resume: { label: "Elliott: sau A-B-C chạy tiếp", goal: "vượt đầu sóng B trước khi thủng đầu sóng C", layer: "elliott" },
};
export const SIGNAL_IDS = Object.keys(SIGNAL_INFO);
export const STAT_TFS = ["1m", "5m", "15m", "30m", "1h", "4h", "1D"];

/**
 * edge: better than a coin and in both halves of the history; worse: the reverse; few: under MIN_SAMPLE readings;
 * alone: an edge on this timeframe with none on either neighbouring timeframe, which nothing acts on.
 */
export const VERDICT_LABEL = { edge: "có lợi thế nhỏ", alone: "có lợi thế nhưng đứng lẻ", coin: "≈ đồng xu", worse: "kém đồng xu", few: "chưa đủ mẫu" };
/** Why a lone edge is set aside, in the words the interface shows. */
export const ALONE_NOTE = "Đứng lẻ: hai khung bên cạnh không có lợi thế, nên dễ là may rủi. Biểu đồ vẽ nhạt tín hiệu này và không tính nó vào kết luận.";
export const MIN_SAMPLE = 100;

const statTf = (tf) => (tf === "1d" ? "1D" : tf);
/** The measured cell of a signal on a timeframe: { n, rate, coin, r, z, h: [first 60%, last 40%], m: [markets up, all] }. */
export function signalStat(id, tf) {
  return SIGNAL_DATA.cells[id]?.[statTf(tf)] ?? null;
}

/**
 * A cell's verdict from its own figures. "edge" needs the hit rate two standard errors over the coin's (for scalp:
 * the mean R two standard errors over zero) and a positive edge in both halves of the histories, so one lucky
 * stretch is not enough. Never "alone": that takes the neighbouring timeframes (signalVerdict).
 */
export function verdictOf(cell) {
  if (!cell || cell.n < MIN_SAMPLE) return "few";
  const [a, b] = cell.h;
  if (cell.z >= 2 && a > 0 && b > 0) return "edge";
  if (cell.z <= -2 && a < 0 && b < 0) return "worse";
  return "coin";
}

/**
 * An edge that stands alone: the signal has one on this timeframe and on neither neighbouring timeframe. With about
 * a hundred cells a couple come out as an edge by luck, and luck does not line up across neighbours; a real effect
 * usually does (structure breaks hold from 30m to 1D).
 */
export function edgeAlone(id, tf) {
  const own = (t) => verdictOf(signalStat(id, t)) === "edge";
  const i = STAT_TFS.indexOf(statTf(tf));
  return i >= 0 && own(STAT_TFS[i]) && ![STAT_TFS[i - 1], STAT_TFS[i + 1]].some((t) => t && own(t));
}

/**
 * The verdict of a signal on a timeframe, which the chart, the conclusion and the alerts act on: the cell's own,
 * except that an edge standing alone is "alone" and counts for nothing.
 */
export const signalVerdict = (id, tf) => (edgeAlone(id, tf) ? "alone" : verdictOf(signalStat(id, tf)));

/**
 * The calendar time a timeframe's cells stand on: markets measured, and [shortest, longest] market in days, for the
 * signals read on the newest bars (`days`) and for structure breaks, read on the whole history (`structure`).
 */
export const tfSpan = (tf) => SIGNAL_DATA.spans?.[tf === "1d" ? "1D" : tf] ?? null;

const num = (v, d = 1) => v.toFixed(d).replace(".", ",");
const count = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
/** "đúng 39,6% · đồng xu 34,5% · 828 mẫu", or for scalp "thắng 44,8% · TB +0,11R mỗi lệnh (chưa tính phí) · 828 lệnh". */
export function statText(cell) {
  if (!cell) return "chưa đo";
  if (cell.coin == null) return `thắng ${num(cell.rate * 100)}% · TB ${cell.r >= 0 ? "+" : "−"}${num(Math.abs(cell.r), 2)}R mỗi lệnh (chưa tính phí) · ${count(cell.n)} lệnh`;
  return `đúng ${num(cell.rate * 100)}% · đồng xu ${num(cell.coin * 100)}% · ${count(cell.n)} mẫu`;
}

/**
 * A reversal candle at the EMA is measured two ways: by side and timeframe, and by side and how many of the four
 * confluence conditions held. The confluence cell speaks when it has an edge, otherwise the timeframe's.
 * @returns {{ cell: object|null, verdict: string, by: "confluence"|"tf" }}
 */
export function rejectStat(id, tf, confluence) {
  const byC = confluence == null ? null : SIGNAL_DATA.confluence?.[id]?.[confluence] ?? null;
  if (verdictOf(byC) === "edge") return { cell: byC, verdict: "edge", by: "confluence" };
  return { cell: signalStat(id, tf), verdict: signalVerdict(id, tf), by: "tf" };
}

/** The signals each chart layer draws. */
export const LAYER_SIGNALS = {
  chart: ["pattern"], wedges: ["wedge"], rejects: ["upthrust", "spring"], scalp: ["scalp"], candles: ["candle"],
  structure: ["structure"], elliott: ["wave4", "top", "waveC", "resume"],
};
/**
 * A layer's verdict on a timeframe: edge when one of its signals has one, alone when the best of them is a lone
 * edge, worse or few when all are, else coin.
 */
export function layerVerdict(layer, tf) {
  const ids = LAYER_SIGNALS[layer];
  if (!ids) return null;
  const v = ids.map((id) => signalVerdict(id, tf));
  if (v.includes("edge")) return "edge";
  if (v.includes("alone")) return "alone";
  if (v.every((x) => x === "few")) return "few";
  if (v.every((x) => x === "worse" || x === "few")) return "worse";
  return "coin";
}

/** Every measured cell, signal by signal and timeframe by timeframe, for the track-record table. */
export function scoreRows() {
  return SIGNAL_IDS.map((id) => ({
    id, ...SIGNAL_INFO[id], all: SIGNAL_DATA.all[id] ?? null,
    cells: STAT_TFS.map((tf) => ({ tf, cell: signalStat(id, tf), verdict: signalVerdict(id, tf) })),
  }));
}

/**
 * How many bars after a structure break the measured edge is still there (the study enters 1, 2 and 3 bars late on
 * the timeframes where breaks have an edge): a break older than this no longer counts as a live signal.
 */
export const STRUCTURE_LATE_BARS = (() => {
  let d = 0;
  while (d < 3 && verdictOf(SIGNAL_DATA.late?.[d + 1]) === "edge") d++;
  return d;
})();

/**
 * One reading from the signals that are live now. Only those whose measured verdict on their timeframe is "edge"
 * count; the rest, an edge that stands alone among its neighbouring timeframes included, are listed as ignored with
 * their numbers. A signal that repaints (the Elliott count) never counts.
 * @param {{ id: string, tf: string, dir: 1|-1, text: string, strong?: boolean, confluence?: number, repaints?: boolean }[]} active
 * @returns {{ state: "none"|"up"|"down"|"mixed",
 *   counted: { id: string, tf: string, dir: 1|-1, text: string, verdict: string, cell: object|null, stat: string }[],
 *   ignored: { id: string, tf: string, dir: 1|-1, text: string, verdict: string, cell: object|null, stat: string }[] }}
 */
export function conclusion(active) {
  const rows = active.map((a) => {
    const rej = a.confluence != null && (a.id === "upthrust" || a.id === "spring") ? rejectStat(a.id, a.tf, a.confluence) : null;
    let cell = rej ? rej.cell : signalStat(a.id, a.tf);
    const verdict = rej ? rej.verdict : signalVerdict(a.id, a.tf);
    // a break with the RSI past 30 / 70 its way: the figure measured for those, where breaks have an edge at all
    if (a.id === "structure" && a.strong && verdict === "edge" && SIGNAL_DATA.strong?.strong) cell = SIGNAL_DATA.strong.strong;
    return { ...a, cell, verdict, stat: statText(cell) };
  });
  const counted = rows.filter((r) => r.verdict === "edge" && !r.repaints);
  const up = counted.some((r) => r.dir > 0), down = counted.some((r) => r.dir < 0);
  return { state: up && down ? "mixed" : up ? "up" : down ? "down" : "none", counted, ignored: rows.filter((r) => !counted.includes(r)) };
}
