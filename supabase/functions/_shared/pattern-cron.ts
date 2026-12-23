// POST /pattern-cron — called every minute by pg_cron (through pg_net) with header x-qt-cron.
// Right after a candle of a timeframe closes, for each (symbol, timeframe) a user follows and for every market of
// the signal log: read the closed bars with the chart's own recognition (vendor/*.js, the same code as the web app)
// and turn what just happened into
//   events   what followers are told once (pattern_notify): pattern formed, pattern breakout, small wedge ready /
//            broken, candlestick pattern, and the two alerts with a measured edge: a structure break on a timeframe
//            where breaks beat a coin with the RSI past 30 / 70 its way, and a reversal candle at the slow EMA on the
//            side and confluence that beat a coin (vendor/signal-stats.js holds the measurements);
//            All of them only on the side of the main trend (vendor/big-trend.js: H4 and D1 together, W not against);
//   log      every directional signal with the two levels that decide it (signal_log_add), written once when it is
//            first read; later runs record which level price reached first (signal_log_resolve). The log is the
//            track record of the readings as they were live.
// Then send the Telegram messages. Right after the daily close it also runs the long-term trend alerts
// (trend-cron.ts).
// Runtime-neutral (Web APIs only) so the Node test suite runs the same code as the Edge Function.
import { HttpError, json, type Db } from "./ea.ts";
import { trendRun, TREND_BARS } from "./trend-cron.ts";
import { candlestickPatterns, chartPatterns, mainTrend, maRejections, microWedges } from "./vendor/patterns.js";
import { atr, rsiOf } from "./vendor/indicators.js";
import { divergences } from "./vendor/rsi-tools.js";
import { marketPhase } from "./vendor/phase.js";
import { structureRead, structureReliable } from "./vendor/structure.js";
import { BIG_FRAMES, bigTrend } from "./vendor/big-trend.js";
import { elliottWaves } from "./vendor/elliott.js";
import { elliottPredictions } from "./vendor/signal-test.js";
import { SIGNAL_STATS, rejectStat } from "./vendor/signal-stats.js";
import {
  SYMBOLS, BINANCE_NATIVE, binanceInterval, parseBinance, YAHOO_NATIVE, parseYahoo, parseBrokerRows, tfSeconds,
  BINANCE_SPOT_HOST, usesFutures, fetchFuturesUsd, joinDaily,
} from "./vendor/market.js";
import { isIntraday, nativeBase, parseTf, resample } from "./vendor/series.js";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type PatternDeps = { db: Db; fetch: Fetch; telegramToken?: string; now?: () => number };
export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type PatternEvent = { type: "formed" | "breakout" | "wedge" | "candle" | "structure" | "reject"; symbol: string; tf: string; key: string; title: string; body: string;
  /** the side it points to, 0 while it has none (a pattern still forming) */ dir: 1 | -1 | 0 };
/** One signal as first read: `hit` proves it right, `fail` wrong; `base` is what a coin scores with those two levels. */
export type LogEntry = {
  key: string; symbol: string; tf: string; kind: string; dir: 1 | -1; title: string; emitted_at: number; price: number;
  hit: number; fail: number; base: number; horizon: number; detail: Record<string, unknown>;
};
export type OpenSignal = { id: number; symbol: string; tf: string; dir: number; price: number; hit: number; fail: number; horizon: number; emitted_at: number };
export type Resolved = { id: number; outcome: "hit" | "miss" | "expired"; resolved_at: number; r: number | null };
type SymbolInfo = { digits: number; binance?: string; futures?: string; futuresDaily?: boolean; yahoo?: string; broker?: boolean };

export const TFS = ["5m", "15m", "30m", "1h", "4h", "1D"];
/** Markets whose signals are logged on every timeframe, whether or not anyone follows them. */
export const LOG_SYMBOLS = ["XAUUSD", "XAGUSD", "WTI", "BRENT", "BTCUSD", "ETHUSD"];
/** The main-trend timeframe of each timeframe (the next one at least 4× larger, like the chart). */
const HTF: Record<string, string> = { "5m": "30m", "15m": "1h", "30m": "4h", "1h": "4h", "4h": "1D" };
const TF_LABEL: Record<string, string> = { "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4", "1D": "D1" };
/** The barrier the studies use: 1.5 ATR either way from the close, 100 candles to reach one. */
const BARRIER_ATR = 1.5, BARRIER_BARS = 100, LEVEL_BARS = 200;
const BARS = 400; // enough history for pivots, ATR and the wedge's impulse
const STATUS: Record<string, string> = { breakoutUp: "đã phá lên", breakoutDown: "đã phá xuống" };

