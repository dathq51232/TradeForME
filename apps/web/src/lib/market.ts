import "server-only";
import {
  SYMBOLS, BINANCE_NATIVE, binanceInterval, parseBinance, COINBASE_NATIVE, parseCoinbase,
  YAHOO_NATIVE, parseYahoo, parseBrokerRows, BINANCE_SPOT_HOST, usesFutures, fetchFuturesUsd, joinDaily,
} from "@qt/shared/market";
import { nativeBase, parseTf, resample, isIntraday } from "@qt/core/series";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/supabase/env";

export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type BarsResult = {
  symbol: string; tf: string; bars: Bar[];
  source: string;          // shown under the chart
  realtime: boolean;       // false = delayed or proxy data; never labelled LIVE (design §5.2)
  factor?: number;         // Binance perpetual -> spot USD multiplier of the newest bar (the live stream applies it too)
  note?: string;
};

const UA = { "User-Agent": "Mozilla/5.0 (compatible; QuantTerminalCloud/1.0)", Accept: "application/json" };

async function getJson(url: string, timeoutMs = 8000) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} ${res.status}`), { status: res.status });
  return res.json();
}

const finish = (bars: Bar[], base: string, tf: string, limit: number) =>
  (base === tf ? bars : resample(bars, tf)).slice(-limit);

// api.binance.com answers 451 from US cloud regions; the market-data mirror does not.
const BINANCE_HOSTS = [BINANCE_SPOT_HOST, "https://api.binance.com"];

/** Spot klines. `end` (unix seconds): only bars that open before it, for paging back through history. */
async function binance(ticker: string, tf: string, limit: number, end?: number): Promise<Bar[]> {
  const base = nativeBase(tf, BINANCE_NATIVE);
  if (!base) throw new Error(`Binance: no ${tf}`);
  const ratio = Math.max(1, Math.round(parseTf(tf).seconds / parseTf(base).seconds));
  const want = Math.min(limit * ratio + ratio, 5000);
  const page = 1000;
  let lastErr: unknown;
  for (const host of BINANCE_HOSTS) {
    try {
      let out: Bar[] = [];
      let before: number | null = end ? end * 1000 - 1 : null;
      while (out.length < want) {
        const n = Math.min(page, want - out.length);
        const rows = await getJson(`${host}/api/v3/klines?symbol=${ticker}&interval=${binanceInterval(base)}&limit=${n}${before ? `&endTime=${before}` : ""}`);
        if (!rows.length) break;
        out = parseBinance(rows).concat(out);
        before = rows[0][0] - 1;
        if (rows.length < n) break;
      }
      return finish(out, base, tf, limit);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function coinbase(product: string, tf: string, limit: number): Promise<Bar[]> {
  const base = nativeBase(tf, Object.keys(COINBASE_NATIVE));
  if (!base) throw new Error(`Coinbase: no ${tf}`);
  const rows = await getJson(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=${COINBASE_NATIVE[base]}`);
  return finish(parseCoinbase(rows), base, tf, limit);
}

async function yahoo(sym: string, tf: string, limit: number): Promise<Bar[]> {
  const base = nativeBase(tf, Object.keys(YAHOO_NATIVE));
  if (!base) throw new Error(`Yahoo: no ${tf}`);
  const [interval, range] = YAHOO_NATIVE[base];
  const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${interval}&range=${range}&includePrePost=false`);
  return finish(parseYahoo(j, !isIntraday(base)), base, tf, limit);
}

/**
 * The perpetual in spot USD (fapi answers 451 from US regions too: the caller falls back). Daily and weekly charts
 * continue into the years before it opened with Yahoo's futures.
 */
async function futures(info: { futures?: string; yahoo?: string }, tf: string, limit: number, end?: number) {
  const ticker = info.futures!;
  if (isIntraday(tf)) return fetchFuturesUsd(getJson, ticker, tf, limit, end);
  const [recent, older] = await Promise.all([
    fetchFuturesUsd(getJson, ticker, "1D", 1500),
    info.yahoo ? yahoo(info.yahoo, "1D", 5000).catch(() => []) : [],
  ]);
  const days = joinDaily(older, recent.bars);
  return { bars: finish(end ? days.filter((b) => b.time < end) : days, "1D", tf, limit), factor: recent.factor };
}

/** The newest M1 candles the master EA sent for `symbol`, at most `limit`, oldest first. */
export async function mt5Minutes(symbol: string, limit: number): Promise<Bar[]> {
  const { url, key } = supabaseEnv();
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await db.from("bars_m1").select("ts, o, h, l, c, v").eq("symbol", symbol).order("ts", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  return parseBrokerRows(data ?? []);
}

/** Broker M1 bars pushed by the master EA, when Binance cannot be reached: fresh (last bar < 5 min), intraday, and
 * enough of them for a chart (the EA only sends prices while it runs). */
async function broker(symbol: string, tf: string, limit: number): Promise<Bar[] | null> {
  if (!isIntraday(tf) || parseTf(tf).seconds > 14400) return null;
  const bars = await mt5Minutes(symbol, Math.min(limit * (parseTf(tf).seconds / 60), 20_000));
  if (!bars.length || Date.now() / 1000 - bars[bars.length - 1].time > 300) return null;
  const out = finish(bars, "1m", tf, limit);
  return out.length >= Math.min(limit, 100) ? out : null;
}

/**
 * Bars for a supported symbol, trying the best source first. With `end` (unix seconds) only bars opening before it:
 * the backtest pages back through history this way. Binance goes back as far as it has; the broker feed is skipped,
 * and Coinbase / Yahoo only return what their single request covers (an empty page ends the paging).
 */
export async function getBars(symbol: string, tf: string, limit: number, end?: number): Promise<BarsResult> {
  const info = SYMBOLS[symbol];
  if (!info) throw Object.assign(new Error(`Unknown symbol ${symbol}`), { status: 400 });
  const errors: string[] = [];

  const before = (bars: Bar[]) => (end ? bars.filter((b) => b.time < end).slice(-limit) : bars);
  if (info.binance) {
    try {
      return { symbol, tf, bars: await binance(info.binance, tf, limit, end), source: `Binance ${info.binance}`, realtime: true };
    } catch (e) { errors.push(String((e as Error).message)); }
  }
  if (info.futures && usesFutures(info, tf)) {
    try {
      const { bars, factor } = await futures(info, tf, limit, end);
      return { symbol, tf, bars, source: `Binance Futures ${info.futures}`, realtime: true, factor: factor ?? 1 };
    } catch (e) { errors.push(String((e as Error).message)); }
  }
  if (info.broker && !end) {
    const b = await broker(symbol, tf, limit).catch(() => null);
    if (b?.length) return { symbol, tf, bars: b, source: "Giá broker (EA master)", realtime: true };
  }
  if (info.coinbase) {
    try {
      return { symbol, tf, bars: before(await coinbase(info.coinbase, tf, limit)), source: `Coinbase ${info.coinbase}`, realtime: true };
    } catch (e) { errors.push(String((e as Error).message)); }
  }
  if (info.yahoo) {
    try {
      return {
        symbol, tf, bars: before(await yahoo(info.yahoo, tf, limit)), source: `Yahoo ${info.yahoo}`, realtime: false,
        note: `${info.proxy ?? info.yahoo}: giá tham khảo, có thể trễ và lệch so với giá broker.`,
      };
    } catch (e) { errors.push(String((e as Error).message)); }
  }
  throw Object.assign(new Error(`Không lấy được dữ liệu ${symbol}: ${errors.join("; ")}`), { status: 502 });
}
