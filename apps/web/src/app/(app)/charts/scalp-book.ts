"use client";
// The scalp trades of one chart, fixed from the moment they are signalled (@qt/core/scalp: scalpBook), kept in this
// browser so a reload, another timeframe or a new USD rate does not work them out again with other prices.
// One localStorage entry per symbol, timeframe, price source and scalp setting: another setting is another strategy.
import { useEffect, useMemo } from "react";
import { scalpBook, type ScalpBook, type ScalpMode, type ScalpTrade } from "@qt/core/scalp";
import type { Bar } from "./price-chart";

const PREFIX = "qt-scalp:";
const VERSION = 1;
/** Books kept at most; the ones not opened for the longest time go first. */
const MAX_BOOKS = 24;

/** Books read or written this visit: spares parsing on every price, and keeps working with storage blocked. */
const cache = new Map<string, { raw: string | null; book: ScalpBook | null }>();

function parse(raw: string | null): ScalpBook | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as { v?: number; seen?: number; trades?: ScalpTrade[] };
    if (j.v !== VERSION || !Number.isFinite(j.seen) || !Array.isArray(j.trades)) return null;
    const ok = j.trades.every((t) => t && Number.isFinite(t.time) && Number.isFinite(t.entry) && Number.isFinite(t.sl) && (t.tps?.length === 3 || (t.early && t.tps?.length === 1)) && t.walk && Array.isArray(t.reasons));
    return ok ? { seen: j.seen!, trades: j.trades } : null;
  } catch { return null; }
}
function read(key: string): ScalpBook | null {
  const had = cache.get(key);
  let raw: string | null;
  try { raw = window.localStorage.getItem(PREFIX + key); } catch { return had?.book ?? null; }
  if (had && (had.raw === raw || raw === null)) return had.book;   // unchanged, or never stored (full or blocked)
  const book = parse(raw);
  cache.set(key, { raw, book });
  return book;
}
function save(key: string, book: ScalpBook) {
  if (cache.get(key)?.book === book) return;
  const raw = JSON.stringify({ v: VERSION, at: Date.now(), ...book });
  cache.set(key, { raw, book });
  try {
    if (window.localStorage.getItem(PREFIX + key) === null) prune();
    window.localStorage.setItem(PREFIX + key, raw);
  } catch { cache.set(key, { raw: null, book }); /* this visit only */ }
}
function prune() {
  const all: { k: string; at: number }[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (!k?.startsWith(PREFIX)) continue;
    const at = Number(/"at":(\d+)/.exec(window.localStorage.getItem(k)?.slice(0, 60) ?? "")?.[1]) || 0;
    all.push({ k, at });
  }
  all.sort((a, b) => b.at - a.at).slice(MAX_BOOKS - 1).forEach((x) => window.localStorage.removeItem(x.k));
}

const NONE: ScalpTrade[] = [];
/**
 * The trades of the open chart. `bars`: the last one is still forming. `ready` false while the bars (or the larger
 * timeframe the trend filter reads) are not the ones of `bookKey` yet: nothing is read or written then, so a trade is
 * never fixed on another symbol's candles.
 */
export function useScalpBook({ bookKey, bars, ready, mode, right, trend, main, gate, maxRiskAtr }: {
  bookKey: string; bars: Bar[]; ready: boolean; mode: ScalpMode; right: number; trend: "ema" | "main" | "off"; main: (string | null)[] | undefined; /** the main trend at a bar */ gate?: (time: number) => number; maxRiskAtr: number;
}): ScalpTrade[] {
  const out = useMemo(
    () => (ready && bars.length ? { key: bookKey, ...scalpBook(bars, read(bookKey), { mode, right, trend, main, gate, maxRiskAtr }) } : null),
    [bookKey, bars, ready, mode, right, trend, main, gate, maxRiskAtr],
  );
  useEffect(() => { if (out) save(out.key, out.book); }, [out]);
  return out?.trades ?? NONE;
}