async function rpc(db: Db, fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new HttpError(500, "DB_ERROR", `${fn}: ${error.message}`);
  return data;
}
async function getJson(f: Fetch, url: string, headers: Record<string, string> = {}) {
  const r = await f(url, { headers: { "user-agent": "Mozilla/5.0", accept: "application/json", ...headers }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r.json();
}

/** The chart's sources, in the chart's order: Binance spot, Binance futures in spot USD (gold, silver, oil up to H4;
 * gold on every timeframe), broker M1 bars when fresh, then Yahoo. `count` bars at most. */
export async function getBars(f: Fetch, db: Db, symbol: string, tf: string, now: number, count = BARS): Promise<Bar[]> {
  const info = (SYMBOLS as Record<string, SymbolInfo>)[symbol];
  if (!info) throw new Error(`unknown symbol ${symbol}`);
  const done = (bars: Bar[], base: string) => (base === tf ? bars : (resample(bars, tf) as Bar[])).slice(-count);
  const yahoo = async (tf: string) => {
    const base = nativeBase(tf, Object.keys(YAHOO_NATIVE)) as string;
    const [interval, range] = (YAHOO_NATIVE as Record<string, [string, string]>)[base];
    const j = await getJson(f, `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(info.yahoo!)}?interval=${interval}&range=${range}&includePrePost=false`);
    return { bars: parseYahoo(j, !isIntraday(base)) as Bar[], base };
  };
  const binance = async (hosts: string[], path: string, ticker: string, page: number) => {
    const base = nativeBase(tf, BINANCE_NATIVE) as string;
    const ratio = Math.max(1, Math.round(parseTf(tf).seconds / parseTf(base).seconds));
    for (const host of hosts) {
      try {
        const rows = await getJson(f, `${host}${path}?symbol=${ticker}&interval=${binanceInterval(base)}&limit=${Math.min(page, count * ratio + ratio)}`);
        return done(parseBinance(rows) as Bar[], base);
      } catch { /* next host */ }
    }
    return null;
  };
  if (info.binance) {
    const b = await binance([BINANCE_SPOT_HOST, "https://api.binance.com"], "/api/v3/klines", info.binance, 1000);
    if (b) return b;
  }
  if (info.futures && usesFutures(info, tf)) {
    // 451 from some regions: the next source. In spot USD like the chart, so patterns sit at the prices users see.
    try {
      const get = (url: string) => getJson(f, url);
      if (isIntraday(tf)) return (await fetchFuturesUsd(get, info.futures, tf, count)).bars as Bar[];
      const [recent, older] = await Promise.all([
        fetchFuturesUsd(get, info.futures, "1D", 1500),
        info.yahoo ? yahoo("1D").then((y) => y.bars).catch(() => []) : [],
      ]);
      return done(joinDaily(older, recent.bars) as Bar[], "1D");
    } catch { /* next source */ }
  }
  if (info.broker && isIntraday(tf) && parseTf(tf).seconds <= 14400) {
    const rows = (await rpc(db, "broker_bars_m1", { p_symbol: symbol, p_limit: Math.min(count * (parseTf(tf).seconds / 60), 20000) })) as unknown[] | null;
    const bars = rows?.length ? (parseBrokerRows(rows) as Bar[]) : [];
    if (bars.length && now - bars[bars.length - 1].time <= 300) return done(bars, "1m");
  }
  if (info.yahoo) {
    const y = await yahoo(tf);
    return done(y.bars, y.base);
  }
  throw new Error(`no source for ${symbol}`);
}

/** True in the first two minutes after a candle of `tf` closes (the cron runs every minute; events dedupe). */
export const justClosed = (tf: string, now: number) => now % tfSeconds(tf) < 120;

type Reading = { events: PatternEvent[]; log: LogEntry[] };
type Cell = { n: number; rate: number; coin: number };
const pct = (v: number) => (v * 100).toFixed(1).replace(".", ",");
/** "53,3% trên 2.785 lần (vào ngẫu nhiên: 49,7%)": a measured rate beside what a random entry scores. */
const measured = (c: Cell) => `${pct(c.rate)}% trên ${String(c.n).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} lần (vào ngẫu nhiên: ${pct(c.coin)}%)`;

/**
 * What just happened on the newest closed candle of `all` (the candle still forming is dropped first): the events
 * followers are told about, and every directional signal for the log. `htf`: bars of the main-trend timeframe, for
 * the reversal candles' confluence (without them the timeframe's own trend is used, like the chart).
 */
export function readSignals(symbol: string, tf: string, all: Bar[], now: number, htf?: Bar[]): Reading {
  const step = tfSeconds(tf);
  const bars = all.filter((b) => b.time + step <= now);
  if (bars.length < 60) return { events: [], log: [] };
  const L = bars.length - 1, last = bars[L];
  const recent = (t: number) => t >= last.time - 2 * step;
  const digits = (SYMBOLS as Record<string, SymbolInfo>)[symbol]?.digits ?? 2;
  const px = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  const head = `${symbol} ${TF_LABEL[tf] ?? tf}`;
  const at = new Date(last.time * 1000).toISOString().slice(0, 16).replace("T", " ");
  const events: PatternEvent[] = [];
  const log: LogEntry[] = [];
  const ev = (type: PatternEvent["type"], dir: number, id: string, title: string, body: string) =>
    events.push({ type, symbol, tf, dir: Math.sign(dir) as 1 | -1 | 0, key: `${symbol}|${tf}|${id}`, title: `${head}: ${title}`, body: `${body} Nến đóng ${at} UTC. Chỉ để tham khảo, không phải khuyến nghị.` });
  // a signal is logged with the close it was read on; levels on the wrong side of that close decide nothing
  const note = (kind: string, id: string, dir: number, title: string, hit: number | null | undefined, fail: number | null | undefined, horizon: number, detail: Record<string, unknown> = {}) => {
    if (hit == null || fail == null || !Number.isFinite(hit) || !Number.isFinite(fail) || (dir !== 1 && dir !== -1)) return;
    const dh = dir * (hit - last.close), df = dir * (last.close - fail);
    if (!(dh > 0) || !(df > 0)) return;
    log.push({ key: `${symbol}|${tf}|${kind}|${id}`, symbol, tf, kind, dir, title, emitted_at: last.time + step, price: last.close, hit, fail, base: df / (dh + df), horizon, detail });
  };
  const a = (atr(bars) as number[])[L];
  const barrier = (kind: string, id: string, dir: number, title: string, detail: Record<string, unknown> = {}) => {
    if (a > 0) note(kind, id, dir, title, last.close + dir * BARRIER_ATR * a, last.close - dir * BARRIER_ATR * a, BARRIER_BARS, detail);
  };

  // ----- structure: a close past the last swing low / high -----
  type Break = { dir: 1 | -1; kind: "bos" | "choch"; i: number; level: number; time: number; rsi: { value: number; strong: boolean } };
  for (const e of (structureRead(bars, { depth: 5 }).events as Break[])) {
    if (e.i !== L) continue;
    const name = e.dir < 0 ? "Gãy đáy" : "Phá đỉnh", turn = e.kind === "choch" ? " (đổi chiều)" : "";
    const rsi = Number.isFinite(e.rsi.value) ? Math.round(e.rsi.value) : null;
    barrier("structure", `${e.dir}|${e.time}`, e.dir, `${name} ${px(e.level)}${turn}`, { level: e.level, choch: e.kind === "choch", rsi, strong: e.rsi.strong });
    // told only where breaks beat a coin on real candles, and with the RSI past 30 / 70 its way
    if (structureReliable(tf) && e.rsi.strong) {
      const m = (SIGNAL_STATS as { strong: { strong: Cell } }).strong.strong;
      ev("structure", e.dir, `structure|${e.dir}|${e.time}`, `${name.toLowerCase()} ${px(e.level)}${turn}, RSI ${rsi} (mạnh)`,
        `Giá đóng cửa ${px(last.close)} ${e.dir < 0 ? "dưới đáy" : "trên đỉnh"} gần nhất (${e.dir < 0 ? "đáy sau thấp hơn đáy trước" : "đỉnh sau cao hơn đỉnh trước"}). `
        + `Đo trên nến thật: gãy/phá kèm RSI mạnh ở khung 30m trở lên đi tiếp ${measured(m)}.`);
    }
  }
  for (const e of (marketPhase(bars).events as { type: string; i: number; time: number; level: number }[])) {
    if (e.i !== L || (e.type !== "breakUp" && e.type !== "breakDown")) continue;
    barrier("phase", `${e.type}|${e.time}`, e.type === "breakUp" ? 1 : -1, `Phá vỡ hộp ${e.type === "breakUp" ? "lên" : "xuống"} ${px(e.level)}`, { level: e.level });
  }

  // ----- chart patterns, small wedges, candlestick patterns -----
  for (const p of chartPatterns(bars, { depth: 5, max: 6 }) as { kind: string; name: string; status: string; bias: number; start: number; end: number; target: number | null }[]) {
    if (!recent(p.end)) continue;
    if (p.status === "forming") ev("formed", p.bias, `${p.kind}|${p.start}|formed`, `${p.name} đã hình thành`, `Giá ${px(last.close)}; chờ giá đóng cửa phá qua đường biên.`);
    else if (STATUS[p.status]) {
      ev("breakout", p.status === "breakoutUp" ? 1 : -1, `${p.kind}|${p.start}|${p.status}`, `${p.name} ${STATUS[p.status]}`, `Giá ${px(last.close)}${p.target != null ? `, mục tiêu ${px(p.target)}` : ""}.`);
      const dir = p.status === "breakoutUp" ? 1 : -1, bar = bars.find((b) => b.time === p.end);
      if (bar) note("pattern", `${p.kind}|${p.start}`, dir, `${p.name} ${STATUS[p.status]}`, p.target, dir > 0 ? bar.low : bar.high, LEVEL_BARS);
    }
  }
  for (const w of microWedges(bars, { max: 3 }) as { kind: string; name: string; stage: string; score: number; bias: number; start: number; end: number; entry: number | null; stop: number | null; tp1: number | null; target: number | null }[]) {
    if (!recent(w.end) || (w.stage !== "ready" && w.stage !== "broken")) continue;
    ev("wedge", w.bias, `${w.kind}|${w.start}|${w.stage}`, w.stage === "ready" ? `${w.name} sẵn sàng phá (${w.score} điểm)` : `${w.name} đã phá`,
      w.entry != null ? `Vào ${px(w.entry)}, SL ${px(w.stop)}, mục tiêu ${px(w.target)}.` : `Giá ${px(last.close)}.`);
    if (w.stage === "broken" && w.entry != null) note("wedge", `${w.kind}|${w.start}`, w.bias, `${w.name} đã phá`, w.tp1, w.stop, LEVEL_BARS, { score: w.score });
  }
  for (const c of candlestickPatterns(bars) as { kind: string; name: string; bias: number; i: number; time: number }[]) {
    if (c.i !== L || c.bias === 0 || c.kind.endsWith("Marubozu")) continue;
    ev("candle", c.bias, `${c.kind}|${c.time}`, `nến ${c.name} (${c.bias > 0 ? "tăng" : "giảm"})`, `Đóng cửa ${px(last.close)}.`);
    barrier("candle", `${c.kind}|${c.time}`, c.bias, `Nến ${c.name}`, { pattern: c.kind });
  }

  // ----- reversal candles at the slow EMA (Nhấn chìm / Sao Hôm – Sao Mai), with the confluence checklist -----
  type Reject = { kind: string; name: string; bias: 1 | -1; time: number; stage: string; score: number; zone: { end: number }; entry: number | null; stop: number; target: number; confluence: number; checks: { id: string; ok: boolean }[] };
  const main = (mainTrend(bars, htf) as { state: (string | null)[] }).state;
  for (const r of maRejections(bars, { period: 200, lookback: 12, max: 6, main }) as Reject[]) {
    if (r.stage !== "confirmed" || r.zone.end !== last.time || r.entry == null) continue;
    const id = r.bias < 0 ? "upthrust" : "spring";
    note(id, `${r.kind}|${r.time}`, r.bias, r.name, r.target, r.stop, LEVEL_BARS,
      { confluence: r.confluence, score: r.score, checks: Object.fromEntries(r.checks.map((c) => [c.id, c.ok])) });
    const m = rejectStat(id, tf, r.confluence) as { cell: Cell; verdict: string; by: string };
    if (m.verdict !== "edge") continue;
    ev("reject", r.bias, `reject|${r.kind}|${r.time}`, `${r.name} (${r.bias < 0 ? "bán" : "mua"}), hợp lưu ${r.confluence}/${r.checks.length}`,
      `Vào ${px(r.entry)}, SL ${px(r.stop)}, mục tiêu 2R ${px(r.target)}. Đo trên nến thật (${m.by === "confluence" ? `phía ${r.bias < 0 ? "bán" : "mua"}, hợp lưu ${r.confluence}/${r.checks.length}` : "khung này"}): chạm 2R trước SL ${measured(m.cell)}.`);
  }

  // ----- log only: RSI divergences when their pivot is known, and what the Elliott count predicts -----
  const rsi = rsiOf(bars.map((b) => b.close), 14);
  for (const d of divergences(bars, rsi, { left: 5, right: 5, hidden: true }) as { kind: string; name: string; i2: number; confirmed: number }[]) {
    if (d.confirmed !== L) continue;
    barrier(d.kind.startsWith("hidden") ? "hiddenDiv" : "div", `${d.kind}|${bars[d.i2].time}`, d.kind === "bull" || d.kind === "hiddenBull" ? 1 : -1, `${d.name} (RSI)`, { divergence: d.kind });
  }
  const count = elliottWaves(bars, { depth: 5 }) as { degree?: string } | null;
  for (const p of elliottPredictions(count) as { kind: string; key: string; dir: number; hit: number; fail: number; label: string }[]) {
    note(p.kind, p.key, p.dir, p.label, p.hit, p.fail, LEVEL_BARS, { degree: count?.degree ?? null });
  }
  return { events, log };
}

/** The events followers are told about (see readSignals). */
export const patternEvents = (symbol: string, tf: string, all: Bar[], now: number, htf?: Bar[]) => readSignals(symbol, tf, all, now, htf).events;

/** The events on the side of the main trend `dir`; with no main trend (0) none. One without a side yet waits for a trend only. */
export const followTrend = (events: PatternEvent[], dir: number) => events.filter((e) => dir !== 0 && (e.dir === 0 || e.dir === dir));

/**
 * Which level each open signal has reached on the closed candles after it was read: the failing level first when one
 * candle touches both, "expired" after its horizon (or when the candles that would tell are no longer loaded).
 */
export function resolveOpen(open: OpenSignal[], all: Bar[], tf: string, now: number): Resolved[] {
  const step = tfSeconds(tf);
  const bars = all.filter((b) => b.time + step <= now);
  const out: Resolved[] = [];
  for (const s of open) {
    const from = bars.findIndex((b) => b.time >= s.emitted_at);
    if (from < 0) continue; // no candle has closed since
    const dh = Math.abs(s.hit - s.price), df = Math.abs(s.price - s.fail);
    let done: Resolved | null = null;
    // candles missing right after the signal (the cron was down for longer than the bars loaded): unknowable
    if (bars[from].time > s.emitted_at && from === 0) done = { id: s.id, outcome: "expired", resolved_at: now, r: null };
    for (let k = from; !done && k < bars.length && k - from < s.horizon; k++) {
      const b = bars[k];
      if (s.dir > 0 ? b.low <= s.fail : b.high >= s.fail) done = { id: s.id, outcome: "miss", resolved_at: b.time + step, r: -1 };
      else if (s.dir > 0 ? b.high >= s.hit : b.low <= s.hit) done = { id: s.id, outcome: "hit", resolved_at: b.time + step, r: df > 0 ? Number((dh / df).toFixed(4)) : 0 };
    }
    if (!done && bars.length - from >= s.horizon) done = { id: s.id, outcome: "expired", resolved_at: bars[from + s.horizon - 1].time + step, r: null };
    if (done) out.push(done);
  }
  return out;
}

export async function patternCron(req: Request, deps: PatternDeps) {
  if (req.method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED");
  const secret = req.headers.get("x-qt-cron") ?? "";
  if (!/^[0-9a-f]{64}$/.test(secret) || !(await rpc(deps.db, "cron_secret_ok", { p_secret: secret }))) {
    throw new HttpError(401, "CRON_SECRET_INVALID");
  }
  const now = Math.floor((deps.now?.() ?? Date.now()) / 1000);
  const followed = ((await rpc(deps.db, "pattern_jobs")) ?? []) as { symbol: string; tf: string }[];
  const wanted = new Map<string, { symbol: string; tf: string }>();
  for (const j of [...followed, ...LOG_SYMBOLS.flatMap((symbol) => TFS.map((tf) => ({ symbol, tf })))]) {
    if (TFS.includes(j.tf) && j.symbol in SYMBOLS && justClosed(j.tf, now)) wanted.set(`${j.symbol}|${j.tf}`, j);
  }
  const jobs = [...wanted.values()];
  // within one run each series, and the futures' spot factor, is fetched once
  const quotes = new Map<string, Promise<Response>>();
  const f: Fetch = (url, init) => {
    if (init || !/premiumIndex|ticker\/price/.test(url)) return deps.fetch(url, init);
    let p = quotes.get(url);
    if (!p) quotes.set(url, (p = deps.fetch(url)));
    return p.then((r) => r.clone());
  };
  const series = new Map<string, Promise<Bar[]>>();
  const barsOf = (symbol: string, tf: string) => {
    const k = `${symbol}|${tf}`;
    let p = series.get(k);
    if (!p) series.set(k, (p = getBars(f, deps.db, symbol, tf, now)));
    return p;
  };
  const events: PatternEvent[] = [];
  const log: LogEntry[] = [];
  const read = new Map<string, Bar[]>();
  const errors: string[] = [];
  // the main trend of each symbol that has something to tell, read once a run
  const trends = new Map<string, Promise<ReturnType<typeof bigTrend>>>();
  const trendOf = (symbol: string) => {
    let p = trends.get(symbol);
    if (!p) {
      trends.set(symbol, (p = Promise.all(BIG_FRAMES.map((b) => getBars(f, deps.db, symbol, b.tf, now, b.bars)))
        .then(([h4, d1, w]) => bigTrend({ h4, d1, w }, now))));
    }
    return p;
  };
  await Promise.all(jobs.map(async (j) => {
    try {
      const bars = await barsOf(j.symbol, j.tf);
      const htf = HTF[j.tf] ? await barsOf(j.symbol, HTF[j.tf]).catch(() => undefined) : undefined;
      const r = readSignals(j.symbol, j.tf, bars, now, htf);
      if (r.events.length) {
        // without the main trend nothing is told now; the next minute's run tries once more
        try { events.push(...followTrend(r.events, (await trendOf(j.symbol)).now(tfSeconds(j.tf)).dir)); }
        catch (e) { errors.push(`${j.symbol} ${j.tf} main trend: ${(e as Error).message}`); }
      }
      log.push(...r.log);
      read.set(`${j.symbol}|${j.tf}`, bars);
    } catch (e) {
      errors.push(`${j.symbol} ${j.tf}: ${(e as Error).message}`);
    }
  }));
  const messages = (events.length ? ((await rpc(deps.db, "pattern_notify", { p_events: events.map(({ dir: _dir, ...e }) => e) })) ?? []) : []) as { chat_id: string; text: string }[];
  const out: Record<string, unknown> = { jobs: jobs.length, events: events.length };

  // the signal log: which of the signals read earlier reached a level on the candles since, then what is new now
  // (in that order: a signal is never judged on the candle it was read on)
  const pairs = jobs.filter((j) => read.has(`${j.symbol}|${j.tf}`));
  if (pairs.length) {
    const open = ((await rpc(deps.db, "signal_log_open", { p_pairs: pairs })) ?? []) as OpenSignal[];
    const done = pairs.flatMap((j) => resolveOpen(open.filter((s) => s.symbol === j.symbol && s.tf === j.tf), read.get(`${j.symbol}|${j.tf}`)!, j.tf, now));
    const resolved = done.length ? Number(await rpc(deps.db, "signal_log_resolve", { p_rows: done })) : 0;
    const logged = log.length ? Number(await rpc(deps.db, "signal_log_add", { p_events: log })) : 0;
    out.log = { read: log.length, new: logged, resolved };
  }

  // long-term trend, once the daily candle has closed
  if (justClosed("1D", now)) {
    const t = await trendRun(deps.db, (s) => getBars(deps.fetch, deps.db, s, "1D", now, TREND_BARS), now);
    messages.push(...t.messages);
    errors.push(...t.errors);
    out.trend = { symbols: t.symbols, events: t.events, telegram: t.messages.length };
  }

  let sent = 0;
  if (deps.telegramToken) {
    for (const m of messages) {
      try {
        const r = await deps.fetch(`https://api.telegram.org/bot${deps.telegramToken}/sendMessage`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: m.chat_id, text: m.text }),
        });
        if (r.ok) sent++;
      } catch { /* the in-app notification is already stored */ }
    }
  }
  return json(200, { ...out, telegram: messages.length, sent, errors });
}
