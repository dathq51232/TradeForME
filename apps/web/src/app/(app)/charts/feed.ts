"use client";
// Bars for one chart: the first load, the live candle (Binance websocket) or polling, shared by the main chart
// and the side chart. Also the higher-timeframe candles drawn behind a lower-timeframe chart.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  SYMBOLS, TIMEFRAMES, binanceInterval, tfSeconds, parseBinance, usesFutures, scaleBars, fetchFuturesUsd, joinDaily, isWeekend,
  BINANCE_SPOT_HOST, BINANCE_SPOT_STREAM, BINANCE_FUTURES_STREAM,
} from "@qt/shared/market";
import { bucketStart, resample } from "@qt/core/series";
import { createLiveBar, withLive } from "./live-bar";
import { loadMt5, useMt5 } from "./mt5-price";
import type { Bar } from "./price-chart";
import type { HtfDraw } from "./chart-overlay";

export type BarsResponse = { bars: Bar[]; source: string; realtime: boolean; factor?: number; /** the MT5 multiplier in `bars` and `factor` (mt5-price.ts) */ mt5?: number; note?: string; error?: string };

const getJson = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r.json();
};
async function fetchApi(symbol: string, tf: string, limit: number): Promise<BarsResponse> {
  try {
    const r = await fetch(`/api/bars?symbol=${symbol}&tf=${tf}&limit=${limit}`);
    const j: BarsResponse = await r.json();
    return r.ok ? j : { bars: [], source: "", realtime: false, error: j.error ?? `HTTP ${r.status}` };
  } catch (e) {
    return { bars: [], source: "", realtime: false, error: (e as Error).message };
  }
}
const isDaily = (tf: string) => tfSeconds(tf) >= 86400;
/** Perpetual candles straight from Binance in the browser (CORS open): used when the server could not reach fapi
 * (it answers 451 from US cloud regions) and only had Yahoo's delayed prices (`res`). */
async function fetchFuturesBars(symbol: string, tf: string, limit: number, res: BarsResponse): Promise<BarsResponse | null> {
  const ticker = SYMBOLS[symbol].futures!;
  try {
    const daily = isDaily(tf);
    const [got, older] = await Promise.all([
      fetchFuturesUsd(getJson, ticker, daily ? "1D" : tf, daily ? 1500 : limit),
      !daily ? null : tf === "1D" ? res : fetchApi(symbol, "1D", 1500),
    ]);
    const days = older ? joinDaily(older.bars, got.bars) : got.bars;
    const bars = (daily && tf !== "1D" ? resample(days, tf) : days).slice(-limit);
    return bars.length ? { bars, source: `Binance Futures ${ticker}`, realtime: true, factor: got.factor ?? 1 } : null;
  } catch { return null; }
}
/** Bars from the server or, for a perpetual it cannot reach, from Binance here; at the MT5 broker's price while it is known. */
export async function fetchBars(symbol: string, tf: string, limit: number): Promise<BarsResponse> {
  const info = SYMBOLS[symbol];
  const [api, mt5] = await Promise.all([fetchApi(symbol, tf, limit), loadMt5(symbol)]);
  const res = !api.realtime && info?.futures && usesFutures(info, tf) ? (await fetchFuturesBars(symbol, tf, limit, api)) ?? api : api;
  if (!res.source.startsWith("Binance Futures") || res.error) return res;
  return mt5.k ? { ...res, bars: scaleBars(res.bars, mt5.k), factor: (res.factor ?? 1) * mt5.k, mt5: mt5.k } : res;
}
/** Websocket for the live candle: Binance spot or futures, whichever the bars came from; null = poll the API. */
function streamUrl(source: string | undefined, tf: string) {
  const m = /^Binance (Futures )?([A-Z0-9]+)/.exec(source ?? "");
  if (!m) return null;
  return `${m[1] ? BINANCE_FUTURES_STREAM : BINANCE_SPOT_STREAM}${m[2].toLowerCase()}@kline_${binanceInterval(tf)}`;
}
/**
 * A websocket that comes back by itself: Binance drops connections after 24 h and on network blips. Reconnects with
 * a growing delay (1 s up to 30 s), also when no message came for `staleMs` (a socket that is open but silent).
 * Returns the close function.
 */
