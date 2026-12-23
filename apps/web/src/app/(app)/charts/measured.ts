import { tfSeconds } from "@qt/shared/market";
import type { CandlePattern, ChartPattern, MaRejection, MicroWedge } from "@qt/core/patterns";
import type { ElliottCount } from "@qt/core/elliott";
import type { ScalpTrade } from "@qt/core/scalp";
import { elliottPredictions } from "@qt/core/signal-test";
import {
  ALONE_NOTE, LAYER_SIGNALS, SIGNAL_INFO, SIGNAL_STATS, STRUCTURE_LATE_BARS, VERDICT_LABEL, layerVerdict, signalStat, signalVerdict, statText, verdictOf,
  type ActiveSignal, type SignalId, type StatCell, type Verdict,
} from "@qt/core/signal-stats";
import { LAYER_KEYS, layerStyleOf, type LayerKey, type LayerStyle } from "./chart-overlay";
import type { BoardRead } from "./structure-board";

// What is live on the chart right now, in the shape the measured conclusion judges (@qt/core/signal-stats), and how
// the measurement shows in the interface: a signal that did no better than a coin on the open timeframe, or whose
// edge there stands alone among the neighbouring timeframes, is dimmed and says so.

/** A reading whose last candle closed this many bars ago or less is still live (the study enters on that close). */
export const LIVE_BARS = 2;
/** How much of its strength a layer keeps on a timeframe where its signals did no better than a coin. */
const DIM = 0.4;

export const VERDICT_SHORT: Record<Verdict, string> = { edge: "lợi thế nhỏ", alone: "lợi thế lẻ", coin: "≈ đồng xu", worse: "kém đồng xu", few: "ít mẫu" };

export const REPAINT_NOTE = SIGNAL_STATS.elliottRepaintPer100 != null
  ? `Số đếm Elliott bị vẽ lại khoảng ${Math.round(SIGNAL_STATS.elliottRepaintPer100)} lần trên 100 lần đọc: không tính vào kết luận.`
  : "";

/** "Đo thực tế ở 1H: đúng 52,2% · đồng xu 49,5% · 4.945 mẫu → có lợi thế nhỏ", and for a lone edge why it is set aside. */
export const measuredLine = (cell: StatCell | null, verdict: Verdict, where: string) =>
  `Đo thực tế ${where}: ${statText(cell)} → ${VERDICT_LABEL[verdict]}${verdict === "alone" ? `\n${ALONE_NOTE}` : ""}`;

/** One line per signal of a layer on a timeframe, for a tooltip. */
export function layerLines(layer: string, tf: string, label: string): string[] {
  return (LAYER_SIGNALS[layer] ?? []).map((id) => {
    return `${SIGNAL_INFO[id].label}, ${label}: ${statText(signalStat(id, tf))} → ${VERDICT_LABEL[signalVerdict(id, tf)]}`;
  });
}

/** The reversal-candle rows with a measured edge whatever the timeframe: side and conditions met ("bán 4/4"). */
export const REJECT_EDGE = (["upthrust", "spring"] as const).flatMap((side) => Object.entries(SIGNAL_STATS.confluence[side])
  .flatMap(([n, cell]) => (cell && verdictOf(cell) === "edge" ? [{ text: `${side === "upthrust" ? "bán" : "mua"} ${n}/4`, cell }] : [])));
export const REJECT_EDGE_ROWS = REJECT_EDGE.map((r) => r.text);

/**
 * What a layer's signals scored on the open timeframe, as the small tag beside the layer's switch. The reversal
 * zones are judged zone by zone (by side and conditions met), and the Elliott count is redrawn too often to count.
 */
export function layerTag(layer: string, tf: string, label: string): { text: string; tone: Verdict; title: string } | null {
  const v = layerVerdict(layer, tf);
  if (!v) return null;
  const lines = [...layerLines(layer, tf, label), ...(v === "alone" ? [ALONE_NOTE] : [])];
  if (layer === "rejects" && v !== "edge" && REJECT_EDGE_ROWS.length) {
    return { text: `lợi thế khi ${REJECT_EDGE_ROWS.join(", ")}`, tone: "edge", title: [...lines, `Gộp mọi khung, có lợi thế nhỏ khi: ${REJECT_EDGE_ROWS.join(", ")} điều kiện hợp lưu. Mỗi vùng ghi rõ số đo của nó.`].join("\n") };
  }
  if (layer === "elliott") return { text: `${VERDICT_SHORT[v]} ở ${label}, hay vẽ lại`, tone: v, title: [...lines, REPAINT_NOTE].join("\n") };
  return { text: `${VERDICT_SHORT[v]} ở ${label}`, tone: v, title: lines.join("\n") };
}

