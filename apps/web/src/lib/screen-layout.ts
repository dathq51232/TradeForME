"use client";
// Where the screen's panels go: the app menu, the watchlist column, the chart's docked panels (scalp card, today's
// trades) and how tall the indicator panes (RSI…) are. Saved in this browser. The menu and watchlist positions are
// also mirrored as data attributes on <html> (data-menu, data-wlpos) so plain CSS variants place them before the
// first paint (see PANEL_RESTORE_SCRIPT and globals.css); the rest is read by React through useScreenLayout().
import { useSyncExternalStore } from "react";
import { SCREEN_KEY } from "./panels";

export type DockPanel = "rsi" | "scalp";
export type ScreenLayout = {
  /** the app menu: a column on the left or right, or a bar across the top */ menu: "left" | "right" | "top";
  /** watchlist + reading column */ watch: "right" | "left" | "bottom";
  /**
   * the chart's own panels: "auto" puts them in a column beside the chart on a landscape screen and in a row under
   * it on a portrait one; "side" / "below" force one; "float" lays them over the chart
   */
  dock: "auto" | "side" | "below" | "float";
  /** which side of the chart the panel column sits */ dockSide: "left" | "right";
  /** panels in their order, each shown or not */ panels: { id: DockPanel; show: boolean }[];
  /** share of the chart's height for each indicator pane (RSI…), 0 = as dragged */ panePct: number;
  /**
   * where RSI and the other pane indicators go: "dock" a panel in the panel column, "own" a column of its own beside
   * the chart (a row under it on a portrait screen), "under" back under the chart as panes
   */
  rsiPlace: "dock" | "own" | "under";
  /** the RSI chart follows the main chart's scroll and zoom (same candle spacing), or scrolls on its own */
  rsiSync: boolean;
  /** sizes in px set by dragging the borders; 0 = automatic */
  sizes: { dock: number; rsiCol: number; rsiH: number; wl: number; chartH: number; wlH: number; split: number };
};
/** px, except `split`: the first panel's share (%) of a row of two panels under the chart */
export const SIZE_LIMITS = { dock: [200, 900], rsiCol: [180, 1400], rsiH: [100, 1200], wl: [160, 640], chartH: [240, 2400], wlH: [100, 1000], split: [15, 85] } as const;
export const SIZE_DEFAULT = { dock: 320, rsiCol: 420, rsiH: 0, wl: 256, chartH: 0, wlH: 0, split: 50 };
/** sizes that are 0 until dragged (0: the layout decides) */
const AUTO_SIZES = new Set<string>(["rsiH", "chartH", "wlH"]);

export const DOCK_LABELS: Record<DockPanel, string> = { rsi: "RSI / chỉ báo riêng (khi đặt trong cột panel)", scalp: "Scalp: tín hiệu, lịch sử, đa khung, vốn" };
export const SCREEN_DEFAULT: ScreenLayout = {
  menu: "left", watch: "right", dock: "auto", dockSide: "right",
  panels: [{ id: "rsi", show: true }, { id: "scalp", show: true }], panePct: 25,
  rsiPlace: "dock", rsiSync: true, sizes: SIZE_DEFAULT,
};
/** A dragged size kept within its limits (0 stays 0: automatic). */
export function clampSize(k: keyof typeof SIZE_LIMITS, v: number) {
  if (!Number.isFinite(v) || v <= 0) return AUTO_SIZES.has(k) ? 0 : SIZE_DEFAULT[k];
  return Math.round(Math.min(SIZE_LIMITS[k][1], Math.max(SIZE_LIMITS[k][0], v)));
}
export { SCREEN_KEY };
const PANE_PCTS = [0, 15, 20, 25, 30, 35, 40, 50];

