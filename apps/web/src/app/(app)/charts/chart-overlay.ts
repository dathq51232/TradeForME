// Canvas overlay for the price pane (Lightweight Charts v5 series primitive): user drawings, the shape being
// drawn, the selected shape's handles, and economic events as vertical markers.
// Points are stored as (unix seconds, price). Times between bars or beyond the last bar are placed by
// interpolating on the bar index, so drawings and future events stay put when bars update.
import type {
  ISeriesPrimitive, IPrimitivePaneView, IPrimitivePaneRenderer, ISeriesApi, IChartApi, SeriesAttachedParameter,
  SeriesType, Time, Logical, PrimitivePaneViewZOrder,
} from "lightweight-charts";

import { PHASE_COLOR, type PhaseSegment, type PhaseSpan } from "@qt/core/phase";

export type Pt = { t: number; p: number };
export type ShapeKind = "trend" | "ray" | "hray" | "vline" | "rect" | "fib" | "fibext" | "channel" | "measure" | "position" | "text";
/** a, b, c: the clicked points (c only for 3-point tools); text: the note of a text shape. */
export type Shape = { id: string; kind: ShapeKind; a: Pt; b: Pt; c?: Pt; text?: string };
export type ChartEvent = { time: number; title: string; country: string; impact: "high" | "medium" | "low" };

export const SHAPE_KINDS: ShapeKind[] = ["trend", "ray", "hray", "vline", "rect", "fib", "fibext", "channel", "measure", "position", "text"];
export const SHAPE_LABEL: Record<ShapeKind, string> = {
  trend: "Đường xu hướng", ray: "Tia", hray: "Tia ngang", vline: "Đường dọc", rect: "Hình chữ nhật", fib: "Fibonacci thoái lui", fibext: "Fibonacci mở rộng",
  channel: "Kênh song song", measure: "Đo giá/thời gian", position: "Vị thế (R:R)", text: "Ghi chú",
};
/** Clicks needed to finish each tool. */
export const SHAPE_POINTS: Record<ShapeKind, 1 | 2 | 3> = {
  trend: 2, ray: 2, hray: 1, vline: 1, rect: 2, fib: 2, fibext: 3, channel: 3, measure: 2, position: 3, text: 1,
};
/** Retracement levels (0 = second click, 1 = first click; 1.272 and 1.618 project past the first click). */
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618];
/** Trend-based extension levels: from the third click, in lengths of the first move. */
export const FIB_EXT_LEVELS = [0, 0.618, 1, 1.272, 1.618, 2, 2.618];
/** One colour per level, so a level is recognised at a glance (0.5 and 0.618, the ones traders watch, stand out). */
const FIB_COLOR: Record<string, string> = {
  "0": "#9aa4b2", "0.236": "#f45b69", "0.382": "#f5a142", "0.5": "#2ecc71", "0.618": "#00b3a4", "0.786": "#4f8cff",
  "1": "#9aa4b2", "1.272": "#c58af9", "1.618": "#e05bd0", "2": "#8292a8", "2.618": "#f5b942",
};
const fibColor = (lv: number) => FIB_COLOR[String(lv)] ?? COLOR_FIB_DEFAULT;
const COLOR_FIB_DEFAULT = "#c58af9";
const COLOR = {
  line: "#4f8cff", rect: "rgba(79,140,255,0.12)", fib: "#c58af9", high: "#f45b69", medium: "#f5a142", low: "#8292a8",
  text: "#c9d4e3", up: "#00c087", down: "#f45b69", upFill: "rgba(0,192,135,0.14)", downFill: "rgba(244,91,105,0.14)",
  select: "#f5b942", measure: "rgba(79,140,255,0.16)",
};

type Media = { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } };
type Target = { useMediaCoordinateSpace<T>(f: (s: Media) => T): T };
type XY = { x: number; y: number };
/**
 * How the price pane looks (saved in the layout): candle colours, background, grid, and volume bars along its bottom.
 * bg is the light/dark family; bgColor, when set, is the exact background (bg then follows its brightness).
 */
export type ChartStyle = {
  up: string; down: string; bg: "dark" | "light"; volume: boolean; bgColor?: string | null; grid?: boolean;
  /** the current-price line across the chart and its label on the price axis; colour null = the last candle's colour */
  priceLine?: { visible: boolean; color: string | null; width: 1 | 2 | 3 | 4; dash: LineDash };
  /** colour of the "Đường" / "Vùng" chart types; null = blue */
  lineColor?: string | null;
};
export const PRICE_LINE_DEFAULT: NonNullable<ChartStyle["priceLine"]> = { visible: true, color: null, width: 1, dash: "dashed" };
/** The saved price-line settings with anything missing or out of range put back to the default. */
export function cleanPriceLine(raw: unknown): ChartStyle["priceLine"] {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Partial<NonNullable<ChartStyle["priceLine"]>>;
  return {
    visible: p.visible !== false,
    color: isHex(p.color) ? p.color : null,
    width: typeof p.width === "number" && [1, 2, 3, 4].includes(p.width) ? p.width : 1,
    dash: typeof p.dash === "string" && LINE_DASHES.has(p.dash) ? p.dash : "dashed",
  };
}
export const DEFAULT_STYLE: ChartStyle = { up: "#00c087", down: "#f45b69", bg: "dark", volume: false, bgColor: null, grid: true };

