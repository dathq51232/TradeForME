"use client";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import {
  createChart, createSeriesMarkers, CandlestickSeries, BarSeries, AreaSeries, HistogramSeries, LineSeries, PriceScaleMode, TickMarkType,
  type IChartApi, type ISeriesApi, type IPriceLine, type UTCTimestamp, type SeriesMarker, type Time, type SeriesType, type LineStyle, type Logical,
} from "lightweight-charts";
import { BY_ID, compute } from "@qt/core/indicators";
import { NO_LIVE, useLiveBar, withLive, type LiveBarStore } from "./live-bar";
import { htfCandles } from "./feed";
import { ChartOverlay, PRICE_LINE_DEFAULT, SHAPE_POINTS, STATUS_TEXT, TimeIndex, chartTheme, luminance, type OutputStyle, type ChartTheme, type AutoDraw, type ChartStyle, type HandlePart, type ChartEvent, type Pt, type Shape, type ShapeKind } from "./chart-overlay";

export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

// The clock on the time axis and under the crosshair is the machine's local time, the same one every panel beside the
// chart shows (a signal's time, the last update): the library's own labels are UTC, hours away from them. The marks
// for a day, a month and a year stay as the library writes them, on the UTC date a daily candle opens on.
const two = (n: number) => String(n).padStart(2, "0");
function tickLabel(time: Time, type: TickMarkType): string | null {
  if (typeof time !== "number" || (type !== TickMarkType.Time && type !== TickMarkType.TimeWithSeconds)) return null;
  const d = new Date(time * 1000);
  return `${two(d.getHours())}:${two(d.getMinutes())}${type === TickMarkType.TimeWithSeconds ? `:${two(d.getSeconds())}` : ""}`;
}
/** The time under the crosshair: date and local time on an intraday chart, the candle's own date on a daily one. */
function crossLabel(time: Time, barSeconds: number): string {
  if (typeof time !== "number") return typeof time === "string" ? time : `${two(time.day)}/${two(time.month)}/${time.year}`;
  const d = new Date(time * 1000);
  return barSeconds >= 86400
    ? d.toLocaleDateString("vi-VN", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" })
    : `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
/** styles: per output key, the user's colour, width and dash (see OutputStyle) */
export type ActiveIndicator = { uid: string; id: string; params: Record<string, unknown>; styles?: Record<string, OutputStyle> };
const LINE_STYLE: Record<NonNullable<OutputStyle["dash"]>, LineStyle> = { solid: 0, dotted: 1, dashed: 2 } as Record<NonNullable<OutputStyle["dash"]>, LineStyle>;
export type Tool = null | "hline" | ShapeKind;
export type ChartType = "candles" | "hollow" | "heikin" | "bars" | "line" | "area";
export type ScaleMode = "normal" | "log" | "percent";
/** A marker at any unix time; it is moved onto the bar that contains it. */
/** signal: a pattern-recognition marker (its text goes off with "Ẩn chữ"); trade markers leave it unset */
export type TimedMarker = { time: number; position: "aboveBar" | "belowBar" | "inBar"; shape: "arrowUp" | "arrowDown" | "circle" | "square"; color: string; text?: string; signal?: boolean };
/** Signal texts taken off the chart, shown again when the mouse is over that bar */
type Tip = { text: string; color: string };
/** A shared visible range (logical bar indexes): the main chart publishes it, the docked indicator chart follows. */
/**
 * `width`: the publishing chart's plot width in px, so a follower can keep the same candle spacing; `left`: the plot's
 * left edge on screen, so a follower right under it can put each bar exactly under the same bar.
 */
type SharedRange = { from: number; to: number; width: number; left: number };
export type RangeStore = { get: () => SharedRange | null; set: (r: SharedRange) => void; subscribe: (f: () => void) => () => void };
export function rangeStore(): RangeStore {
  let cur: SharedRange | null = null;
  const fs = new Set<() => void>();
  return { get: () => cur, set: (r) => { cur = r; fs.forEach((f) => f()); }, subscribe: (f) => { fs.add(f); return () => { fs.delete(f); }; } };
}
/**
 * The bar under the mouse, shared by the charts of one screen (the main chart and the RSI chart): each draws its
 * crosshair there, so a point on RSI lines up straight with its candle. `from` names the chart the mouse is on.
 */
export type CrossPoint = { time: number; from: string } | null;
export type CrossStore = { get: () => CrossPoint; set: (p: CrossPoint) => void; subscribe: (f: () => void) => () => void };
export function crossStore(): CrossStore {
  let cur: CrossPoint = null;
  const fs = new Set<() => void>();
  return {
    get: () => cur,
    set: (p) => { if (p?.time === cur?.time && p?.from === cur?.from) return; cur = p; fs.forEach((f) => f()); },
    subscribe: (f) => { fs.add(f); return () => { fs.delete(f); }; },
  };
}
/** A vertical line shown while the crosshair is on something (a scalp signal's divergence), from top to bottom. */
export type HoverLine = { t: number; color: string; label?: string; dashed?: boolean };
/** The part of a shared range a chart `width` px wide shows at the same candle spacing, keeping its right edge. */
function followed(r: SharedRange, width: number, left: number) {
  const span = r.to - r.from;
  const sp = r.width > 0 && span > 0 ? r.width / span : 0;       // px per bar
  if (!sp || width <= 0) return { from: r.to - Math.max(10, span), to: r.to };
  // right under (or over) the publishing chart: the same bar at the same x on screen, whatever the price scale widths
  const overlap = Math.min(left + width, r.left + r.width) - Math.max(left, r.left);
  if (overlap >= 0.5 * width) {
    const from = r.from + (left - r.left) / sp;
    return { from, to: from + width / sp };
  }
  // elsewhere (a column beside it): keep the right edge, at the same spacing
  return { from: r.to - Math.max(10, width / sp), to: r.to };
}
export type PriceLineSpec = { price: number; color: string; title: string; dashed?: boolean };
export type HLine = { price: number; alert: boolean };
/** What the toolbar can ask the chart to do. */
export type ChartHandle = {
  screenshot: () => HTMLCanvasElement | null;
  /** Show the last `seconds` of history, or everything when null. */
  showRange: (seconds: number | null) => void;
  toLatest: () => void;
  /**
   * Where the visible candles are on screen (px inside the chart box): the plot's size without the price and time
   * scales, each candle's column from high to low, and the legend's box. A panel laid over the chart uses it to
   * stay off the candles.
   */
  candleBoxes: () => CandleBoxes | null;
};
export type CandleBoxes = { width: number; height: number; cols: { x: number; top: number; bottom: number }[]; legend: { w: number; h: number } };

const C = { bg: "#0b0f17", grid: "#1a2230", text: "#8292a8", border: "#263244", up: "#00c087", down: "#f45b69", line: "#4f8cff" };
export type { ChartStyle };
/** Borders and wicks keep the candle colour unless it would vanish into the background (e.g. black on dark). */
const edgeFor = (color: string, t: ChartTheme) => (Math.abs(luminance(color) - luminance(t.bg)) < 0.2 ? t.edge : color);
const withAlpha = (hex: string, a: number) => `${hex.slice(0, 7)}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
const SCALE: Record<ScaleMode, PriceScaleMode> = { normal: PriceScaleMode.Normal, log: PriceScaleMode.Logarithmic, percent: PriceScaleMode.Percentage };
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const sid = () => Math.random().toString(36).slice(2, 9);
const fmtNum = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtVol = (v: number) => v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toFixed(2);

/** Heikin Ashi candles (smoothed: each open is the midpoint of the previous candle's body). */
export function heikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (const b of bars) {
    const close = (b.open + b.high + b.low + b.close) / 4;
    const prev = out[out.length - 1];
    const open = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2;
    out.push({ time: b.time, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close), volume: b.volume });
  }
  return out;
}