/**
 * Up to `total` bars, paging back from now (oldest first), for the backtest. Binance sources page straight from the
 * browser (CORS open, and the server may be refused with 451): spot 1000 bars a request, perpetual 1500, converted
 * like the first page. Other sources, and days and weeks (the perpetual is younger than those charts), page through
 * `/api/bars?end=`. Stops early
 * when nothing older comes back. `onProgress(got)` after each page; source and notes are the first page's.
 */
export async function fetchHistory(symbol: string, tf: string, total: number, onProgress?: (got: number) => void): Promise<BarsResponse> {
  const first = await fetchBars(symbol, tf, Math.min(1500, total));
  if (first.error || first.bars.length < 2) return first;
  let bars = first.bars;
  onProgress?.(bars.length);
  const m = /^Binance (Futures )?([A-Z0-9]+)$/.exec(first.source);
  const older = async (n: number): Promise<Bar[]> => {
    const end = bars[0].time;
    if (m?.[1] && !isDaily(tf)) return scaleBars((await fetchFuturesUsd(getJson, m[2], tf, n, end)).bars, first.mt5);
    if (m && !m[1]) {
      const r = await fetch(`${BINANCE_SPOT_HOST}/api/v3/klines?symbol=${m[2]}&interval=${binanceInterval(tf)}&limit=${Math.min(n, 1000)}&endTime=${end * 1000 - 1}`);
      return r.ok ? parseBinance(await r.json()) : [];
    }
    const r = await fetch(`/api/bars?symbol=${encodeURIComponent(symbol)}&tf=${tf}&limit=${Math.min(n, 1500)}&end=${end}`);
    const j = (await r.json().catch(() => ({}))) as Partial<BarsResponse>;
    return r.ok ? scaleBars(j.bars ?? [], first.mt5) : [];
  };
  while (bars.length < total) {
    const page = (await older(total - bars.length).catch(() => [] as Bar[])).filter((b) => b.time < bars[0].time);
    if (!page.length) break;
    bars = page.concat(bars);
    onProgress?.(bars.length);
  }
  return { ...first, bars };
}

export function liveSocket(url: string, onMessage: (data: unknown) => void, staleMs = 60_000) {
  let ws: WebSocket | null = null;
  let closed = false;
  let delay = 1000;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let lastMsg = Date.now();
  const open = () => {
    if (closed) return;
    lastMsg = Date.now();
    ws = new WebSocket(url);
    ws.onmessage = (ev) => {
      lastMsg = Date.now();
      delay = 1000;
      try { onMessage(JSON.parse(ev.data)); } catch { /* not JSON: ignore */ }
    };
    ws.onclose = () => {
      if (closed) return;
      retry = setTimeout(open, delay);
      delay = Math.min(delay * 2, 30_000);
    };
  };
  const watchdog = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN && Date.now() - lastMsg > staleMs) ws.close();
  }, 10_000);
  open();
  return () => { closed = true; clearTimeout(retry); clearInterval(watchdog); ws?.close(); };
}

/**
 * Bars of `symbol` at `tf`, kept fresh. The forming candle goes to the `live` store (only its subscribers
 * re-render, see live-bar.ts); `data` changes on a load and when a new candle opens.
 * `usdFactors`: live perpetual -> spot USD multipliers, so gold from the USDT perpetual shows in USD.
 */