/** Only known values, so an old or hand-edited entry cannot break the page. */
export function cleanScreen(raw: unknown): ScreenLayout {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<ScreenLayout>;
  const d = SCREEN_DEFAULT;
  // "phase" (the multi-timeframe phase panel) is part of the structure board over the chart now: dropped from saved entries
  const ids = new Set<DockPanel>(["rsi", "scalp"]);
  // the scalp's two old panels (signal card, today's trades) are one panel now: it keeps the first one's place
  const renamed = Array.isArray(s.panels)
    ? (s.panels as { id: string; show?: boolean }[]).map((p) => (p && (p.id === "scalpCard" || p.id === "scalpDay") ? { ...p, id: "scalp" } : p))
    : null;
  const panels = renamed ? renamed.filter((p): p is { id: DockPanel; show?: boolean } => !!p && ids.has(p.id as DockPanel)).map((p) => ({ id: p.id, show: p.show !== false })) : [];
  // a panel added since the entry was saved goes where the default order puts it
  d.panels.forEach((p, k) => { if (!panels.some((q) => q.id === p.id)) panels.splice(Math.min(k, panels.length), 0, p); });
  return {
    menu: s.menu === "right" || s.menu === "top" ? s.menu : "left",
    watch: s.watch === "left" || s.watch === "bottom" ? s.watch : "right",
    dock: s.dock === "side" || s.dock === "below" || s.dock === "float" ? s.dock : "auto",
    dockSide: s.dockSide === "left" ? "left" : "right",
    panels: panels.filter((p, k) => panels.findIndex((q) => q.id === p.id) === k),
    panePct: PANE_PCTS.includes(Number(s.panePct)) ? Number(s.panePct) : d.panePct,
    rsiPlace: s.rsiPlace === "own" || s.rsiPlace === "under" ? s.rsiPlace : "dock",
    rsiSync: s.rsiSync !== false,
    sizes: Object.fromEntries((Object.keys(SIZE_DEFAULT) as (keyof typeof SIZE_DEFAULT)[])
      .map((k) => [k, clampSize(k, Number(s.sizes?.[k]))])) as ScreenLayout["sizes"],
  };
}
export { PANE_PCTS };

let cache: { raw: string | null; value: ScreenLayout } | null = null;
function read(): ScreenLayout {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(SCREEN_KEY); } catch { /* storage blocked */ }
  if (cache && cache.raw === raw) return cache.value;
  let parsed: unknown = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { /* broken entry: defaults */ }
  cache = { raw, value: cleanScreen(parsed) };
  return cache.value;
}
const listeners = new Set<() => void>();
function subscribe(f: () => void) {
  listeners.add(f);
  const onStorage = (e: StorageEvent) => { if (e.key === SCREEN_KEY) f(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(f); window.removeEventListener("storage", onStorage); };
}

/** Applies the CSS-placed parts (menu, watchlist) to <html>. */
export function applyScreenAttrs(s: ScreenLayout) {
  const html = document.documentElement;
  if (s.menu === "left") html.removeAttribute("data-menu"); else html.setAttribute("data-menu", s.menu);
  if (s.watch === "right") html.removeAttribute("data-wlpos"); else html.setAttribute("data-wlpos", s.watch);
}
export function saveScreen(s: ScreenLayout) {
  const v = cleanScreen(s);
  try { window.localStorage.setItem(SCREEN_KEY, JSON.stringify(v)); } catch { /* this visit only */ }
  cache = { raw: JSON.stringify(v), value: v };
  applyScreenAttrs(v);
  for (const f of listeners) f();
}
export function useScreenLayout(): ScreenLayout {
  return useSyncExternalStore(subscribe, read, () => SCREEN_DEFAULT);
}

const LANDSCAPE = "(orientation: landscape) and (min-width: 1024px)";
/** true on a landscape screen wide enough to give the chart a side column. */
export function useLandscape(): boolean {
  return useSyncExternalStore(
    (f) => { const m = window.matchMedia(LANDSCAPE); m.addEventListener("change", f); return () => m.removeEventListener("change", f); },
    () => window.matchMedia(LANDSCAPE).matches,
    () => true,
  );
}