/** The layer styles with every layer whose signals did no better than a coin on `tf`, or whose only edge there stands alone, drawn fainter. */
export function dimLayers(styles: Partial<Record<LayerKey, LayerStyle>> | undefined, tf: string): Partial<Record<LayerKey, LayerStyle>> | undefined {
  const out: Partial<Record<LayerKey, LayerStyle>> = { ...styles };
  let any = false;
  for (const k of LAYER_KEYS) {
    const v = layerVerdict(k, tf);
    // the reversal zones are judged one by one (side and conditions met), so their layer keeps its strength; the
    // scalp's entry, stop and targets are read as numbers, so they stay as they are and only say what was measured
    if (!v || v === "edge" || k === "scalp" || (k === "rejects" && REJECT_EDGE_ROWS.length)) continue;
    const st = layerStyleOf(k, styles);
    out[k] = { ...st, opacity: st.opacity * DIM };
    any = true;
  }
  return any ? out : styles;
}

/**
 * The signals that are live now: structure breaks and phase breakouts on every board timeframe, and on the open
 * timeframe whatever the layers that are on have just read. Breaks count only once a candle has closed past the
 * level, and only for as many bars as the edge was measured to last.
 */
export function activeSignals(o: {
  tf: string; tfLabel: string; read: BoardRead[]; lastTime: number; bars: number; fmt: (v: number) => string;
  rejects: MaRejection[]; wedges: MicroWedge[]; patterns: ChartPattern[]; candle: CandlePattern | undefined; scalp: ScalpTrade[];
  elliott: ElliottCount | null;
}): ActiveSignal[] {
  const out: ActiveSignal[] = [];
  for (const r of o.read) {
    const last = r.st?.last;
    if (last && last.ago >= 1 && last.ago <= Math.max(1, STRUCTURE_LATE_BARS)) {
      out.push({ id: "structure", tf: r.tf, dir: last.dir, strong: last.rsi.strong,
        text: `${last.dir < 0 ? "Gãy đáy" : "Phá đỉnh"} ${r.label} ${o.fmt(last.level)}${last.rsi.strong ? " · RSI mạnh" : ""}` });
    }
    const e = r.phase?.last;
    if (e && (e.type === "breakUp" || e.type === "breakDown") && r.lastTime && r.lastTime - e.time <= LIVE_BARS * tfSeconds(r.tf)) {
      out.push({ id: "phase", tf: r.tf, dir: e.dir, text: `Phá vỡ hộp ${e.dir > 0 ? "lên" : "xuống"} ${r.label} ${o.fmt(e.level)}` });
    }
  }
  const fresh = (t: number) => o.lastTime > 0 && o.lastTime - t <= LIVE_BARS * tfSeconds(o.tf);
  for (const r of o.rejects) {
    if (r.stage !== "confirmed" || !fresh(r.zone.end)) continue;
    out.push({ id: r.bias < 0 ? "upthrust" : "spring", tf: o.tf, dir: r.bias, confluence: r.confluence, text: `${r.name} ${o.tfLabel} · hợp lưu ${r.confluence}/${r.checks.length}` });
  }
  for (const w of o.wedges) if (w.stage === "broken" && fresh(w.end)) out.push({ id: "wedge", tf: o.tf, dir: w.bias, text: `${w.name} đã phá ${o.tfLabel}` });
  for (const p of o.patterns) {
    if ((p.status === "breakoutUp" || p.status === "breakoutDown") && fresh(p.end)) {
      out.push({ id: "pattern", tf: o.tf, dir: p.status === "breakoutUp" ? 1 : -1, text: `${p.name} đã phá ${p.status === "breakoutUp" ? "lên" : "xuống"} ${o.tfLabel}` });
    }
  }
  if (o.candle && o.candle.bias !== 0) out.push({ id: "candle", tf: o.tf, dir: o.candle.bias, text: `Nến ${o.candle.name} ${o.tfLabel}` });
  for (const t of o.scalp) {
    if (t.early) continue;   // the measured figures are those of confirmed entries
    if ((t.status === "pending" || t.status === "open") && t.i >= o.bars - 1 - LIVE_BARS) out.push({ id: "scalp", tf: o.tf, dir: t.dir, text: `${t.name} ${o.tfLabel}` });
  }
  for (const p of elliottPredictions(o.elliott)) out.push({ id: p.kind, tf: o.tf, dir: p.dir, text: `Elliott ${o.tfLabel}: ${p.label}`, repaints: true });
  return out;
}

/** The verdict a chip shows for a signal on the open timeframe. */
export function chipVerdict(id: SignalId, tf: string): { verdict: Verdict; cell: StatCell | null } {
  return { verdict: signalVerdict(id, tf), cell: signalStat(id, tf) };
}