export function useBarsFeed(symbol: string, tf: string, usdFactors: RefObject<Record<string, number>>) {
  const [data, setData] = useState<BarsResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const tfInfo = TIMEFRAMES.find((t) => t.tf === tf) ?? TIMEFRAMES.find((t) => t.tf === "1h")!;
  const key = `${symbol}:${tf}`;
  const load = useCallback((quiet = false) => {
    let alive = true;
    fetchBars(symbol, tf, tfInfo.bars).then((res) => {
      if (!alive || (quiet && res.error)) return;
      setData(res);
      setUpdatedAt(Date.now());
      setLoadedKey(`${symbol}:${tf}`);
    });
    return () => { alive = false; };
  }, [symbol, tf, tfInfo.bars]);
  useEffect(() => load(), [load]);

  const [live] = useState(createLiveBar);
  const dataRef = useRef(data);
  useEffect(() => { dataRef.current = data; }, [data]);

  // MT5 came, went or moved against Binance by more than a hundredth of a percent: candles loaded before are off by that
  const mt5 = useMt5(symbol).k ?? 1;
  const loadedMt5 = data?.source.startsWith("Binance Futures") && loadedKey === key ? data.mt5 ?? 1 : null;
  const moved = loadedMt5 != null && Math.abs(mt5 / loadedMt5 - 1) > 1e-4;
  useEffect(() => (moved ? load(true) : undefined), [moved, load]);

  // Binance spot (crypto) and futures (gold, silver, oil intraday): kline stream in the browser, no server cost.
  // Others (broker bars, Yahoo): poll the cached API; broker bars arrive every minute, so a little faster.
  const stream = streamUrl(data?.source, tf);
  const step = tfSeconds(tf);
  const streamFut = /^Binance Futures ([A-Z0-9]+)/.exec(data?.source ?? "")?.[1];
  const streamFactor = data?.factor;
  const pollMs = data?.source.startsWith("Giá broker") ? 10_000 : 30_000;
  useEffect(() => {
    if (!stream) {
      let cancel = () => {};
      const t = setInterval(() => { cancel = load(true); }, pollMs);
      return () => { clearInterval(t); cancel(); };
    }
    let pending: Bar | null = null;
    let ended: Bar | null = null;   // the last message of a candle whose next one has already started
    let reloadedAt = 0;
    const close = liveSocket(stream, (msg) => {
      const k = (msg as { k?: { t: number; o: string; h: string; l: string; c: string; v: string } }).k;
      if (!k) return;
      // no daily candle on a weekend, as on MT5 (joinDaily)
      if (streamFut && step === 86400 && isWeekend(k.t / 1000)) return;
      const f = (streamFut && usdFactors.current[streamFut]) || streamFactor || 1;
      if (pending && pending.time < k.t / 1000) ended = pending;
      pending = { time: k.t / 1000, open: +k.o * f, high: +k.h * f, low: +k.l * f, close: +k.c * f, volume: +k.v };
    });
    // apply at most twice a second: indicators are recomputed on every update. The forming candle goes to the live
    // store; page state changes only when a new candle opens.
    const t = setInterval(() => {
      if (!pending) return;
      const bar = pending, end = ended; pending = ended = null;
      const d = dataRef.current;
      const last = d?.bars[d.bars.length - 1];
      // both came within one tick: the candle still closes on its final price, high and low
      if (last && end?.time === last.time) live.set(stream, end);
      if (!last || bar.time < last.time) return;
      if (bar.time === last.time) { live.set(stream, bar); return; }
      // candles missed while the socket was down: fetch the bars again instead of leaving a hole
      if (bar.time > last.time + step) {
        if (Date.now() - reloadedAt > 30_000) { reloadedAt = Date.now(); cancelLoad = load(true); }
        return;
      }
      // a new candle: the one that closed keeps its last streamed values
      const closed = live.get();
      setData((d) => {
        if (!d || !d.bars.length) return d;
        const bs = withLive(d.bars, stream, closed);
        const l = bs[bs.length - 1];
        if (bar.time < l.time) return d;
        return { ...d, bars: bar.time === l.time ? [...bs.slice(0, -1), bar] : [...bs.slice(1), bar] };
      });
      setUpdatedAt(Date.now());
    }, 500);
    let cancelLoad = () => {};
    return () => { clearInterval(t); close(); cancelLoad(); };
  }, [stream, pollMs, load, step, streamFut, streamFactor, live, usdFactors]);

  return { data, loading: loadedKey !== key, updatedAt, live, stream, streamKey: stream ?? "", step, tfInfo, key };
}