/** Relative luminance (0..1) of a #rrggbb colour. */
export const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1, 7), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
};
/** Light or dark family of a background colour. */
export const bgFamily = (hex: string): ChartStyle["bg"] => (luminance(hex) > 0.35 ? "light" : "dark");
/** a + (b - a) * t, per channel, for #rrggbb colours. */
const mix = (a: string, b: string, t: number) => {
  const x = parseInt(a.slice(1, 7), 16), y = parseInt(b.slice(1, 7), 16);
  const ch = [16, 8, 0].map((sh) => Math.round(((x >> sh) & 255) + (((y >> sh) & 255) - ((x >> sh) & 255)) * t));
  return `#${ch.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
};
export type ChartTheme = { bg: string; grid: string; text: string; border: string; edge: string; showGrid: boolean };
const BUILT_IN: Record<ChartStyle["bg"], Omit<ChartTheme, "showGrid">> = {
  dark: { bg: "#0b0f17", grid: "#1a2230", text: "#8292a8", border: "#263244", edge: "#a9b4c4" },
  light: { bg: "#ffffff", grid: "#eef1f5", text: "#4a5568", border: "#d5dbe3", edge: "#2d3748" },
};
/** Background, grid, text and border colours for a style: the built-in pair, or derived from a custom background. */
export function chartTheme(s: ChartStyle): ChartTheme {
  const showGrid = s.grid !== false;
  if (!s.bgColor) return { ...BUILT_IN[s.bg], showGrid };
  const light = bgFamily(s.bgColor) === "light";
  const ink = light ? "#1f2937" : "#d1d9e6";
  return {
    bg: s.bgColor, grid: mix(s.bgColor, ink, 0.07), text: mix(s.bgColor, ink, 0.62), border: mix(s.bgColor, ink, 0.2),
    edge: light ? "#2d3748" : "#a9b4c4", showGrid,
  };
}

/** Ready-made looks: background, candles and grid together. The calm ones drop the grid and use softer colours. */
export const CHART_TEMPLATES: { label: string; hint: string; style: Omit<ChartStyle, "volume"> }[] = [
  { label: "Mặc định", hint: "Nền tối xanh đen, nến xanh/đỏ, có lưới", style: { bg: "dark", bgColor: null, up: "#00c087", down: "#f45b69", grid: true } },
  { label: "Đen tuyền", hint: "Nền đen hẳn, không lưới, nến dịu: tối nhất, ít rối mắt nhất", style: { bg: "dark", bgColor: "#000000", up: "#26a69a", down: "#ef5350", grid: false } },
  { label: "Than chì", hint: "Xám than, lưới mờ, nến xanh ngọc/đỏ hồng: dịu mắt khi xem lâu", style: { bg: "dark", bgColor: "#131722", up: "#089981", down: "#f23645", grid: true } },
  { label: "Đêm xanh", hint: "Xanh navy, không lưới, nến xanh trời/cam: dễ phân biệt tăng giảm", style: { bg: "dark", bgColor: "#0d1b2a", up: "#4fc3f7", down: "#ff8a65", grid: false } },
  { label: "Đơn sắc tối", hint: "Nền đen, nến xám sáng/xám đậm: chỉ nhìn hình dạng giá", style: { bg: "dark", bgColor: "#0a0a0a", up: "#d4d4d4", down: "#525252", grid: false } },
  { label: "Sáng tối giản", hint: "Nền trắng, không lưới, nến xanh/đỏ", style: { bg: "light", bgColor: "#ffffff", up: "#089981", down: "#f23645", grid: false } },
  { label: "Giấy", hint: "Nền kem như giấy in, nến xanh lá/đỏ sẫm: đỡ chói khi dùng ban ngày", style: { bg: "light", bgColor: "#f5f1e8", up: "#2e7d32", down: "#c62828", grid: false } },
  { label: "Trắng / Đen", hint: "Nến trắng viền đen và nến đen trên nền trắng, kiểu sách in", style: { bg: "light", bgColor: "#ffffff", up: "#ffffff", down: "#000000", grid: false } },
];
/** True when the style already looks like the template (so its button shows as selected). */
export const isTemplate = (s: ChartStyle, t: (typeof CHART_TEMPLATES)[number]["style"]) =>
  s.up === t.up && s.down === t.down && (s.bgColor ?? null) === (t.bgColor ?? null) && s.bg === t.bg && (s.grid !== false) === (t.grid !== false);

/** a, b, c: a clicked point; ab / ba: the other two corners of a box (time of one point, price of the other). */
export type HandlePart = "a" | "b" | "c" | "ab" | "ba";

/** Bar index (fractional) <-> unix time, extrapolating with the bar length outside the loaded bars. */
export class TimeIndex {
  constructor(private times: number[], private step: number) {}
  get length() { return this.times.length; }
  logical(t: number): number {
    const ts = this.times, n = ts.length;
    if (!n) return 0;
    if (t <= ts[0]) return (t - ts[0]) / this.step;
    if (t >= ts[n - 1]) return n - 1 + (t - ts[n - 1]) / this.step;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
    return lo + (t - ts[lo]) / (ts[hi] - ts[lo]);
  }
  time(logical: number): number {
    const ts = this.times, n = ts.length;
    if (!n) return 0;
    if (logical <= 0) return Math.round(ts[0] + logical * this.step);
    if (logical >= n - 1) return Math.round(ts[n - 1] + (logical - (n - 1)) * this.step);
    const i = Math.floor(logical);
    return Math.round(ts[i] + (logical - i) * (ts[i + 1] - ts[i]));
  }
  /** Time of the bar that contains t (for markers, which must sit on a bar), or null before the first bar. */
  snap(t: number): number | null {
    const i = this.barAt(t);
    return i == null ? null : this.times[i];
  }
  /** Index of the bar that contains t, or null before the first bar. */
  barAt(t: number): number | null {
    const ts = this.times;
    if (!ts.length || t < ts[0]) return null;
    let lo = 0, hi = ts.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ts[m] <= t) lo = m; else hi = m - 1; }
    return lo;
  }
}

/** Distance from p to the segment a-b (or the ray from a through b, or the whole line). */
function distToSegment(p: XY, a: XY, b: XY, mode: "segment" | "ray" | "line" = "segment"): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  let u = len ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len : 0;
  if (mode !== "line") u = Math.max(0, u);
  if (mode === "segment") u = Math.min(1, u);
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}
const inBox = (p: XY, a: XY, b: XY, pad = 0) =>
  p.x >= Math.min(a.x, b.x) - pad && p.x <= Math.max(a.x, b.x) + pad && p.y >= Math.min(a.y, b.y) - pad && p.y <= Math.max(a.y, b.y) + pad;

/** Short human duration for the measure tool. */
function span(seconds: number): string {
  const s = Math.abs(seconds);
  if (s >= 86400) return `${(s / 86400).toFixed(s >= 864000 ? 0 : 1)} ngày`;
  if (s >= 3600) return `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)} giờ`;
  return `${Math.round(s / 60)} phút`;
}

/** Display settings of one automatic-reading layer (saved in the layout). */
export type LayerKey = "chart" | "wedges" | "rejects" | "scalp" | "levels" | "periods" | "sessions" | "elliott" | "structure" | "phase";
export type LayerStyle = {
  /** 0.1-1, multiplies the layer's own transparency */ opacity: number;
  /** 0.5-3, multiplies its line widths */ width: number;
  /** -0.5-2: pattern and wedge boundary lines shortened (<0) or extended (>0) by this share of their length */ extend: number;
  /** Elliott: draw the line through the wave points */ path: boolean;
  /** one colour for every line and label of the layer; "" keeps the layer's own (by direction, by session…) */ color: string;
  /** "auto" keeps the layer's own dashes (neckline, provisional leg, session box…) */ dash: LayerDash;
  /** reversal zones only: how each pattern is marked */ zone?: ZoneStyle;
};
/** How a reversal-candle zone is marked (the "rejects" layer). */
export type ZoneStyle = {
  /** colours of a sell / buy pattern; "" = the chart's down / up colour */ sellColor: string; buyColor: string;
  /** shade the candles of the pattern */ fill: boolean;
  /** "box" hugs the candles, "column" shades the whole height of the chart over them */ shape: "box" | "column";
  /** px of room around the candles */ pad: number;
  /** extra bars the zone reaches to the right */ extendBars: number;
  /** label text: full (name, EMA, confluence), short (name only) or none */ label: "full" | "short" | "none";
  /** label outside the zone (above a sell, below a buy) or inside its top corner */ labelPos: "outside" | "inside";
  /** an arrow at the reversal candle */ arrow: boolean;
  /** entry, stop and target lines after the pattern */ levels: boolean;
  /** also show patterns whose stop was hit, faded */ showFailed: boolean;
};
export const ZONE_STYLE_DEFAULT: ZoneStyle = {
  sellColor: "", buyColor: "", fill: true, shape: "box", pad: 4, extendBars: 0, label: "full", labelPos: "outside", arrow: false, levels: false, showFailed: false,
};
export const zoneStyleOf = (st: LayerStyle): ZoneStyle => ({ ...ZONE_STYLE_DEFAULT, ...st.zone });
export type LineDash = "solid" | "dashed" | "dotted";
export type LayerDash = "auto" | LineDash;
export const LAYER_STYLE_DEFAULT: LayerStyle = { opacity: 1, width: 1, extend: 0, path: false, color: "", dash: "auto" };
/** Layers whose defaults differ: the reversal zones start as a light wash (opacity 0.5 → 18% fill). */
export const LAYER_DEFAULTS: Partial<Record<LayerKey, Partial<LayerStyle>>> = { rejects: { opacity: 0.5 } };
/** A layer's style: its defaults, then what the user set. */
export const layerStyleOf = (k: LayerKey, styles?: Partial<Record<LayerKey, LayerStyle>>): LayerStyle =>
  ({ ...LAYER_STYLE_DEFAULT, ...LAYER_DEFAULTS[k], ...styles?.[k] });
export const LAYER_KEYS: LayerKey[] = ["chart", "wedges", "rejects", "scalp", "levels", "periods", "sessions", "elliott", "structure", "phase"];
const LINE_DASHES = new Set<string>(["solid", "dashed", "dotted"]);
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
/** Only known layers and in-range values, so an old or edited layout cannot break the chart. */
export function cleanLayerStyles(raw: unknown): Partial<Record<LayerKey, LayerStyle>> {
  const out: Partial<Record<LayerKey, LayerStyle>> = {};
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, Partial<LayerStyle>>;
  for (const k of LAYER_KEYS) {
    const s = src[k];
    if (!s || typeof s !== "object") continue;
    out[k] = {
      opacity: clamp(s.opacity, 0.1, 1, LAYER_DEFAULTS[k]?.opacity ?? 1), width: clamp(s.width, 0.5, 3, 1), extend: clamp(s.extend, -0.5, 2, 0), path: s.path === true,
      color: isHex(s.color) ? s.color : "", dash: typeof s.dash === "string" && LINE_DASHES.has(s.dash) ? s.dash as LineDash : "auto",
    };
    if (k === "rejects" && s.zone && typeof s.zone === "object") {
      const z = s.zone as Partial<ZoneStyle>, d = ZONE_STYLE_DEFAULT;
      out[k]!.zone = {
        sellColor: isHex(z.sellColor) ? z.sellColor : "", buyColor: isHex(z.buyColor) ? z.buyColor : "",
        fill: typeof z.fill === "boolean" ? z.fill : d.fill, shape: z.shape === "column" ? "column" : "box",
        pad: clamp(z.pad, 0, 16, d.pad), extendBars: Math.round(clamp(z.extendBars, 0, 50, 0)),
        label: z.label === "short" || z.label === "none" ? z.label : "full", labelPos: z.labelPos === "inside" ? "inside" : "outside",
        arrow: z.arrow === true, levels: z.levels === true, showFailed: z.showFailed === true,
      };
    }
  }
  return out;
}
/** Canvas dash pattern for a layer line: its own unless the layer's style picks one. */
export const layerDash = (st: LayerStyle, own: number[]) =>
  st.dash === "solid" ? [] : st.dash === "dashed" ? [6, 4] : st.dash === "dotted" ? [2, 3] : own;

/** How one indicator output is drawn, set by the user; anything left out keeps the indicator's own look. */
export type OutputStyle = { color?: string; width?: 1 | 2 | 3 | 4; dash?: LineDash };
/** Output key -> style, cleaned like the layer styles (saved inside each indicator of the layout). */
export function cleanOutputStyles(raw: unknown): Record<string, OutputStyle> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, OutputStyle> = {};
  for (const [k, v] of Object.entries(raw as Record<string, Partial<OutputStyle>>).slice(0, 24)) {
    if (!v || typeof v !== "object" || k.length > 40) continue;
    const s: OutputStyle = {};
    if (isHex(v.color)) s.color = v.color;
    if (typeof v.width === "number" && [1, 2, 3, 4].includes(v.width)) s.width = v.width as OutputStyle["width"];
    if (typeof v.dash === "string" && LINE_DASHES.has(v.dash)) s.dash = v.dash as LineDash;
    if (Object.keys(s).length) out[k] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

/** What automatic chart reading asks the overlay to draw (computed by @qt/core/patterns). */
export type AutoDraw = {
  styles?: Partial<Record<LayerKey, LayerStyle>>;
  patterns: { layer?: LayerKey; name: string; status: string; bias: number; target: number | null; end: number; label: Pt; lines: { role: string; a: Pt; b: Pt }[] }[];
  levels: { layer?: LayerKey; price: number; from: number; label: string; color: string; width: number; dashed: boolean }[];
  sessions: { name: string; color: string; start: number; end: number; high: number; low: number }[];
  /** Shaded reversal-candle zones at the EMA (engulfing / evening-morning star): a light wash over the bars start..end, high..low; label above (bias < 0) or below. */
  zones?: { layer?: LayerKey; bias: number; faded: boolean; start: number; end: number; high: number; low: number; label: string;
    /** the label without EMA and confluence, for the short label */ short?: string; entry?: number; stop?: number; target?: number }[];
  /** Hidden-divergence scalp: a vertical line where each divergence ends (bias > 0 buy), and each trade as a
   * position box (stop side red, target side green) from its signal to its exit; `end` null = still running. */
  vlines?: { layer?: LayerKey; t: number; bias: number; label: string }[];
  trades?: { layer?: LayerKey; dir: number; start: number; end: number | null; entry: number; sl: number; tps: number[]; hits: number; label: string; live: boolean }[];
  /** Elliott count: its turning points with their labels ("" for the start), and one projected level. */
  waves?: {
    points: (Pt & { label: string; provisional: boolean })[]; target: { price: number; label: string } | null; color?: string;
    /** the line through the ends of waves 2 and 4: a close beyond it after wave 5 confirms the impulse is over */
    line24?: { a: Pt; b: Pt; broken: boolean | null } | null;
  } | null;
  /** Market phase: the open timeframe's spans, the price levels that would end the running one, and the strip. */
  phase?: PhaseDraw | null;
};
export type PhaseDraw = {
  spans: PhaseSpan[];
  levels: { price: number; label: string; dir: 1 | -1 }[];
  /** the strip along the bottom, one row per timeframe, smallest first; a segment with end null runs to the last bar */
  rows: { label: string; segs: (PhaseSegment & { text?: string })[] }[];
  /** close of the newest bar */ end: number;
};
const PHASE_ROW = 12;
/** Height in px of a phase strip of `rows` rows, which the volume and the candles are lifted by. */
export const phaseStripHeight = (rows: number) => (rows ? rows * PHASE_ROW + 2 : 0);
export const NO_AUTO: AutoDraw = { patterns: [], levels: [], sessions: [], waves: null };
/** Higher-timeframe candles drawn behind the chart's own: each spans its start..end in the chart's time. */
export type HtfDraw = { label: string; up: string; down: string; opacity: number; candles: { time: number; end: number; open: number; high: number; low: number; close: number }[] };
// (also read by the server page when it cleans a saved layout, so it lives here and not in the client component)
/** Colours for the Elliott impulse path and labels; none of them is the blue of the default EMA lines. */
export const WAVE_COLORS = [
  { v: "#e879f9", label: "Tím hồng" }, { v: "#f5d742", label: "Vàng" }, { v: "#ffffff", label: "Trắng" },
  { v: "#22d3ee", label: "Xanh ngọc" }, { v: "#a3e635", label: "Xanh lá" },
];
const WAVE_COLOR = { impulse: "#e879f9", correction: "#f5a142" };
/** A-B-C (letters) are the correction; (1)-(5) the impulse. */
const isCorrection = (label: string) => /^[ABC]$/.test(label);
export const STATUS_TEXT: Record<string, string> = { forming: "đang hình thành", ready: "sẵn sàng phá", breakoutUp: "đã phá lên", breakoutDown: "đã phá xuống", failed: "thất bại", expired: "hết hiệu lực" };

export class ChartOverlay implements ISeriesPrimitive<Time> {
  shapes: Shape[] = [];
  preview: Shape | null = null;
  selected: string | null = null;
  hidden = false;
  events: ChartEvent[] = [];
  auto: AutoDraw = NO_AUTO;
  htf: HtfDraw | null = null;
  /** false: pattern names and "Mục tiêu" texts are left off; the pattern lines stay */
  patternText = true;
  index = new TimeIndex([], 3600);
  digits = 2;
  /** the chart's background and text colours, behind and on the phase strip */
  stripBg = "#0b0f17";
  stripInk = "#8292a8";
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private request: (() => void) | null = null;

  attached(p: SeriesAttachedParameter<Time>) {
    this.chart = p.chart as IChartApi;
    this.series = p.series;
    this.request = p.requestUpdate;
  }
  detached() { this.chart = null; this.series = null; this.request = null; }
  update(patch: Partial<Pick<ChartOverlay, "shapes" | "preview" | "selected" | "hidden" | "events" | "auto" | "htf" | "index" | "digits" | "patternText" | "stripBg" | "stripInk">>) {
    Object.assign(this, patch);
    this.request?.();
  }
  updateAllViews() {}

  private style(k: LayerKey): LayerStyle { return layerStyleOf(k, this.auto.styles); }

  private x(t: number) {
    return this.chart?.timeScale().logicalToCoordinate(this.index.logical(t) as Logical) ?? null;
  }
  private y(p: number) { return this.series?.priceToCoordinate(p) ?? null; }
  private xy(pt: Pt): XY | null {
    const x = this.x(pt.t), y = this.y(pt.p);
    return x == null || y == null ? null : { x, y };
  }
  /** Screen point -> (time, price) for the click handlers. */
  toPoint(x: number, y: number): Pt | null {
    const l = this.chart?.timeScale().coordinateToLogical(x);
    const p = this.series?.coordinateToPrice(y);
    return l == null || p == null ? null : { t: this.index.time(l), p: Number(p) };
  }

  /** The topmost shape within a few pixels of (x, y), for selecting with the mouse. */
  shapeAt(x: number, y: number, width: number): string | null {
    if (this.hidden) return null;
    const p = { x, y }, tol = 6;
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const s = this.shapes[i];
      const a = this.xy(s.a), b = this.xy(s.b), c = s.c ? this.xy(s.c) : null;
      if (!a || !b) continue;
      let hit = false;
      switch (s.kind) {
        case "trend": hit = distToSegment(p, a, b) < tol; break;
        case "ray": hit = distToSegment(p, a, b, "ray") < tol; break;
        case "hray": hit = x >= a.x - tol && Math.abs(y - a.y) < tol; break;
        case "vline": hit = Math.abs(x - a.x) < tol; break;
        case "text": hit = x >= a.x - 4 && x <= a.x + 8 + 7 * (s.text?.length ?? 4) && y >= a.y - 16 && y <= a.y + 4; break;
        case "rect": case "measure": hit = inBox(p, a, b, tol); break;
        case "fib": case "fibext": {
          const ys = this.fibPrices(s).map((q) => this.y(q.price) as number | null).filter((v): v is number => v != null);
          if (s.kind === "fibext" && !c) { hit = distToSegment(p, a, b) < tol; break; }
          const left = s.kind === "fibext" && c ? c.x : Math.min(a.x, b.x);
          hit = (ys.length > 0 && x >= left - tol && x <= width && y >= Math.min(...ys) - tol && y <= Math.max(...ys) + tol)
            || distToSegment(p, a, b) < tol || (c != null && distToSegment(p, b, c) < tol);
          break;
        }
        case "channel": {
          if (!c) break;
          const off = this.channelOffset(a, b, c);
          const a2 = { x: a.x, y: a.y + off }, b2 = { x: b.x, y: b.y + off };
          hit = distToSegment(p, a, b) < tol || distToSegment(p, a2, b2) < tol
            || (x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x)
              && (y - (a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x || 1))) * (y - (a2.y + ((b2.y - a2.y) * (x - a2.x)) / (b2.x - a2.x || 1))) <= 0);
          break;
        }
        case "position": {
          if (!c) break;
          const right = Math.max(a.x + 60, b.x, c.x);
          hit = x >= a.x - tol && x <= right + tol && y >= Math.min(b.y, c.y) - tol && y <= Math.max(b.y, c.y) + tol;
          break;
        }
      }
      if (hit) return s.id;
    }
    return null;
  }

  /** Drag handles of a shape on screen: its clicked points, plus the two other corners of a box. */
  handles(s: Shape): (XY & { part: HandlePart })[] {
    const a = this.xy(s.a), b = this.xy(s.b), c = s.c ? this.xy(s.c) : null;
    if (!a || !b) return [];
    const one = s.kind === "hray" || s.kind === "vline" || s.kind === "text";
    const out: (XY & { part: HandlePart })[] = [{ ...a, part: "a" }];
    if (!one) out.push({ ...b, part: "b" });
    if (c) out.push({ ...c, part: "c" });
    if (s.kind === "rect" || s.kind === "measure") out.push({ x: a.x, y: b.y, part: "ab" }, { x: b.x, y: a.y, part: "ba" });
    return out;
  }

  /**
   * What the mouse would grab at (x, y): a handle of a shape (the selected shape first) to resize it, or the
   * shape's body to move it.
   */
  grab(x: number, y: number, width: number): { id: string; part: HandlePart | "body" } | null {
    if (this.hidden) return null;
    const order = [...this.shapes].sort((p, q) => Number(q.id === this.selected) - Number(p.id === this.selected));
    for (const s of order) {
      for (const h of this.handles(s)) if (Math.hypot(h.x - x, h.y - y) <= 7) return { id: s.id, part: h.part };
    }
    const id = this.shapeAt(x, y, width);
    return id ? { id, part: "body" } : null;
  }

  /**
   * The shape after dragging `part` from `start` to `to` (both as time/price). The body moves by whole bar steps
   * in bar-index space, so a shape keeps its width across weekend gaps; a handle moves just that point.
   */
  dragged(s: Shape, part: HandlePart | "body", start: Pt, to: Pt): Shape {
    if (part === "body") {
      const dl = this.index.logical(to.t) - this.index.logical(start.t), dp = to.p - start.p;
      const shift = (q: Pt): Pt => ({ t: this.index.time(this.index.logical(q.t) + dl), p: q.p + dp });
      return { ...s, a: shift(s.a), b: shift(s.b), ...(s.c ? { c: shift(s.c) } : {}) };
    }
    if (part === "ab") return { ...s, a: { ...s.a, t: to.t }, b: { ...s.b, p: to.p } };
    if (part === "ba") return { ...s, b: { ...s.b, t: to.t }, a: { ...s.a, p: to.p } };
    const one = s.kind === "hray" || s.kind === "vline" || s.kind === "text";
    return { ...s, [part]: to, ...(one && part === "a" ? { b: to } : {}) };
  }

  /** The price of each Fibonacci level of a fib / fibext shape (fibext needs its third point). */
  fibPrices(s: Shape): { lv: number; price: number }[] {
    if (s.kind === "fib") return FIB_LEVELS.map((lv) => ({ lv, price: s.b.p + (s.a.p - s.b.p) * lv }));
    if (s.kind === "fibext" && s.c) return FIB_EXT_LEVELS.map((lv) => ({ lv, price: s.c!.p + (s.b.p - s.a.p) * lv }));
    return [];
  }

  /** Vertical offset (px) of the channel's parallel line: through c, parallel to a-b. */
  private channelOffset(a: XY, b: XY, c: XY) {
    const slope = b.x === a.x ? 0 : (b.y - a.y) / (b.x - a.x);
    return c.y - (a.y + slope * (c.x - a.x));
  }

  // Two layers. "bottom" is drawn over the chart background and grid but under every series, so the filled areas
  // (higher-timeframe candles, session boxes) stay behind the candles and indicators. "top" is over the series: in
  // it, drawBackground (key levels, news lines) goes first and draw (patterns, waves, drawings) last.
  private under: IPrimitivePaneRenderer = {
    draw: (target) => (target as unknown as Target).useMediaCoordinateSpace((s) => { this.drawPhase(s); this.drawHtf(s); this.drawSessions(s); }),
  };
  private renderer: IPrimitivePaneRenderer = {
    draw: (target) => (target as unknown as Target).useMediaCoordinateSpace((s) => { this.drawPatterns(s); this.drawZones(s); this.drawScalp(s); this.drawWaves(s); this.drawShapes(s); }),
    drawBackground: (target) => (target as unknown as Target).useMediaCoordinateSpace((s) => { this.drawLevels(s); this.drawEvents(s); this.drawPhaseStrip(s); }),
  };
  private underView: IPrimitivePaneView = { zOrder: (): PrimitivePaneViewZOrder => "bottom", renderer: () => this.under };
  private view: IPrimitivePaneView = { zOrder: (): PrimitivePaneViewZOrder => "top", renderer: () => this.renderer };
  paneViews() { return [this.underView, this.view]; }

  /**
   * Higher-timeframe candles: a faint body box over the bars it spans, its wick a line down the middle, and the
   * timeframe and its open-close change on the newest few. Up / down colours of the chart's own candles.
   */
  private drawHtf({ context: ctx, mediaSize }: Media) {
    const h = this.htf;
    if (!h?.candles.length || !this.chart) return;
    const half = this.chart.timeScale().options().barSpacing / 2;
    const op = Math.max(0.1, Math.min(1, h.opacity));
    ctx.save();
    ctx.font = "10px system-ui, sans-serif";
    ctx.lineWidth = 1;
    const n = h.candles.length;
    h.candles.forEach((c, k) => {
      const xa = this.x(c.time), xb = this.x(c.end), yo = this.y(c.open), yc = this.y(c.close), yh = this.y(c.high), yl = this.y(c.low);
      if (xa == null || xb == null || yo == null || yc == null || yh == null || yl == null) return;
      const x1 = xa - half, x2 = xb - half;
      if (x2 < 0 || x1 > mediaSize.width || x2 - x1 < 2) return;
      const color = c.close >= c.open ? h.up : h.down;
      const top = Math.min(yo, yc), bodyH = Math.max(1, Math.abs(yc - yo));
      const pad = Math.min(3, (x2 - x1) * 0.08);
      const mid = Math.round((x1 + x2) / 2) + 0.5;
      ctx.strokeStyle = color; ctx.fillStyle = color;
      ctx.globalAlpha = 0.45 * op;
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(mid, yh); ctx.lineTo(mid, top); ctx.moveTo(mid, top + bodyH); ctx.lineTo(mid, yl); ctx.stroke();
      ctx.globalAlpha = 0.1 * op;
      ctx.fillRect(x1 + pad, top, x2 - x1 - 2 * pad, bodyH);
      ctx.globalAlpha = 0.55 * op;
      ctx.strokeRect(x1 + pad + 0.5, top + 0.5, x2 - x1 - 2 * pad - 1, bodyH - 1);
      if (k >= n - 3 && x2 - x1 > 24) {
        const pct = c.open ? ((c.close - c.open) / c.open) * 100 : 0;
        ctx.globalAlpha = 0.85 * op;
        ctx.fillText(`${h.label} ${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`, x1 + pad + 2, yh - 4);
      }
    });
    ctx.restore();
  }

  /**
   * Market phase of the open timeframe, behind the candles: a wave is a light wash over its bars with the stop that
   * follows it, a sideways a grey box from its high to its low; then the levels that would end the running phase.
   */
  private drawPhase({ context: ctx, mediaSize }: Media) {
    const ph = this.auto.phase;
    if (!ph?.spans.length || !this.chart) return;
    const st = this.style("phase"), half = this.chart.timeScale().options().barSpacing / 2;
    ctx.save();
    for (const s of ph.spans) {
      const xa = this.x(s.start), xb = this.x(s.end);
      if (xa == null || xb == null || xb < 0 || xa - half > mediaSize.width) continue;
      const x1 = xa - half, w = xb - xa, color = PHASE_COLOR[String(s.state)];
      ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = st.width;
      if (s.state === 0) {
        const yh = this.y(s.high), yl = this.y(s.low);
        if (yh == null || yl == null) continue;
        ctx.globalAlpha = 0.12 * st.opacity;
        ctx.fillRect(x1, yh, w, yl - yh);
        ctx.globalAlpha = 0.6 * st.opacity;
        ctx.setLineDash(layerDash(st, [2, 3]));
        ctx.beginPath(); ctx.moveTo(x1, yh); ctx.lineTo(x1 + w, yh); ctx.moveTo(x1, yl); ctx.lineTo(x1 + w, yl); ctx.stroke();
        continue;
      }
      ctx.globalAlpha = 0.09 * st.opacity;
      ctx.fillRect(x1, 0, w, mediaSize.height);
      ctx.globalAlpha = 0.75 * st.opacity;
      ctx.setLineDash(layerDash(st, [4, 3]));
      ctx.beginPath();
      s.stops.forEach((q, k) => {
        const x = this.x(q.t), y = this.y(q.p);
        if (x == null || y == null) return;
        if (k) ctx.lineTo(x - half, y); else ctx.moveTo(x - half, y);
        ctx.lineTo(x + half, y);
      });
      ctx.stroke();
    }
    ctx.lineWidth = st.width;
    const from = Math.min((this.x(ph.end) ?? 0) - half, mediaSize.width - 20);
    for (const l of ph.levels) {
      const y = this.y(l.price);
      if (y == null) continue;
      ctx.strokeStyle = PHASE_COLOR[String(l.dir)];
      ctx.globalAlpha = 0.8 * st.opacity;
      ctx.setLineDash(layerDash(st, [4, 3]));
      ctx.beginPath(); ctx.moveTo(from, y); ctx.lineTo(mediaSize.width, y); ctx.stroke();
    }
    ctx.restore();
  }

  /** Over the candles: what each level means, and the strip along the bottom with the phase of every timeframe. */
  private drawPhaseStrip({ context: ctx, mediaSize }: Media) {
    const ph = this.auto.phase;
    if (!ph?.rows.length || !this.chart) return;
    const st = this.style("phase"), half = this.chart.timeScale().options().barSpacing / 2, tag = 34;
    const top = mediaSize.height - phaseStripHeight(ph.rows.length);
    ctx.save();
    ctx.font = "10px system-ui, sans-serif";
    for (const l of ph.levels) {
      const y = this.y(l.price);
      if (y == null || y < 0 || y > top) continue;
      const w = ctx.measureText(l.label).width + 8;
      this.label(ctx, l.label, mediaSize.width - w - 2, Math.min(top - 5, l.dir > 0 ? y - 6 : y + 14), PHASE_COLOR[String(l.dir)], this.stripBg);
    }
    ctx.font = "9px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillStyle = this.stripBg;
    ctx.fillRect(0, top, mediaSize.width, mediaSize.height - top);
    ph.rows.forEach((r, k) => {
      const y = top + 2 + k * PHASE_ROW, h = PHASE_ROW - 2, mid = y + h / 2 + 0.5;
      for (const s of r.segs) {
        const xa = this.x(s.start), xb = this.x(s.end ?? ph.end);
        if (xa == null || xb == null) continue;
        const x1 = Math.max(tag, xa - half), x2 = Math.min(mediaSize.width, xb - half);
        if (x2 - x1 < 0.5) continue;
        ctx.fillStyle = PHASE_COLOR[String(s.state)];
        ctx.globalAlpha = (s.state === 0 ? 0.3 : 0.75) * Math.max(0.4, st.opacity);
        ctx.fillRect(x1, y, Math.max(1, x2 - x1 - 1), h);
        if (s.text && ctx.measureText(s.text).width + 8 < x2 - x1) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = s.state === 0 ? this.stripInk : "#ffffff";
          ctx.fillText(s.text, x1 + 4, mid);
        }
      }
      const now = r.segs[r.segs.length - 1];
      ctx.globalAlpha = 1;
      ctx.fillStyle = now ? PHASE_COLOR[String(now.state)] : this.stripInk;
      ctx.fillText(`${now ? (now.state > 0 ? "▲" : now.state < 0 ? "▼" : "◆") : "…"} ${r.label}`, 3, mid);
    });
    ctx.restore();
  }

  /** Session boxes: from the session's open to its close, spanning the high and low traded inside it. */
  private drawSessions({ context: ctx, mediaSize }: Media) {
    if (!this.auto.sessions.length) return;
    const st = this.style("sessions");
    ctx.save();
    ctx.font = "10px system-ui, sans-serif";
    ctx.lineWidth = st.width;
    for (const s of this.auto.sessions) {
      const x1 = this.x(s.start), x2 = this.x(s.end), yh = this.y(s.high), yl = this.y(s.low);
      if (x1 == null || x2 == null || yh == null || yl == null || x2 < 0 || x1 > mediaSize.width) continue;
      const color = st.color || s.color;
      ctx.globalAlpha = 0.07 * st.opacity;
      ctx.fillStyle = color;
      ctx.fillRect(x1, yh, x2 - x1, yl - yh);
      ctx.globalAlpha = 0.5 * st.opacity;
      ctx.strokeStyle = color;
      ctx.setLineDash(layerDash(st, [2, 3]));
      ctx.strokeRect(x1, yh, x2 - x1, yl - yh);
      if (x2 - x1 > 34) {
        ctx.globalAlpha = 0.9 * st.opacity;
        ctx.fillStyle = color;
        ctx.fillText(s.name, x1 + 2, yh - 3);
      }
    }
    ctx.restore();
  }

  /** Key levels and previous-period closes: a line from where the level starts to the right edge, label on the right. */
  private drawLevels({ context: ctx, mediaSize }: Media) {
    if (!this.auto.levels.length) return;
    ctx.save();
    ctx.font = "10px system-ui, sans-serif";
    for (const l of this.auto.levels) {
      const st = this.style(l.layer ?? "levels");
      const y = this.y(l.price);
      if (y == null || y < 0 || y > mediaSize.height) continue;
      const x0 = Math.max(0, Math.min(this.x(l.from) ?? 0, mediaSize.width - 140));
      const color = st.color || l.color;
      ctx.globalAlpha = 0.75 * st.opacity;
      ctx.strokeStyle = color;
      ctx.lineWidth = l.width * st.width;
      ctx.setLineDash(layerDash(st, l.dashed ? [5, 4] : []));
      ctx.beginPath(); ctx.moveTo(x0, Math.round(y) + 0.5); ctx.lineTo(mediaSize.width, Math.round(y) + 0.5); ctx.stroke();
      const text = l.label;
      const w = ctx.measureText(text).width;
      ctx.globalAlpha = Math.min(1, 0.4 + st.opacity);
      ctx.fillStyle = color;
      ctx.fillText(text, mediaSize.width - w - 8, y - 3);
    }
    ctx.restore();
  }

  /** Detected chart patterns: their lines, name and status, and the measured-move target after a breakout. */
  private drawPatterns({ context: ctx }: Media) {
    if (!this.auto.patterns.length) return;
    ctx.save();
    ctx.font = "11px system-ui, sans-serif";
    // labels of structure breaks, drawn after the lines, the newest first: an older one that would sit on a newer one is left out
    const breaks: { text: string; x: number; y: number; w: number; color: string }[] = [];
    for (const pat of this.auto.patterns) {
      const faded = pat.status === "expired" || pat.status === "failed";
      const st = this.style(pat.layer ?? "chart");
      const color = st.color || (pat.bias > 0 ? COLOR.up : pat.bias < 0 ? COLOR.down : COLOR.medium);
      for (const l of pat.lines) {
        const a = this.xy(l.a), b0 = this.xy(l.b);
        if (!a || !b0) continue;
        // boundary lines shortened or extended past their end (straight in bar space, so on screen too); the
        // zigzag through the pivots ("path") keeps its length
        const k = l.role === "path" ? 1 : 1 + st.extend;
        const b = { x: a.x + (b0.x - a.x) * k, y: a.y + (b0.y - a.y) * k };
        ctx.globalAlpha = (faded ? 0.35 : 0.85) * st.opacity;
        ctx.strokeStyle = color;
        ctx.lineWidth = (l.role === "path" ? 1 : l.role === "support" || l.role === "lower" ? 2 : 1.5) * st.width;
        ctx.setLineDash(layerDash(st, l.role === "neck" ? [6, 4] : []));
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      const at = this.xy(pat.label);
      // (a structure break's label ends at the break bar, on the side of the level the candles before the break were not: under a broken low,
      // over a broken high; the bars from the break on are on the other side of the bar, so it covers none of them)
      if (at && this.patternText && pat.layer === "structure") {
        const text = `${pat.name} · ${pat.status}`, w = ctx.measureText(text).width + 8;
        breaks.push({ text, x: Math.max(2, at.x - w - 6), y: pat.bias < 0 ? at.y + 14 : at.y - 6, w, color });
      }
      else if (at && this.patternText) this.label(ctx, `${pat.name} · ${STATUS_TEXT[pat.status] ?? pat.status}`, at.x, at.y - 8, faded ? COLOR.low : color);
      if (pat.target != null && !faded) {
        const xe = this.x(pat.end), yt = this.y(pat.target);
        if (xe != null && yt != null) {
          ctx.globalAlpha = 0.8 * st.opacity;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(xe, yt); ctx.lineTo(xe + 70, yt); ctx.stroke();
          if (this.patternText) {
            ctx.font = "10px system-ui, sans-serif";
            this.label(ctx, `Mục tiêu ${pat.target.toFixed(this.digits)}`, xe + 2, yt - 4, color);
            ctx.font = "11px system-ui, sans-serif";
          }
        }
      }
    }
    const drawn: typeof breaks = [];
    for (const b of breaks.reverse()) {
      if (drawn.some((d) => b.x < d.x + d.w && d.x < b.x + b.w && Math.abs(b.y - d.y) < 16)) continue;
      this.label(ctx, b.text, b.x, b.y, b.color);
      drawn.push(b);
    }
    ctx.restore();
  }

  /**
   * Reversal-candle zones: a light wash over the candles of the pattern (its strength is the layer's "Độ đậm nền"),
   * shaped and labelled as the layer's zone style says, with an optional arrow and entry / stop / target lines.
   */
  private drawZones({ context: ctx, mediaSize }: Media) {
    const zones = this.auto.zones;
    if (!zones?.length || !this.chart) return;
    const spacing = this.chart.timeScale().options().barSpacing, half = spacing / 2;
    ctx.save();
    ctx.font = "10px system-ui, sans-serif";
    for (const z of zones) {
      const st = this.style(z.layer ?? "rejects"), zs = zoneStyleOf(st);
      const xa = this.x(z.start), xb = this.x(z.end), yh = this.y(z.high), yl = this.y(z.low);
      if (xa == null || xb == null || yh == null || yl == null || xb < -20 || xa > mediaSize.width + 20) continue;
      const color = (z.bias < 0 ? zs.sellColor : zs.buyColor) || st.color || (z.bias < 0 ? COLOR.down : COLOR.up);
      const fade = z.faded ? 0.5 : 1;
      const x1 = xa - half - zs.pad / 2, x2 = xb + half + zs.pad / 2 + zs.extendBars * spacing;
      const column = zs.shape === "column";
      const top = column ? 0 : yh - zs.pad, h = column ? mediaSize.height : yl - yh + 2 * zs.pad;
      ctx.beginPath();
      ctx.roundRect(x1, top, x2 - x1, h, column ? 0 : 3);
      if (zs.fill) {
        ctx.globalAlpha = 0.36 * st.opacity * fade;
        ctx.fillStyle = color;
        ctx.fill();
      }
      if (st.dash !== "auto" || !zs.fill) {   // an outline when the user picks a line style, or when there is no fill
        ctx.globalAlpha = Math.min(1, 0.4 + st.opacity) * fade;
        ctx.strokeStyle = color;
        ctx.lineWidth = st.width;
        ctx.setLineDash(layerDash(st, st.dash === "auto" ? [4, 3] : []));
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (zs.arrow) {
        const s = 5 + 2 * st.width, ax = xb, ay = z.bias < 0 ? (column ? yh - 6 : top - 4) : (column ? yl + 6 : top + h + 4);
        ctx.globalAlpha = fade;
        ctx.fillStyle = color;
        ctx.beginPath();
        if (z.bias < 0) { ctx.moveTo(ax - s, ay - s * 1.4); ctx.lineTo(ax + s, ay - s * 1.4); ctx.lineTo(ax, ay); }
        else { ctx.moveTo(ax - s, ay + s * 1.4); ctx.lineTo(ax + s, ay + s * 1.4); ctx.lineTo(ax, ay); }
        ctx.fill();
      }
      if (zs.levels && z.entry != null) {
        const xe = xb + half, xf = Math.max(x2, xe + 12 * spacing);
        for (const [p, c, t] of [[z.entry, COLOR.text, "Vào"], [z.stop, COLOR.down, "SL"], [z.target, COLOR.up, "TP 2R"]] as [number | undefined, string, string][]) {
          const y = p == null ? null : this.y(p);
          if (y == null) continue;
          ctx.globalAlpha = 0.8 * fade;
          ctx.strokeStyle = c;
          ctx.lineWidth = 1;
          ctx.setLineDash(t === "Vào" ? [] : [4, 3]);
          ctx.beginPath(); ctx.moveTo(xe, y); ctx.lineTo(xf, y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = ctx.strokeStyle as string;
          ctx.fillText(t, xf + 3, y + 3);
        }
      }
      const text = zs.label === "none" ? "" : zs.label === "short" ? z.short ?? z.label : z.label;
      if (text && this.patternText) {
        const w = ctx.measureText(text).width;
        if (zs.labelPos === "inside") this.label(ctx, text, x1 + 2, (column ? (z.bias < 0 ? yh : yl) : top) + 14, color);
        else this.label(ctx, text, (x1 + x2) / 2 - w / 2, z.bias < 0 ? (column ? yh - 8 : top - 5) - (zs.arrow ? 16 : 0) : (column ? yl + 18 : top + h + 13) + (zs.arrow ? 16 : 0), color);
      }
    }
    ctx.restore();
  }

  /** Hidden-divergence scalp: the vertical lines at each divergence's end and the trades as position boxes. */
  private drawScalp({ context: ctx, mediaSize }: Media) {
    const { vlines, trades } = this.auto;
    if ((!vlines?.length && !trades?.length) || !this.chart) return;
    const spacing = this.chart.timeScale().options().barSpacing;
    ctx.save();
    ctx.font = "10px system-ui, sans-serif";
    for (const v of vlines ?? []) {
      const st = this.style(v.layer ?? "scalp");
      const x = this.x(v.t);
      if (x == null || x < -5 || x > mediaSize.width + 5) continue;
      const color = st.color || (v.bias > 0 ? COLOR.up : COLOR.down);
      ctx.globalAlpha = 0.75 * st.opacity;
      ctx.strokeStyle = color;
      ctx.lineWidth = st.width;
      ctx.setLineDash(layerDash(st, [5, 4]));
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, mediaSize.height); ctx.stroke();
      ctx.setLineDash([]);
      if (this.patternText) this.label(ctx, v.label, x + 3, 14, color);
    }
    for (const t of trades ?? []) {
      const st = this.style(t.layer ?? "scalp");
      const xa = this.x(t.start), xe = t.end == null ? null : this.x(t.end);
      if (xa == null) continue;
      const x2 = xe ?? Math.max(xa + 20 * spacing, mediaSize.width - 70);
      if (x2 < 0 || xa > mediaSize.width) continue;
      const ye = this.y(t.entry), ys = this.y(t.sl), yt = this.y(t.tps[t.tps.length - 1]);
      if (ye == null || ys == null || yt == null) continue;
      const a = (t.live ? 0.22 : 0.12) * st.opacity;
      ctx.globalAlpha = a;
      ctx.fillStyle = COLOR.down; ctx.fillRect(xa, Math.min(ye, ys), x2 - xa, Math.abs(ys - ye));
      ctx.fillStyle = COLOR.up; ctx.fillRect(xa, Math.min(ye, yt), x2 - xa, Math.abs(yt - ye));
      ctx.globalAlpha = t.live ? 0.9 : 0.55;
      ctx.lineWidth = st.width;
      t.tps.forEach((p, k) => {
        const y = this.y(p);
        if (y == null) return;
        ctx.strokeStyle = COLOR.up;
        ctx.setLineDash(k < t.hits ? [] : [3, 3]);
        ctx.beginPath(); ctx.moveTo(xa, y); ctx.lineTo(x2, y); ctx.stroke();
        if (t.live && this.patternText) { ctx.fillStyle = COLOR.up; ctx.fillText(`TP${t.tps.length > 1 ? k + 1 : ""}${k < t.hits ? " ✓" : ""}`, x2 + 3, y + 3); }
      });
      ctx.setLineDash([]);
      ctx.strokeStyle = COLOR.text; ctx.beginPath(); ctx.moveTo(xa, ye); ctx.lineTo(x2, ye); ctx.stroke();
      ctx.strokeStyle = COLOR.down; ctx.beginPath(); ctx.moveTo(xa, ys); ctx.lineTo(x2, ys); ctx.stroke();
      if (this.patternText) {
        const color = t.dir > 0 ? COLOR.up : COLOR.down;
        this.label(ctx, t.label, xa + 2, t.dir > 0 ? Math.max(ys, ye) + 14 : Math.min(ys, ye) - 4, color);
        if (t.live) { ctx.globalAlpha = 0.9; ctx.fillStyle = COLOR.down; ctx.fillText("SL", x2 + 3, ys + 3); ctx.fillStyle = COLOR.text; ctx.fillText("Vào", x2 + 3, ye + 3); }
      }
    }
    ctx.restore();
  }

  /**
   * Elliott count, kept quiet: a thin line through the turning points (impulse blue, correction orange, the live leg
   * dashed) and one small round badge per wave, above a top and below a bottom.
   */
  private drawWaves({ context: ctx, mediaSize }: Media) {
    const w = this.auto.waves;
    if (!w || w.points.length < 2) return;
    const xy = w.points.map((q) => this.xy(q));
    const impulse = w.color ?? WAVE_COLOR.impulse;
    const roleColor = (label: string) => (isCorrection(label) ? WAVE_COLOR.correction : impulse);
    const st = this.style("elliott");
    ctx.save();
    ctx.lineWidth = 1.5 * st.width;
    for (let k = 1; st.path && k < w.points.length; k++) {
      const a = xy[k - 1], b = xy[k];
      if (!a || !b) continue;
      ctx.globalAlpha = 0.7 * st.opacity;
      ctx.strokeStyle = roleColor(w.points[k].label);
      ctx.setLineDash(layerDash(st, w.points[k].provisional ? [4, 4] : []));
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    // the 2-4 line, from wave 2 out to the right edge
    const l = w.line24, la = l && this.xy(l.a), lb = l && this.xy(l.b);
    if (l && la && lb && lb.x !== la.x) {
      const x2 = mediaSize.width, y2 = la.y + ((lb.y - la.y) * (x2 - la.x)) / (lb.x - la.x);
      ctx.globalAlpha = (l.broken ? 0.75 : 0.5) * st.opacity;
      ctx.strokeStyle = impulse;
      ctx.lineWidth = st.width;
      ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(la.x, la.y); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = "10px system-ui, sans-serif";
      ctx.fillStyle = impulse;
      ctx.fillText(l.broken ? "2-4 đã phá" : "Đường 2-4", Math.min(lb.x + 8, x2 - 70), lb.y + ((lb.y - la.y) / (lb.x - la.x)) * Math.min(8, x2 - 70 - lb.x) + 12);
    }
    ctx.setLineDash([]);
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    w.points.forEach((q, k) => {
      const at = xy[k];
      if (!at || !q.label) return;
      const other = w.points[k - 1] ?? w.points[k + 1];
      const top = !other || q.p >= other.p;
      const color = roleColor(q.label);
      const r = q.label.length > 1 ? 12 : 9;
      const cy = at.y + (top ? -(r + 5) : r + 5);
      ctx.globalAlpha = (q.provisional ? 0.6 : 1) * st.opacity;
      ctx.lineWidth = st.width;
      ctx.fillStyle = "rgba(11,15,23,0.72)";
      ctx.strokeStyle = color;
      ctx.beginPath(); ctx.ellipse(at.x, cy, r, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(q.label, at.x, cy + 0.5);
    });
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const last = xy[xy.length - 1];
    const yt = w.target ? this.y(w.target.price) : null;
    if (w.target && last && yt != null) {
      ctx.globalAlpha = 0.8 * st.opacity;
      ctx.lineWidth = st.width;
      ctx.strokeStyle = roleColor(w.points[w.points.length - 1].label);
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(last.x, yt); ctx.lineTo(last.x + 80, yt); ctx.stroke();
      if (this.patternText) {
        ctx.font = "10px system-ui, sans-serif";
        this.label(ctx, `${w.target.label} · ${w.target.price.toFixed(this.digits)}`, last.x + 4, yt - 4, ctx.strokeStyle as string);
      }
    }
    ctx.restore();
  }

  private drawEvents({ context: ctx, mediaSize }: Media) {
    ctx.save();
    ctx.font = "10px system-ui, sans-serif";
    // labels sit at the bottom (the legend is at the top); one that would overlap moves up a row (up to 4 rows)
    const rowEnds = [-Infinity, -Infinity, -Infinity, -Infinity];
    for (const e of [...this.events].sort((a, b) => a.time - b.time)) {
      const x = this.x(e.time);
      if (x == null || x < 0 || x > mediaSize.width) continue;
      const label = `${e.country} ${e.title}`.slice(0, 28);
      const w = ctx.measureText(label).width + 8;
      let row = rowEnds.findIndex((end) => x > end);
      if (row < 0) row = rowEnds.indexOf(Math.min(...rowEnds));
      ctx.strokeStyle = COLOR[e.impact];
      ctx.globalAlpha = e.impact === "high" ? 0.8 : 0.45;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, mediaSize.height); ctx.stroke();
      if (e.impact !== "low") {
        ctx.globalAlpha = 1;
        ctx.fillStyle = COLOR[e.impact];
        ctx.fillText(label, x + 3, mediaSize.height - 6 - row * 12);
        rowEnds[row] = x + w;
      }
    }
    ctx.restore();
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, bg = "rgba(11,15,23,0.85)") {
    const w = ctx.measureText(text).width + 8;
    ctx.globalAlpha = 1;
    ctx.fillStyle = bg;
    ctx.fillRect(x, y - 11, w, 15);
    ctx.fillStyle = color;
    ctx.fillText(text, x + 4, y);
  }

  private drawShapes({ context: ctx, mediaSize }: Media) {
    const list = this.hidden ? (this.preview ? [this.preview] : []) : this.preview ? [...this.shapes, this.preview] : this.shapes;
    const W = mediaSize.width;
    const fmt = (v: number) => v.toFixed(this.digits);
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.font = "10px system-ui, sans-serif";
    for (const s of list) {
      const a = this.xy(s.a), b = this.xy(s.b);
      if (!a || !b) continue;
      const c = s.c ? this.xy(s.c) : null;
      const selected = s.id === this.selected;
      ctx.globalAlpha = s === this.preview ? 0.6 : 1;
      ctx.setLineDash([]);
      ctx.strokeStyle = COLOR.line;
      ctx.fillStyle = COLOR.line;
      switch (s.kind) {
        case "trend": case "ray": {
          let ex = b.x, ey = b.y;
          if (s.kind === "ray" && b.x !== a.x) { ex = b.x > a.x ? W : 0; ey = a.y + ((b.y - a.y) * (ex - a.x)) / (b.x - a.x); }
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey); ctx.stroke();
          break;
        }
        case "hray": {
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(W, a.y); ctx.stroke();
          this.label(ctx, fmt(s.a.p), a.x + 2, a.y - 4, COLOR.line);
          break;
        }
        case "vline": {
          ctx.beginPath(); ctx.moveTo(Math.round(a.x) + 0.5, 0); ctx.lineTo(Math.round(a.x) + 0.5, mediaSize.height); ctx.stroke();
          break;
        }
        case "text": {
          ctx.font = "12px system-ui, sans-serif";
          this.label(ctx, s.text || "Ghi chú", a.x, a.y, COLOR.text, "rgba(79,140,255,0.25)");
          ctx.font = "10px system-ui, sans-serif";
          break;
        }
        case "rect": {
          ctx.fillStyle = COLOR.rect;
          ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
          ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
          break;
        }
        case "fib": case "fibext": {
          // the clicked legs, dashed: a-b (and b-c for the extension)
          const base = ctx.globalAlpha;
          ctx.strokeStyle = COLOR.fib;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha = base * 0.6;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); if (c) ctx.lineTo(c.x, c.y); ctx.stroke();
          ctx.setLineDash([]);
          const levels = this.fibPrices(s).map((q) => ({ ...q, y: this.y(q.price) as number | null })).filter((q): q is { lv: number; price: number; y: number } => q.y != null);
          if (!levels.length) break;
          const left = s.kind === "fibext" && c ? c.x : Math.min(a.x, b.x);
          // light bands between levels, then the lines, then the labels on the left of each line
          for (let k = 0; k < levels.length - 1; k++) {
            ctx.globalAlpha = base * 0.07;
            ctx.fillStyle = fibColor(levels[k + 1].lv);
            ctx.fillRect(left, Math.min(levels[k].y, levels[k + 1].y), W - left, Math.abs(levels[k + 1].y - levels[k].y));
          }
          for (const q of levels) {
            const key = q.lv === 0.5 || q.lv === 0.618;
            ctx.globalAlpha = base * (key ? 1 : 0.75);
            ctx.strokeStyle = fibColor(q.lv);
            ctx.lineWidth = key ? 1.5 : 1;
            const y = Math.round(q.y) + 0.5;
            ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(W, y); ctx.stroke();
            ctx.fillStyle = fibColor(q.lv);
            ctx.fillText(`${q.lv}  (${fmt(q.price)})`, left + 4, y - 3);
          }
          ctx.lineWidth = 1.5;
          break;
        }
        case "channel": {
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          if (!c) break;
          const off = this.channelOffset(a, b, c);
          ctx.fillStyle = COLOR.rect;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x, b.y + off); ctx.lineTo(a.x, a.y + off); ctx.closePath(); ctx.fill();
          ctx.beginPath(); ctx.moveTo(a.x, a.y + off); ctx.lineTo(b.x, b.y + off); ctx.stroke();
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha *= 0.6;
          ctx.beginPath(); ctx.moveTo(a.x, a.y + off / 2); ctx.lineTo(b.x, b.y + off / 2); ctx.stroke();
          break;
        }
        case "measure": {
          const dp = s.b.p - s.a.p, up = dp >= 0;
          const bars = Math.round(this.index.logical(s.b.t) - this.index.logical(s.a.t));
          ctx.fillStyle = up ? COLOR.upFill : COLOR.downFill;
          ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
          ctx.strokeStyle = up ? COLOR.up : COLOR.down;
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          ctx.beginPath(); ctx.moveTo(mx, a.y); ctx.lineTo(mx, b.y); ctx.moveTo(a.x, my); ctx.lineTo(b.x, my); ctx.stroke();
          const pct = s.a.p ? (dp / s.a.p) * 100 : 0;
          const text = `${dp >= 0 ? "+" : ""}${fmt(dp)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%) · ${bars} nến · ${span(s.b.t - s.a.t)}`;
          this.label(ctx, text, Math.min(a.x, b.x), up ? Math.min(a.y, b.y) - 6 : Math.max(a.y, b.y) + 16, up ? COLOR.up : COLOR.down);
          break;
        }
        case "position": {
          // a = entry, b = stop, c = target (while drawing, the target is not chosen yet)
          const right = Math.max(a.x + 60, b.x, c?.x ?? 0);
          const long = c ? s.c!.p >= s.a.p : s.b.p < s.a.p;
          ctx.fillStyle = COLOR.downFill;
          ctx.fillRect(a.x, Math.min(a.y, b.y), right - a.x, Math.abs(b.y - a.y));
          if (c) {
            ctx.fillStyle = COLOR.upFill;
            ctx.fillRect(a.x, Math.min(a.y, c.y), right - a.x, Math.abs(c.y - a.y));
          }
          ctx.strokeStyle = COLOR.text;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(right, a.y); ctx.stroke();
          const risk = Math.abs(s.a.p - s.b.p);
          this.label(ctx, `${long ? "Mua" : "Bán"} ${fmt(s.a.p)}`, a.x + 2, a.y - 4, COLOR.text);
          this.label(ctx, `Dừng lỗ ${fmt(s.b.p)} (${fmt(risk)})`, a.x + 2, b.y + (b.y > a.y ? 14 : -4), COLOR.down);
          if (c && s.c) {
            const reward = Math.abs(s.c.p - s.a.p);
            this.label(ctx, `Chốt lời ${fmt(s.c.p)} · R:R ${risk ? (reward / risk).toFixed(2) : "—"}`, a.x + 2, c.y + (c.y > a.y ? 14 : -4), COLOR.up);
          }
          break;
        }
      }
      if (selected) {
        ctx.globalAlpha = 1;
        ctx.setLineDash([]);
        ctx.fillStyle = COLOR.select;
        ctx.strokeStyle = "#0b0f17";
        ctx.lineWidth = 1;
        for (const h of this.handles(s)) {
          ctx.beginPath(); ctx.arc(h.x, h.y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
}