/** Time left until the current bar closes (for bars up to a day long; hidden when the bar is already over). */
function BarCountdown({ open, step }: { open: number; step: number }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  const left = open + step - now / 1000;
  if (!now || step > 86400 || left <= 0 || left > step) return null;
  const s = Math.floor(left), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return <span className="text-muted" title="Thời gian còn lại của nến hiện tại">⏳ {h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`}</span>;
}

/** An indicator output drawn as one series, and where its values come from (computed[ci].out[key]). */
type Feed = { series: ISeriesApi<"Line" | "Histogram">; ci: number; key: string; kind: "line" | "histogram" | "segment" };
type Built = { deps: unknown[]; bars: Bar[]; marks: string; feeds: Feed[] };
type Computed = { out: Record<string, unknown> }[];

/**
 * What a tick of the forming candle cannot update in place: the indicator markers (their count and the newest
 * one) and whether each segment output (trendlines) has a value on the last bar, which starts or ends a segment.
 */
function markSignature(computed: Computed, n: number) {
  const parts: string[] = [];
  for (const { out } of computed) {
    for (const k of ["markers", "priceMarkers"]) {
      const list = out[k];
      if (!Array.isArray(list)) continue;
      const m = list[list.length - 1] as { time?: number; text?: string; position?: string } | undefined;
      parts.push(`${list.length}${m ? `${m.time}${m.text ?? ""}${m.position ?? ""}` : ""}`);
    }
    for (const v of Object.values(out)) if (Array.isArray(v) && v.length === n) parts.push(isNum(v[n - 1]) ? "1" : "0");
  }
  return parts.join("|");
}

type Props = {
  bars: Bar[];
  digits: number;
  barSeconds: number;
  chartType: ChartType;
  scaleMode: ScaleMode;
  style: ChartStyle;
  indicators: ActiveIndicator[];
  hlines: HLine[];
  shapes: Shape[];
  hidden: boolean;
  selected: string | null;
  magnet: boolean;
  events: ChartEvent[];
  /** Detected patterns, key levels and session boxes. */
  auto: AutoDraw;
  /** Higher-timeframe candles behind the chart's own; the newest follows the live price (see htfCandles). */
  htf?: { tf: string; bars: Bar[]; label: string; opacity: number } | null;
  tradeMarkers: TimedMarker[];
  tradeLines: PriceLineSpec[];
  /** each indicator pane's share of the chart's height, in % (0 = keep what the user dragged) */
  panePct?: number;
  /**
   * "all": price and indicator panes. "price": the price pane only (indicators kept to what they draw on price, such
   * as divergence lines); their own panes are shown elsewhere. "panes": only the indicators' own panes, the price hidden
   * (the docked RSI chart); with `followRange` it follows the main chart, otherwise it scrolls on its own
   */
  paneMode?: "all" | "price" | "panes";
  /** the main chart writes its visible range here */
  publishRange?: RangeStore;
  /** a "panes" chart keeps the right edge and the candle spacing of this range (its own width shows more or fewer bars) */
  followRange?: RangeStore;
  /** the shared crosshair (see crossStore) and this chart's name in it */
  crosshair?: CrossStore;
  crossId?: string;
  /** vertical lines to draw for the bar under the crosshair (on this chart or the other one) */
  hoverLines?: (time: number) => HoverLine[];
  /** false: signal texts are dropped (pattern names, targets, indicator marker texts such as "Vol ×2.9"); arrows, dots and lines stay */
  patternText?: boolean;
  tool: Tool;
  onAddLine: (price: number) => void;
  onAddShape: (shape: Shape) => void;
  onSelect: (id: string | null) => void;
  /** A drawing was moved or resized by dragging (called once, on release). */
  onChangeShape: (shape: Shape) => void;
  /** Bumps when the symbol/timeframe changes, so the view refits instead of keeping the old zoom. */
  viewKey: string;
  /** The forming candle from the live stream, merged over the last bar here so only the chart re-renders per tick. */
  live?: LiveBarStore;
  liveKey?: string;
  ref?: Ref<ChartHandle>;
};

/**
 * Price series (several styles) + indicators (overlay or own pane) + horizontal price lines + drawings, economic
 * events and copy-trade activity, on Lightweight Charts v5. The library's attribution logo stays on (licence).
 */
export function PriceChart({ live: liveStore = NO_LIVE, liveKey = "", ...rest }: Props) {
  const liveState = useLiveBar(liveStore);
  const bars = useMemo(() => withLive(rest.bars, liveKey, liveState), [rest.bars, liveKey, liveState]);
  return <PriceChartView {...rest} bars={bars} />;
}

function PriceChartView(props: Props) {
  const { bars, digits, barSeconds, chartType, scaleMode, style, indicators, hlines, shapes, hidden, selected, events, auto, tradeMarkers, tradeLines, tool, viewKey, ref, patternText = true, htf, panePct = 0, paneMode = "all", publishRange, followRange, crosshair } = props;
  const panesOnly = paneMode === "panes";
  const paneFor = useRef("");
  const host = useRef<HTMLDivElement>(null);
  const legend = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<ISeriesApi<SeriesType> | null>(null);
  const overlay = useRef<ChartOverlay>(new ChartOverlay());
  const extra = useRef<ISeriesApi<"Line" | "Histogram">[]>([]);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const lines = useRef<IPriceLine[]>([]);
  const posLines = useRef<IPriceLine[]>([]);
  const markers = useRef<ReturnType<typeof createSeriesMarkers<Time>> | null>(null);
  const fittedFor = useRef("");
  // what the last full build drew, so a tick of the forming candle can update it in place
  const built = useRef<Built | null>(null);
  const points = useRef<Pt[]>([]);
  const live = useRef(props);
  useEffect(() => { live.current = props; });
  // the bar under the crosshair, with its time: after a switch of symbol or timeframe the same position is another bar,
  // or none at all when the new chart has fewer of them
  const [hover, setHover] = useState<{ i: number; time: number } | null>(null);
  const [vlines, setVlines] = useState<{ x: number; l: HoverLine }[]>([]);
  // the mouse is over this chart (it then writes the shared crosshair; otherwise it follows it)
  const over = useRef(false);
  // hidden signal texts by bar time; the hover box only re-renders when the bar under the mouse changes
  const tipsAt = useRef(new Map<number, Tip[]>());
  const [tip, setTip] = useState<{ time: number; x: number; y: number; items: Tip[] } | null>(null);

  const display = useMemo(() => (chartType === "heikin" ? heikinAshi(bars) : bars), [bars, chartType]);
  // bar times only change with a new candle, symbol or timeframe, not when the forming candle ticks
  const shape = bars.length ? `${bars.length}:${bars[0].time}:${bars[bars.length - 1].time}` : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on `shape`: the times are the same on a live tick
  const index = useMemo(() => new TimeIndex(bars.map((b) => b.time), barSeconds), [shape, barSeconds]);
  // background, grid, text and border colours (a template's or a custom background's)
  const theme = useMemo(() => chartTheme(style), [style]);
  const computed = useMemo(() => indicators.flatMap((ind) => {
    const def = BY_ID[ind.id];
    if (!def || !bars.length) return [];
    try { return [{ ind, def, out: compute(ind.id, bars, ind.params) }]; } catch { return []; }
  }), [bars, indicators]);

  useImperativeHandle(ref, () => ({
    screenshot: () => chart.current?.takeScreenshot(true, false) ?? null,
    showRange: (seconds) => {
      const c = chart.current, { bars: bs, barSeconds: step } = live.current;
      if (!c || !bs.length) return;
      if (seconds == null) { c.timeScale().fitContent(); return; }
      const idx = new TimeIndex(bs.map((b) => b.time), step);
      const from = Math.max(0, idx.logical(bs[bs.length - 1].time - seconds));
      c.timeScale().setVisibleLogicalRange({ from, to: bs.length - 1 + 5 });
    },
    toLatest: () => chart.current?.timeScale().scrollToRealTime(),
    candleBoxes: () => {
      const c = chart.current, sr = main.current, el = host.current, { bars: bs } = live.current;
      if (!c || !sr || !el || !bs.length) return null;
      const ts = c.timeScale(), r = ts.getVisibleLogicalRange();
      if (!r) return null;
      const height = c.panes()[0]?.getHeight() ?? el.clientHeight;
      const cols: CandleBoxes["cols"] = [];
      for (let i = Math.max(0, Math.floor(r.from)); i <= Math.min(bs.length - 1, Math.ceil(r.to)); i++) {
        const x = ts.logicalToCoordinate(i as Logical), top = sr.priceToCoordinate(bs[i].high), bottom = sr.priceToCoordinate(bs[i].low);
        if (x != null && top != null && bottom != null) cols.push({ x, top, bottom });
      }
      const lg = legend.current;
      return { width: ts.width(), height, cols, legend: { w: lg ? lg.offsetWidth + 8 : 0, h: lg ? lg.offsetHeight + 4 : 0 } };
    },
  }), []);

  // create once
  useEffect(() => {
    if (!host.current) return;
    const c = createChart(host.current, {
      autoSize: true,
      // indicator panes are split off by a separator that can be dragged to resize them
      layout: { background: { color: C.bg }, textColor: C.text, fontFamily: "var(--font-geist-sans), system-ui", panes: { separatorColor: C.border, separatorHoverColor: "rgba(79,140,255,0.45)", enableResize: true }, attributionLogo: false },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.border },
      timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false, rightOffset: 12, tickMarkFormatter: tickLabel },
      localization: { timeFormatter: (t: Time) => crossLabel(t, live.current.barSeconds) },
      crosshair: { mode: 0 },
    });
    const o = overlay.current;

    /** Screen point -> (time, price), pulled onto the nearest open/high/low/close when the magnet is on. */
    const toPt = (x: number, y: number): Pt | null => {
      const pt = o.toPoint(x, y);
      const { magnet, bars: bs } = live.current;
      if (!pt || !magnet) return pt;
      const i = o.index.barAt(pt.t);
      const b = i == null ? null : bs[i];
      if (!b) return pt;
      const near = [b.open, b.high, b.low, b.close].reduce((best, v) => (Math.abs(v - pt.p) < Math.abs(best - pt.p) ? v : best));
      return { t: b.time, p: near };
    };
    const draft = (kind: ShapeKind, pts: Pt[], cur: Pt | null): Shape | null => {
      const all = cur ? [...pts, cur] : pts;
      if (!all.length) return null;
      return { id: "preview", kind, a: all[0], b: all[1] ?? all[0], ...(all[2] ? { c: all[2] } : {}) };
    };

    // Shape tools: each click adds a point; the crosshair previews; the last click finishes.
    // Two quick clicks arrive as a double-click (the second "click" is not reported), so both are handled.
    const onPoint = (p: { point?: { x: number; y: number } }) => {
      const { tool: t, onAddLine, onAddShape, onSelect } = live.current;
      if (!p.point) return;
      const s = main.current;
      if (!t) {
        onSelect(o.shapeAt(p.point.x, p.point.y, host.current?.clientWidth ?? 0));
        return;
      }
      if (t === "hline") {
        const price = s?.coordinateToPrice(p.point.y);
        if (price != null) onAddLine(Number(price));
        return;
      }
      const pt = toPt(p.point.x, p.point.y);
      if (!pt) return;
      const prev = points.current[points.current.length - 1];
      if (prev && prev.t === pt.t && Math.abs(prev.p - pt.p) < 1e-9) return;   // the same click reported twice
      const pts = [...points.current, pt];
      if (pts.length < SHAPE_POINTS[t]) { points.current = pts; return; }
      points.current = [];
      o.update({ preview: null });
      let text: string | undefined;
      if (t === "text") {
        text = window.prompt("Nội dung ghi chú", "")?.trim().slice(0, 120);
        if (!text) return;
      }
      const shape = draft(t, pts, null)!;
      onAddShape({ ...shape, id: sid(), ...(text ? { text } : {}) });
    };
    c.subscribeClick(onPoint);
    c.subscribeDblClick(onPoint);
    c.subscribeCrosshairMove((p) => {
      const { tool: t, bars: bs } = live.current;
      // legend follows the crosshair; off the chart it shows the last bar
      const i = p.logical == null || !p.point ? null : Math.round(p.logical);
      const under = i != null ? bs[i] : undefined;
      setHover((cur) => (i == null || !under ? null : cur?.i === i && cur.time === under.time ? cur : { i, time: under.time }));
      const { crosshair: cross, crossId: me = "chart" } = live.current;
      if (cross && over.current) cross.set(under ? { time: under.time, from: me } : null);
      // thin bars are hard to hit: take the nearest bar with a hidden text within ~8px of the mouse
      let at: number | null = null;
      if (i != null && p.point && tipsAt.current.size) {
        const spacing = Math.max(1, c.timeScale().options().barSpacing);
        const reach = Math.min(4, Math.floor(8 / spacing));
        for (const d of [0, ...Array.from({ length: reach }, (_, k) => [-(k + 1), k + 1]).flat()]) {
          const b = bs[i + d];
          if (b && tipsAt.current.has(b.time)) { at = b.time; break; }
        }
      }
      const items = at != null ? tipsAt.current.get(at) : undefined;
      const pos = p.point;
      setTip((cur) => (!items || !pos ? null : cur?.time === at ? cur : { time: at!, x: pos.x, y: pos.y, items }));
      if (!t || t === "hline" || !p.point) return;
      const pt = toPt(p.point.x, p.point.y);
      if (pt) o.update({ preview: draft(t, points.current, pt) });
    });

    // Drag a drawing's body to move it, or a handle to resize it. While dragging, the chart's own pan and zoom are
    // off so the chart stays still. Runs in the capture phase, before the chart sees the press.
    const el = host.current;
    let drag: { id: string; part: HandlePart | "body"; start: Pt; orig: Shape; now: Shape | null } | null = null;
    const local = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onDown = (e: PointerEvent) => {
      const { tool: t, shapes: list, onSelect } = live.current;
      if (e.button !== 0 || t) return;
      const { x, y } = local(e);
      const hit = o.grab(x, y, el.clientWidth);
      const shape = hit && list.find((s) => s.id === hit.id);
      const start = shape ? o.toPoint(x, y) : null;
      if (!hit || !shape || !start) return;
      drag = { id: hit.id, part: hit.part, start, orig: shape, now: null };
      c.applyOptions({ handleScroll: false, handleScale: false });
      onSelect(hit.id);
    };
    const onMove = (e: PointerEvent) => {
      const { x, y } = local(e);
      if (!drag) {
        // hint what a press would do: move the shape, or resize it from a handle
        if (!live.current.tool && x >= 0 && y >= 0 && x <= el.clientWidth && y <= el.clientHeight) {
          const g = o.grab(x, y, el.clientWidth);
          el.style.cursor = !g ? "" : g.part === "body" ? "move" : "nwse-resize";
        }
        return;
      }
      const to = toPt(x, y);
      if (!to) return;
      drag.now = o.dragged(drag.orig, drag.part, drag.start, to);
      const now = drag.now;
      o.update({ shapes: live.current.shapes.map((s) => (s.id === now.id ? now : s)) });
    };
    const onUp = () => {
      if (!drag) return;
      c.applyOptions({ handleScroll: true, handleScale: true });
      if (drag.now) live.current.onChangeShape(drag.now);
      drag = null;
    };
    // A touchpad pinch arrives as a wheel event with ctrlKey. Over a chart it means zoom the chart, never the page:
    // the browser's pinch zoom enlarges the whole page and pushes the price scale and the watchlist out of the window.
    // The chart still gets the event and zooms itself when it may (a chart that follows another one does not).
    const onWheel = (e: WheelEvent) => { if (e.ctrlKey) e.preventDefault(); };
    el.addEventListener("wheel", onWheel, { capture: true, passive: false });
    el.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    chart.current = c;
    return () => {
      el.removeEventListener("wheel", onWheel, true);
      el.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      c.remove();
      chart.current = null; main.current = null; markers.current = null; extra.current = []; vol.current = null; lines.current = []; posLines.current = [];
    };
  }, []);

  // the price series: rebuilt when the style changes, and the overlay and markers move to the new one
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const candle = { upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down };
    const s: ISeriesApi<SeriesType> =
      chartType === "bars" ? c.addSeries(BarSeries, { upColor: C.up, downColor: C.down, thinBars: false })
      : chartType === "line" ? c.addSeries(LineSeries, { color: C.line, lineWidth: 2 })
      : chartType === "area" ? c.addSeries(AreaSeries, { lineColor: C.line, topColor: "rgba(79,140,255,0.35)", bottomColor: "rgba(79,140,255,0.02)", lineWidth: 2 })
      : c.addSeries(CandlestickSeries, chartType === "hollow" ? { ...candle, upColor: "rgba(0,0,0,0)" } : candle, 0);
    const o = overlay.current;
    s.attachPrimitive(o);
    const m = createSeriesMarkers(s, []);
    markers.current = m;
    main.current = s;
    return () => {
      if (chart.current !== c) return;   // the chart is already gone
      s.detachPrimitive(o);
      m.detach();
      markers.current = null; lines.current = []; posLines.current = [];
      c.removeSeries(s);
      main.current = null;
    };
  }, [chartType]);

  // "panes": the price series, its scale and the volume stay out of sight, and the view is driven by followRange
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    main.current?.applyOptions({ visible: !panesOnly });
    c.priceScale("right", 0).applyOptions({ visible: !panesOnly });
    const own = !(panesOnly && followRange);
    c.applyOptions({ handleScroll: own, handleScale: own });
  }, [panesOnly, chartType, followRange]);
  // the shared crosshair: written while the mouse is here, followed while it is on the other chart; and the
  // vertical lines for the bar under it, kept in place while the view scrolls
  useEffect(() => {
    const c = chart.current, el = host.current;
    if (!c || !el) return;
    const enter = () => { over.current = true; };
    const leave = () => {
      over.current = false;
      const cross = live.current.crosshair;
      if (cross && cross.get()?.from === (live.current.crossId ?? "chart")) cross.set(null);
      if (!cross) setVlines([]);
    };
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    const place = () => {
      const { hoverLines: f, crosshair: cross } = live.current;
      const p = cross?.get();
      if (!f || !p) { setVlines((v) => (v.length ? [] : v)); return; }
      const ts = c.timeScale();
      const next = f(p.time).flatMap((l) => {
        const x = ts.timeToCoordinate(l.t as Time);
        return x == null ? [] : [{ x, l }];
      });
      setVlines((v) => (v.length === next.length && v.every((a, k) => a.x === next[k].x && a.l === next[k].l) ? v : next));
    };
    const follow = () => {
      const { crosshair: cross, crossId: me = "chart", bars: bs } = live.current;
      const p = cross?.get();
      if (p && p.from !== me) {
        const s = main.current;
        const b = bs.find((x) => x.time === p.time);
        if (s && b) c.setCrosshairPosition(b.close, p.time as Time, s);
        else c.clearCrosshairPosition();
      } else if (!p && !over.current) c.clearCrosshairPosition();
      place();
    };
    const off = crosshair?.subscribe(follow);
    const ts = c.timeScale();
    ts.subscribeVisibleLogicalRangeChange(place);
    return () => {
      off?.();
      ts.unsubscribeVisibleLogicalRangeChange(place);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
    };
  }, [crosshair]);

  useEffect(() => {
    const c = chart.current;
    if (!c || !publishRange) return;
    const ts = c.timeScale();
    const f = (r: { from: number; to: number } | null) => {
      if (r) publishRange.set({ from: r.from, to: r.to, width: ts.width(), left: host.current?.getBoundingClientRect().left ?? 0 });
    };
    const again = () => requestAnimationFrame(() => f(ts.getVisibleLogicalRange()));
    ts.subscribeVisibleLogicalRangeChange(f);
    f(ts.getVisibleLogicalRange());
    // a resized or moved chart (panel dragged, layout changed) tells its followers where it now is
    const ro = new ResizeObserver(again);
    if (host.current) ro.observe(host.current);
    window.addEventListener("resize", again);
    return () => { ts.unsubscribeVisibleLogicalRangeChange(f); ro.disconnect(); window.removeEventListener("resize", again); };
  }, [publishRange]);
  useEffect(() => {
    const c = chart.current;
    if (!c || !followRange) return;
    const apply = () => {
      const r = followRange.get();
      if (r && Number.isFinite(r.from) && Number.isFinite(r.to)) c.timeScale().setVisibleLogicalRange(followed(r, c.timeScale().width(), host.current?.getBoundingClientRect().left ?? 0));
    };
    apply();
    // a resized panel shows more or fewer bars at the same spacing
    const ro = new ResizeObserver(() => requestAnimationFrame(apply));
    if (host.current) ro.observe(host.current);
    const off = followRange.subscribe(apply);
    return () => { off(); ro.disconnect(); };
  }, [followRange]);

  // colours: background, grid and candles (borders and wicks stay visible even for black-on-dark candles)
  useEffect(() => {
    const c = chart.current, s = main.current;
    if (!c || !s) return;
    const t = theme;
    c.applyOptions({
      layout: { background: { color: t.bg }, textColor: t.text, panes: { separatorColor: t.border } },
      grid: { vertLines: { color: t.grid, visible: t.showGrid }, horzLines: { color: t.grid, visible: t.showGrid } },
      rightPriceScale: { borderColor: t.border },
      timeScale: { borderColor: t.border },
    });
    const eu = edgeFor(style.up, t), ed = edgeFor(style.down, t);
    if (chartType === "candles" || chartType === "heikin" || chartType === "hollow") {
      s.applyOptions({
        upColor: chartType === "hollow" ? "rgba(0,0,0,0)" : style.up, downColor: style.down,
        borderUpColor: eu, borderDownColor: ed, wickUpColor: eu, wickDownColor: ed,
      });
    } else if (chartType === "bars") s.applyOptions({ upColor: eu, downColor: ed });
    else {
      // "Đường" / "Vùng": one colour for the line, the area fading from it
      const lc = style.lineColor || C.line;
      s.applyOptions(chartType === "line" ? { color: lc } : { lineColor: lc, topColor: withAlpha(lc, 0.35), bottomColor: withAlpha(lc, 0.02) });
    }
    // current-price line and its axis label; an empty colour follows the last candle (green up, red down)
    const pl = { ...PRICE_LINE_DEFAULT, ...style.priceLine };
    s.applyOptions({
      priceLineVisible: pl.visible, lastValueVisible: pl.visible, priceLineColor: pl.color ?? "",
      priceLineWidth: pl.width, priceLineStyle: LINE_STYLE[pl.dash],
    });
  }, [style.up, style.down, style.priceLine, style.lineColor, theme, chartType]);

  // price format and scale
  useEffect(() => {
    main.current?.applyOptions({ priceFormat: { type: "price", precision: digits, minMove: 1 / 10 ** digits } });
    overlay.current.update({ digits });
  }, [digits, chartType]);
  useEffect(() => {
    chart.current?.priceScale("right").applyOptions({ mode: SCALE[scaleMode] });
  }, [scaleMode]);

  // switching or leaving a tool drops a half-drawn shape
  useEffect(() => {
    points.current = [];
    overlay.current.update({ preview: null });
  }, [tool]);

  // prices + indicators + markers
  useEffect(() => {
    const c = chart.current, s = main.current;
    if (!c || !s) return;
    const line = chartType === "line" || chartType === "area";
    const point = (b: Bar) => (line ? { time: b.time as UTCTimestamp, value: b.close } : { ...b, time: b.time as UTCTimestamp });
    // a candle colour that would vanish into the background (white on light, black on dark) turns grey here
    const visible = (color: string) => Math.abs(luminance(color) - luminance(theme.bg)) < 0.2 ? (style.bg === "dark" ? "#6b7280" : "#9aa4b2") : color;
    const volUp = withAlpha(visible(style.up), 0.45), volDown = withAlpha(visible(style.down), 0.45);
    const volPoint = (b: Bar) => ({ time: b.time as UTCTimestamp, value: b.volume, color: b.close >= b.open ? volUp : volDown });

    // Only the forming candle moved (the live stream, twice a second): update the last point of each series in
    // place. Rebuilding every series and pane on each tick is what made the chart stutter.
    const n = bars.length;
    const deps: unknown[] = [s, index, chartType, viewKey, style.volume, style.up, style.down, style.bg, theme, patternText, digits, panePct, paneMode,
      JSON.stringify(tradeMarkers), JSON.stringify(auto.patterns), indicators, computed.length];
    const marks = markSignature(computed, n);
    const prev = built.current;
    if (prev && n > 1 && prev.bars.length === n && prev.bars[n - 2] === bars[n - 2] && prev.bars[n - 1].time === bars[n - 1].time
      && prev.marks === marks && deps.every((d, k) => Object.is(d, prev.deps[k]))) {
      const time = bars[n - 1].time as UTCTimestamp;
      s.update(point(display[n - 1]));
      vol.current?.update(volPoint(bars[n - 1]));
      for (const f of prev.feeds) {
        const out = computed[f.ci]?.out;
        const v = (out?.[f.key] as unknown[] | undefined)?.[n - 1];
        if (f.kind === "histogram") {
          const own = computed[f.ci]?.ind.styles?.[f.key]?.color;
          const color = !own && Array.isArray(out?.colors) ? (out.colors as string[])[n - 1] : undefined;
          if (isNum(v)) f.series.update({ time, value: v, ...(color ? { color } : {}) });
        } else if (isNum(v)) f.series.update({ time, value: v });
        else if (f.kind === "line") f.series.update({ time });
      }
      built.current = { ...prev, bars };
      return;
    }

    // The markers on the price series belong to the bars it had. The library places them again, against whatever
    // data it holds, each time a series is removed below; with another timeframe's bars in place that lookup finds
    // nothing and throws ("Value is null"). They come off first and the new set goes on at the end of the rebuild.
    markers.current?.setMarkers([]);
    s.setData(display.map(point));
    overlay.current.update({ index });
    const feeds: Feed[] = [];

    // volume bars along the bottom fifth of the price pane, on their own hidden scale
    if (style.volume) {
      if (!vol.current) {
        vol.current = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false }, 0);
        c.priceScale("vol", 0).applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
      }
      vol.current.setData(bars.map(volPoint));
    } else if (vol.current) {
      c.removeSeries(vol.current);
      vol.current = null;
    }
    c.priceScale("right", 0).applyOptions({ scaleMargins: { top: 0.1, bottom: style.volume ? 0.22 : 0.08 } });

    // indicator panes are rebuilt on every update; keep the heights the user dragged them to
    const heights = c.panes().slice(1).map((p) => p.getStretchFactor());
    for (const x of extra.current) c.removeSeries(x);
    extra.current = [];
    while (c.panes().length > 1) c.removePane(c.panes().length - 1);

    const allMarkers: SeriesMarker<Time>[] = [];
    // with "Ẩn chữ" the signal texts come off the markers and wait here for the mouse
    const tips = new Map<number, Tip[]>();
    const keepTip = (time: number | null | undefined, text: string | undefined, color: string) => {
      if (patternText || time == null || !text) return;
      const list = tips.get(time) ?? [];
      if (!list.some((x) => x.text === text)) list.push({ text, color });
      tips.set(time, list);
    };
    let pane = 0;
    for (const [ci, { ind, def, out }] of computed.entries()) {
      if (panesOnly && def.overlay) continue;
      // -1: this indicator's own pane is not drawn here (paneMode "price")
      const own = def.overlay ? 0 : paneMode === "price" ? -1 : ++pane;
      let first: ISeriesApi<"Line"> | null = null;
      for (const o of def.outputs ?? []) {
        const values = out[o.key];
        if (!Array.isArray(values)) continue;
        // an output may draw on the price pane from an indicator in its own pane (divergence lines on price)
        const target = o.pane === "price" ? 0 : own;
        if (target < 0 || (panesOnly && target === 0)) continue;
        const user = ind.styles?.[o.key];
        // a colour picked by the user replaces the per-bar colours (rising/falling histogram bars)
        const colors = !user?.color && Array.isArray(out.colors) ? (out.colors as string[]) : null;
        if (o.kind === "histogram") {
          const h = c.addSeries(HistogramSeries, { color: user?.color ?? o.color, priceLineVisible: false, lastValueVisible: false }, target);
          h.setData(bars.flatMap((b, i) => isNum(values[i]) ? [{ time: b.time as UTCTimestamp, value: values[i] as number, ...(colors?.[i] ? { color: colors[i] } : {}) }] : []));
          extra.current.push(h);
          feeds.push({ series: h, ci, key: o.key, kind: "histogram" });
        } else {
          const label = target > 0 && !o.quiet;
          const opts = {
            color: user?.color ?? o.color, lineWidth: (user?.width ?? o.lineWidth ?? 1) as 1 | 2 | 3 | 4,
            lineStyle: (user?.dash ? LINE_STYLE[user.dash] : o.lineStyle ?? 0) as LineStyle, priceLineVisible: false,
            lastValueVisible: label, crosshairMarkerVisible: false, lineVisible: !o.dots,
            pointMarkersVisible: Boolean(o.dots), title: label ? o.label : "",
          };
          // a quiet output holds separate straight segments (trendlines): one series each, since a line series
          // joins its points across whitespace and would link one segment to the next
          const runs: { time: UTCTimestamp; value: number }[][] = [];
          if (o.quiet) {
            let run: { time: UTCTimestamp; value: number }[] = [];
            bars.forEach((b, i) => {
              if (isNum(values[i])) run.push({ time: b.time as UTCTimestamp, value: values[i] as number });
              else if (run.length) { runs.push(run); run = []; }
            });
            if (run.length) runs.push(run);
          }
          for (const data of o.quiet ? runs : [null]) {
            const l = c.addSeries(LineSeries, opts, target);
            l.setData(data ?? bars.map((b, i) => isNum(values[i]) ? { time: b.time as UTCTimestamp, value: values[i] as number } : { time: b.time as UTCTimestamp }));
            extra.current.push(l);
            // a segment follows the forming candle only if it reaches the last bar
            if (!data) feeds.push({ series: l, ci, key: o.key, kind: "line" });
            else if (data === runs[runs.length - 1] && data[data.length - 1].time === bars[n - 1].time) feeds.push({ series: l, ci, key: o.key, kind: "segment" });
            if (target > 0 && !first) first = l;
          }
          if (target > 0 && o === def.outputs?.[0] && first) for (const lv of def.levels ?? []) first.createPriceLine({ price: lv, color: theme.border, lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
        }
      }
      // per-bar background wash (market phase): full-height columns on a hidden scale, behind the candles
      if (Array.isArray(out.background) && (def.overlay ? !panesOnly : own > 0)) {
        const shade = out.background as (string | null)[];
        const bg = c.addSeries(HistogramSeries, { priceScaleId: `bg${ci}`, priceLineVisible: false, lastValueVisible: false, base: 0 }, def.overlay ? 0 : own);
        c.priceScale(`bg${ci}`, def.overlay ? 0 : own).applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
        bg.setData(bars.flatMap((b, i) => shade[i] ? [{ time: b.time as UTCTimestamp, value: 1, color: shade[i] as string }] : [{ time: b.time as UTCTimestamp }]));
        bg.setSeriesOrder(0);
        extra.current.push(bg);
      }
      const asMarkers = (list: unknown) => (Array.isArray(list) ? (list as { time: number; text?: string; color?: string }[]) : [])
        .map((m) => {
          keepTip(m.time, m.text, m.color ?? theme.text);
          return { ...m, time: m.time as UTCTimestamp, ...(patternText ? {} : { text: undefined }) } as SeriesMarker<Time>;
        });
      if (def.overlay) allMarkers.push(...asMarkers(out.markers));
      // an indicator in its own pane marks that pane, and may mark the price too (priceMarkers)
      else if (first && Array.isArray(out.markers) && out.markers.length) createSeriesMarkers(first, asMarkers(out.markers));
      if (!panesOnly) allMarkers.push(...asMarkers(out.priceMarkers));
    }
    for (const { signal, ...m } of panesOnly ? [] : tradeMarkers) {
      const t = index.snap(m.time);
      if (t == null) continue;
      if (signal) keepTip(t, m.text, m.color);
      allMarkers.push({ ...m, time: t as UTCTimestamp, ...(signal && !patternText ? { text: undefined } : {}) });
    }
    // detected chart patterns: name at the bar the label sits on, target at the pattern's end
    for (const pat of auto.patterns) {
      const color = pat.bias > 0 ? style.up : pat.bias < 0 ? style.down : theme.text;
      keepTip(index.snap(pat.label.t), `${pat.name} · ${STATUS_TEXT[pat.status] ?? pat.status}`, color);
      if (pat.target != null && pat.status !== "expired" && pat.status !== "failed") keepTip(index.snap(pat.end), `Mục tiêu ${fmtNum(pat.target, digits)}`, color);
    }
    tipsAt.current = tips;
    // a new indicator pane starts small (a quarter of the price pane); with a share picked in the screen layout every
    // indicator pane gets it whenever that share or the number of panes changes, and keeps what is dragged after
    const nPanes = c.panes().length - 1;
    const share = nPanes > 0 && panePct > 0 ? Math.min(panePct / 100, 0.8 / nPanes) : 0;
    const want = `${panePct}:${nPanes}:${paneMode}`;
    if (panesOnly) {
      // the hidden price pane shrinks to almost nothing on every rebuild (removing the other panes resets it); the
      // indicator panes share the height, as dragged once they exist
      c.panes()[0].setStretchFactor(0.001);
      for (let i = 1; i <= nPanes; i++) c.panes()[i].setStretchFactor(paneFor.current !== want ? 1 : heights[i - 1] ?? 1);
    } else if (share > 0 && paneFor.current !== want) {
      c.panes()[0].setStretchFactor(1);
      for (let i = 1; i <= nPanes; i++) c.panes()[i].setStretchFactor(share / (1 - nPanes * share));
    } else for (let i = 1; i < c.panes().length; i++) c.panes()[i].setStretchFactor(heights[i - 1] ?? 0.25);
    paneFor.current = want;
    markers.current?.setMarkers(allMarkers.sort((a, b) => (a.time as number) - (b.time as number)));

    const follow = followRange?.get();
    if (follow) c.timeScale().setVisibleLogicalRange(followed(follow, c.timeScale().width(), host.current?.getBoundingClientRect().left ?? 0));
    else if (fittedFor.current !== viewKey && bars.length) {
      c.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 150), to: bars.length + 12 });
      fittedFor.current = viewKey;
    }
    built.current = { deps, bars, marks, feeds };
  }, [bars, display, index, computed, indicators, chartType, tradeMarkers, viewKey, style.volume, style.up, style.down, style.bg, theme, patternText, auto.patterns, digits, panePct, paneMode, panesOnly, followRange]);

  useEffect(() => { overlay.current.update({ shapes, hidden, selected }); }, [shapes, hidden, selected]);
  useEffect(() => { overlay.current.update({ events }); }, [events]);

  useEffect(() => { overlay.current.update({ auto, patternText }); }, [auto, patternText]);
  // the big candles: rebuilt from the chart's bars, so the newest moves with each live tick (only the tail is redone)
  useEffect(() => {
    overlay.current.update({
      htf: htf ? { label: htf.label, opacity: htf.opacity, up: style.up, down: style.down, candles: htfCandles(htf.bars, bars, htf.tf) } : null,
    });
  }, [htf, bars, style.up, style.down]);

  // horizontal lines (bell = price alert armed) and open copy-trade positions
  useEffect(() => {
    const s = main.current;
    if (!s) return;
    for (const l of lines.current) s.removePriceLine(l);
    lines.current = hidden ? [] : hlines.map((h) => s.createPriceLine({
      price: h.price, color: h.alert ? "#4f8cff" : "#f5b942", lineWidth: 1, lineStyle: 0, axisLabelVisible: true, title: h.alert ? "🔔" : "",
    }));
  }, [hlines, hidden, chartType]);
  useEffect(() => {
    const s = main.current;
    if (!s) return;
    for (const l of posLines.current) s.removePriceLine(l);
    posLines.current = tradeLines.map((l) => s.createPriceLine({
      price: l.price, color: l.color, lineWidth: 1, lineStyle: l.dashed ? 2 : 0, axisLabelVisible: true, title: l.title,
    }));
  }, [tradeLines, chartType]);

  // ---------- legend: values of the bar under the crosshair (or the last bar) ----------
  const hovered = hover && display[hover.i]?.time === hover.time ? hover.i : null;
  const i = hovered ?? display.length - 1;
  const bar = display[i];
  const prevClose = i > 0 ? display[i - 1].close : null;
  const change = bar && prevClose ? bar.close - prevClose : null;
  const tone = change == null || change >= 0 ? "text-up" : "text-down";
  // the docked indicator chart names only its own panes' indicators, without the candle's prices
  const legendInds = computed.filter(({ def }) => !panesOnly || !def.overlay).map(({ ind, def, out }) => {
    const vals = (def.outputs ?? []).flatMap((o) => {
      const v = (out[o.key] as unknown[] | undefined)?.[i];
      return isNum(v) ? [{ color: ind.styles?.[o.key]?.color ?? o.color, v }] : [];
    });
    // an indicator may name the state of the bar (market phase: "Tăng · 12 nến")
    const st = Array.isArray(out.status) ? (out.status as ({ text: string; color: string } | null)[])[i] : null;
    return { uid: ind.uid, name: def.name.replace(/\s*\(.*\)$/, ""), vals, status: st ?? null };
  });

  return (
    <>
      <div ref={host} className={`absolute inset-0 ${tool ? "cursor-crosshair" : ""}`} />
      {vlines.map(({ x, l }) => (
        <div key={`${l.t}:${l.label}`} aria-hidden className="pointer-events-none absolute top-0 bottom-7 z-10" style={{ left: Math.round(x), borderLeft: `1px ${l.dashed ? "dashed" : "solid"} ${l.color}` }}>
          {l.label && !panesOnly && (
            <span className="absolute top-14 left-1 whitespace-nowrap rounded px-1 text-[10px] leading-4 text-white" style={{ background: l.color }}>{l.label}</span>
          )}
        </div>
      ))}
      {tip && !patternText && (
        <div role="tooltip" className="pointer-events-none absolute z-20 grid max-w-64 gap-0.5 rounded border border-border bg-panel/95 px-2 py-1 text-[11px] leading-4 shadow-xl"
          style={{ left: tip.x + 14, top: Math.max(4, tip.y - 12 - tip.items.length * 16) }}>
          {tip.items.map((x) => <span key={x.text} style={{ color: x.color }}>{x.text}</span>)}
        </div>
      )}
      {bar && (
        <div ref={legend} className={`pointer-events-none absolute left-2 top-1 z-10 max-w-[calc(100%-5rem)] font-mono text-[11px] leading-4 ${style.bg === "light" ? "text-slate-800" : ""}`}>
          {!panesOnly && <div className="flex flex-wrap gap-x-2">
            {chartType === "line" || chartType === "area" ? (
              <span>C <span className={tone}>{fmtNum(bar.close, digits)}</span></span>
            ) : (
              <>
                <span>O <span className={tone}>{fmtNum(bar.open, digits)}</span></span>
                <span>H <span className={tone}>{fmtNum(bar.high, digits)}</span></span>
                <span>L <span className={tone}>{fmtNum(bar.low, digits)}</span></span>
                <span>C <span className={tone}>{fmtNum(bar.close, digits)}</span></span>
              </>
            )}
            {change != null && prevClose ? (
              <span className={tone}>{change >= 0 ? "+" : ""}{fmtNum(change, digits)} ({change >= 0 ? "+" : ""}{((change / prevClose) * 100).toFixed(2)}%)</span>
            ) : null}
            {bar.volume > 0 && <span className="text-muted">Vol {fmtVol(bar.volume)}</span>}
            {chartType === "heikin" && <span className="text-muted">(Heikin Ashi)</span>}
            {hovered == null && display.length > 0 && <BarCountdown open={display[display.length - 1].time} step={barSeconds} />}
          </div>}
          {legendInds.filter((x) => x.vals.length || x.status).map((x) => (
            <div key={x.uid} className="flex flex-wrap gap-x-1.5 text-muted">
              <span>{x.name}</span>
              {x.status && <span className="font-semibold" style={{ color: x.status.color }}>{x.status.text}</span>}
              {x.vals.map((v, k) => <span key={k} style={{ color: v.color }}>{fmtNum(v.v, Math.abs(v.v) >= 1000 ? 2 : Math.min(4, Math.max(2, digits)))}</span>)}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