// ---------- higher-timeframe candles ----------
export type HtfCandle = HtfDraw["candles"][number];

/** Timeframes larger than `tf`, the ones its chart can show behind its own candles. */
export const largerTimeframes = (tf: string) => TIMEFRAMES.filter((t) => tfSeconds(t.tf) > tfSeconds(tf));
/** The next larger timeframe that holds several candles of `tf` (5m -> 1H, 1H -> 1D), for the "Tự động" choice. */
export function autoHtf(tf: string) {
  const s = tfSeconds(tf);
  return largerTimeframes(tf).find((t) => tfSeconds(t.tf) >= s * 4)?.tf ?? null;
}

/**
 * Bars of the main-trend timeframe (`trendTf`, e.g. 4H under a 1H chart): enough of them (400) for EMA200, refreshed
 * every 5 minutes; null while off or loading.
 */
export function useTrendBars(symbol: string, trendTf: string | null): Bar[] | null {
  const [got, setGot] = useState<{ key: string; bars: Bar[] } | null>(null);
  const key = trendTf ? `${symbol}:${trendTf}` : "";
  useEffect(() => {
    if (!trendTf) return;
    let alive = true;
    const run = () => fetchBars(symbol, trendTf, 400).then((r) => { if (alive && !r.error) setGot({ key: `${symbol}:${trendTf}`, bars: r.bars }); });
    run();
    const t = setInterval(run, 300_000);
    return () => { alive = false; clearInterval(t); };
  }, [symbol, trendTf]);
  return useMemo(() => (got && got.key === key ? got.bars : null), [got, key]);
}

/**
 * Higher-timeframe bars of `symbol`, refreshed every minute; null while off. How many: enough to cover the
 * lower-timeframe chart (`tf` bars back), at least a few.
 */
export function useHtfBars(symbol: string, tf: string, htf: string | null): Bar[] | null {
  const [got, setGot] = useState<{ key: string; bars: Bar[] } | null>(null);
  const key = htf ? `${symbol}:${htf}` : "";
  useEffect(() => {
    if (!htf) return;
    const lowBars = TIMEFRAMES.find((t) => t.tf === tf)?.bars ?? 600;
    const limit = Math.min(500, Math.max(10, Math.ceil((lowBars * tfSeconds(tf)) / tfSeconds(htf)) + 2));
    let alive = true;
    const run = () => fetchBars(symbol, htf, limit).then((r) => { if (alive && !r.error) setGot({ key: `${symbol}:${htf}`, bars: r.bars }); });
    run();
    const t = setInterval(run, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [symbol, tf, htf]);
  return useMemo(() => (got && got.key === key ? got.bars : null), [got, key]);
}

/**
 * The higher-timeframe candles over the span of the chart's `bars`: the fetched ones, with the newest updated (or
 * a new one started) from the chart's own bars, so the big candle moves with the live price.
 */
export function htfCandles(htf: Bar[], bars: Bar[], htfTf: string): HtfCandle[] {
  if (!htf.length || !bars.length) return [];
  const sec = tfSeconds(htfTf);
  const first = bars[0].time;
  const out: Bar[] = htf.filter((c) => c.time + sec > first).map((c) => ({ ...c }));
  const lastStart = out.length ? out[out.length - 1].time : -Infinity;
  // only the chart's bars from the newest fetched big candle on
  let i = bars.length - 1;
  while (i > 0 && bars[i - 1].time >= lastStart) i--;
  for (; i < bars.length; i++) {
    const b = bars[i];
    if (b.time < lastStart) continue;
    const start = bucketStart(b.time, htfTf);
    const cur = out[out.length - 1];
    if (cur && cur.time === start) {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    } else if (!cur || start > cur.time) {
      out.push({ time: start, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
    }
  }
  return out.map((c, k) => ({ ...c, end: Math.min(out[k + 1]?.time ?? Infinity, c.time + sec) }));
}
