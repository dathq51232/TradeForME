// GENERATED from packages/shared/src/market.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// Market-data contract for the chart (docs/THIET-KE-HE-THONG.md §4.1): which symbols exist, where their
// bars come from, and the pure parsers for each provider. Network calls live in apps/web.

/**
 * Supported chart symbols. Gold, silver and oil run on Binance's TradFi perpetuals (`futures`: realtime, 24/7),
 * converted candle by candle to spot USD (fetchFuturesUsd) and, while the master EA sends its M1 prices, to the MT5
 * broker's own quote (mt5Correction). Daily and weekly charts use the public COMEX/NYMEX futures from Yahoo (about 10
 * minutes late, but years of history); with `futuresDaily` they too run on the perpetual, and Yahoo, brought to its
 * level, only fills the years before it opened (joinDaily).
 */
export const SYMBOLS = {
  XAUUSD: { name: "Vàng / USD", group: "Kim loại", digits: 2, yahoo: "GC=F", proxy: "Vàng tương lai COMEX (GC=F)", futures: "XAUUSDT", futuresDaily: true, broker: true },
  XAGUSD: { name: "Bạc / USD", group: "Kim loại", digits: 3, yahoo: "SI=F", proxy: "Bạc tương lai COMEX (SI=F)", futures: "XAGUSDT", broker: true },
  BTCUSD: { name: "Bitcoin / USD", group: "Crypto", digits: 2, binance: "BTCUSDT", coinbase: "BTC-USD" },
  ETHUSD: { name: "Ethereum / USD", group: "Crypto", digits: 2, binance: "ETHUSDT", coinbase: "ETH-USD" },
  WTI: { name: "Dầu WTI", group: "Năng lượng", digits: 2, yahoo: "CL=F", proxy: "Dầu WTI tương lai NYMEX (CL=F)", futures: "CLUSDT", broker: true },
  BRENT: { name: "Dầu Brent", group: "Năng lượng", digits: 2, yahoo: "BZ=F", proxy: "Dầu Brent tương lai ICE (BZ=F)", futures: "BZUSDT", broker: true },
  DXY: { name: "Chỉ số USD", group: "Vĩ mô", digits: 3, yahoo: "DX-Y.NYB", proxy: "US Dollar Index (DX-Y.NYB)" },
};

export const DEFAULT_WATCHLIST = ["XAUUSD", "BTCUSD", "WTI", "BRENT", "XAGUSD", "ETHUSD", "DXY"];

/** Timeframes offered in the UI, and how many bars each loads by default. */
export const TIMEFRAMES = [
  { tf: "1m", label: "1m", bars: 720 },
  { tf: "5m", label: "5m", bars: 600 },
  { tf: "15m", label: "15m", bars: 600 },
  { tf: "30m", label: "30m", bars: 600 },
  { tf: "1h", label: "1H", bars: 720 },
  { tf: "4h", label: "4H", bars: 500 },
  { tf: "1D", label: "1D", bars: 750 },
  { tf: "1W", label: "1W", bars: 520 },
];
export const TF_IDS = TIMEFRAMES.map((t) => t.tf);

/** Cache lifetime for a bars response, by timeframe (seconds). Short: the last candle is the live price. */
export const cacheSeconds = (tf) => ({ "1m": 5, "5m": 10, "15m": 15, "30m": 15, "1h": 20, "4h": 30 })[tf] ?? 60;

// ---------- Binance ----------
export const BINANCE_NATIVE = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1D", "3D", "1W", "1M"];
export const binanceInterval = (tf) => ({ "1D": "1d", "3D": "3d", "1W": "1w" })[tf] || tf;

/** Binance /api/v3/klines rows -> bars. */
export const parseBinance = (rows) =>
  rows.map((k) => ({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));

// Spot market data mirror (api.binance.com answers 451 from US cloud regions; this host does not).
export const BINANCE_SPOT_HOST = "https://data-api.binance.vision";
export const BINANCE_SPOT_STREAM = "wss://data-stream.binance.vision/ws/";

// ---------- Binance USDⓈ-M futures: TradFi perpetuals for gold, silver, WTI and Brent ----------
// Same kline format as spot. Realtime and open 24/7, but only since late 2025 (XAUUSDT) / 2026 (XAG, CL, BZ), so
// they serve intraday charts; daily and weekly charts keep the years of history from Yahoo.
export const BINANCE_FUTURES_HOST = "https://fapi.binance.com";
// market streams (klines) are served under /market; the bare /ws path accepts the connection but sends nothing
export const BINANCE_FUTURES_STREAM = "wss://fstream.binance.com/market/ws/";
export const FUTURES_MAX_TF_SECONDS = 14400;

// ---------- perpetual in USDT -> spot in USD, the way an MT5 broker quotes XAUUSD ----------
// A perpetual trades a little above or below its spot index (index/mark strips that premium), and in USDT, which
// is not exactly a dollar: USDC/USDT stands in for USD/USDT (USDC is held at one dollar). Gold at 3,760: about
// 2.5 of premium plus 3.5 of USDT. What is left against a broker is its own quote and spread (MT5 charts the bid).
export const USD_PROXY_TICKER = "USDCUSDT";

/** Multiplier from the perpetual's price to spot USD; null when an input is missing or out of range. */
export function spotUsdFactor(mark, index, usdcUsdt) {
  const f = Number(index) / Number(mark) / Number(usdcUsdt);
  return Number.isFinite(f) && f > 0.95 && f < 1.05 ? f : null;
}

/** Bars with open/high/low/close times the factor (volume unchanged). */
export const scaleBars = (bars, f) =>
  !f || f === 1 ? bars : bars.map((b) => ({ ...b, open: b.open * f, high: b.high * f, low: b.low * f, close: b.close * f }));

/** Current factor for a perpetual from Binance's REST API, through the caller's fetch; null when unreachable. */
export async function fetchSpotUsdFactor(fetchFn, ticker) {
  try {
    const [p, u] = await Promise.all([
      fetchFn(`${BINANCE_FUTURES_HOST}/fapi/v1/premiumIndex?symbol=${ticker}`).then((r) => (r.ok ? r.json() : null)),
      fetchFn(`${BINANCE_SPOT_HOST}/api/v3/ticker/price?symbol=${USD_PROXY_TICKER}`).then((r) => (r.ok ? r.json() : null)),
    ]);
    return spotUsdFactor(p?.markPrice, p?.indexPrice, u?.price);
  } catch {
    return null;
  }
}

/** True when the perpetual is the source for this symbol and timeframe (intraday up to 4h; every one with `futuresDaily`). */
export const usesFutures = (info, tf) => Boolean(info?.futures) && (Boolean(info.futuresDaily) || tfSeconds(tf) <= FUTURES_MAX_TF_SECONDS);

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/**
 * Perpetual candles in spot USD, each with the factor of its own time: the premium over the index and the USDT rate
 * drift, and today's factor put candles a few weeks old off by 5 dollars and more on gold. A candle's factor is the
 * median of its own and the ones just before it (one stray minute does not make a jump), so later candles never
 * change it. `index`: index-price candles of the same times; `usd`: USDC/USDT candles (the nearest earlier one is used).
 * @returns {{ bars: Bar[], factor: number | null }} factor: the newest one; null (and the bars as they came) without an index
 */
export function toSpotUsd(bars, index, usd, smooth = 5) {
  const at = new Map(index.map((b) => [b.time, b.close]));
  const raw = [], out = [];
  let u = 0, f = null, seen = false;
  for (const b of bars) {
    while (u + 1 < usd.length && usd[u + 1].time <= b.time) u++;
    const x = spotUsdFactor(b.close, at.get(b.time), usd[u]?.close);
    if (x) { raw.push(x); f = median(raw.slice(-smooth)); if (!seen) { seen = true; for (let i = 0; i < out.length; i++) out[i] = scaleBars([out[i]], f)[0]; } }
    out.push(f ? scaleBars([b], f)[0] : b);
  }
  return { bars: out, factor: f };
}

/**
 * Perpetual candles from Binance in spot USD (toSpotUsd), up to 1500, the newest or those opening before `end` (unix
 * seconds). `getJson(url)` fetches and throws on failure; only the perpetual's own candles are required.
 */
export async function fetchFuturesUsd(getJson, ticker, tf, limit, end) {
  const n = Math.min(Math.max(Math.ceil(limit), 1), 1500), iv = binanceInterval(tf);
  const q = (size, before) => `&interval=${iv}&limit=${size}${before ? `&endTime=${before}` : ""}`;
  const last = end ? end * 1000 - 1 : 0;
  const usdc = `${BINANCE_SPOT_HOST}/api/v3/klines?symbol=${USD_PROXY_TICKER}`;
  const [bars, index, usd] = await Promise.all([
    getJson(`${BINANCE_FUTURES_HOST}/fapi/v1/klines?symbol=${ticker}${q(n, last)}`).then(parseBinance),
    getJson(`${BINANCE_FUTURES_HOST}/fapi/v1/indexPriceKlines?pair=${ticker}${q(n, last)}`).then(parseBinance).catch(() => []),
    // the spot API gives 1000 a call
    getJson(usdc + q(Math.min(n, 1000), last)).then(async (rows) => {
      const more = n > 1000 && rows.length ? await getJson(usdc + q(n - 1000, rows[0][0] - 1)).catch(() => []) : [];
      return parseBinance([...more, ...rows]);
    }).catch(() => []),
  ]);
  return toSpotUsd(bars, index, usd, tfSeconds(tf) < 3600 ? 5 : 3);
}

/** How old the EA's newest M1 candle may be for MT5 to set the price: an older gap was no better than none. */
export const MT5_FRESH_SECONDS = 300;
const MT5_MINUTES = 15;
/**
 * What is left between the converted price and the MT5 broker's quote (MT5 charts the bid, and each broker has its
 * own): a multiplier for converted prices, the median over the last minutes both have. Null when the EA's prices are
 * old, too few, or too far off to be the same market.
 * @param {Bar[]} mt5 closed M1 candles from the EA; `spot`: converted 1m candles
 */
export function mt5Correction(mt5, spot, now) {
  if (!mt5.length || now - mt5[mt5.length - 1].time > MT5_FRESH_SECONDS) return null;
  const at = new Map(spot.map((b) => [b.time, b.close]));
  const r = mt5.filter((b) => b.close > 0 && at.get(b.time) > 0).slice(-MT5_MINUTES).map((b) => b.close / at.get(b.time));
  if (r.length < 3) return null;
  const k = median(r);
  return k > 0.98 && k < 1.02 ? k : null;
}

/** Saturday or Sunday (UTC): the perpetual trades on, an MT5 daily chart has no candle. */
export const isWeekend = (time) => [0, 6].includes(new Date(time * 1000).getUTCDay());
/**
 * Daily candles of a market whose perpetual is young: the perpetual's own (converted), and before its first one the
 * years of `older` (COMEX futures) times the ratio of the two over their first weeks together, so there is no step.
 */
export function joinDaily(older, recent) {
  const a = older.filter((b) => !isWeekend(b.time)), b = recent.filter((x) => !isWeekend(x.time));
  if (!b.length) return a;
  const at = new Map(a.map((x) => [x.time, x.close]));
  const r = b.filter((x) => at.get(x.time) > 0).slice(0, 20).map((x) => x.close / at.get(x.time));
  return [...scaleBars(a.filter((x) => x.time < b[0].time), r.length ? median(r) : 1), ...b];
}

/**
 * Binance 24h ticker (spot or futures) -> watchlist quote. The change is over the last 24 hours.
 * Takes the REST answer (/ticker/24hr) or a `<symbol>@ticker` stream event (c, p, P, E).
 */
export function quoteFromTicker(j) {
  const stream = j?.e === "24hrTicker";
  const price = Number(stream ? j.c : j?.lastPrice);
  if (!(price > 0)) return null;
  return {
    price,
    change: Number(stream ? j.p : j.priceChange) || 0,
    changePct: Number(stream ? j.P : j.priceChangePercent) || 0,
    time: Math.floor(Number(stream ? j.E : j.closeTime) / 1000) || 0,
  };
}

/** Websocket URL of the 24h ticker stream for a Binance-priced symbol (spot first, else the perpetual); null = none. */
export function tickerStreamUrl(info) {
  if (info?.binance) return `${BINANCE_SPOT_STREAM}${info.binance.toLowerCase()}@ticker`;
  if (info?.futures) return `${BINANCE_FUTURES_STREAM}${info.futures.toLowerCase()}@ticker`;
  return null;
}

// ---------- Coinbase (fallback for crypto) ----------
export const COINBASE_NATIVE = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "6h": 21600, "1D": 86400 };

/** Coinbase candles [time, low, high, open, close, volume], newest first -> bars ascending. */
export const parseCoinbase = (rows) =>
  rows.map((r) => ({ time: r[0], open: r[3], high: r[2], low: r[1], close: r[4], volume: r[5] })).sort((a, b) => a.time - b.time);

// ---------- Yahoo (delayed futures for gold, silver, oil, DXY; daily history) ----------
// no weekly: over the whole history Yahoo answers a weekly request with monthly candles, so weeks are built from days
export const YAHOO_NATIVE = { "1m": ["1m", "7d"], "5m": ["5m", "60d"], "15m": ["15m", "60d"], "1h": ["60m", "730d"], "1D": ["1d", "10y"] };

/** Yahoo v8 chart JSON -> bars. Daily bars are pinned to UTC midnight of the exchange date. */
export function parseYahoo(j, daily) {
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error(j?.chart?.error?.description || "Yahoo returned no data");
  const q = r.indicators?.quote?.[0] || {};
  const off = r.meta?.gmtoffset || 0;
  const out = [];
  (r.timestamp || []).forEach((t, i) => {
    if (q.close?.[i] == null || q.open?.[i] == null) return;
    const time = daily ? Math.floor((t + off) / 86400) * 86400 : t;
    out.push({ time, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume?.[i] || 0 });
  });
  return dedupeBars(out);
}

/** Sorted, one bar per time (the later row wins). */
export function dedupeBars(bars) {
  const m = new Map();
  for (const b of bars) m.set(b.time, b);
  return [...m.values()].sort((a, b) => a.time - b.time);
}

/** Rows of table bars_m1 -> bars. */
export const parseBrokerRows = (rows) =>
  rows.map((r) => ({ time: Date.parse(r.ts) / 1000, open: +r.o, high: +r.h, low: +r.l, close: +r.c, volume: +r.v }))
    .sort((a, b) => a.time - b.time);

/** Last price and change vs the previous daily close, for the watchlist. */
export function quoteFromDaily(bars) {
  if (!bars.length) return null;
  const last = bars[bars.length - 1];
  const prev = bars.length > 1 ? bars[bars.length - 2].close : last.open;
  return { price: last.close, change: last.close - prev, changePct: prev ? ((last.close - prev) / prev) * 100 : 0, time: last.time };
}

// ---------- broker symbols -> chart symbols ----------
// Brokers name the same market differently (XAUUSDm, GOLD.pro, #USOIL, XTIUSD.cash). Longest alias first,
// and only a short suffix may follow it, so "BTCUSDT" and "XTIUSD.cash" map but a longer name such as "XAUUSDJPYXX" does not.
const ALIASES = [
  ["XAUUSD", "XAUUSD"], ["GOLD", "XAUUSD"], ["XAGUSD", "XAGUSD"], ["SILVER", "XAGUSD"],
  ["XTIUSD", "WTI"], ["USOIL", "WTI"], ["WTICRUDE", "WTI"], ["CRUDEOIL", "WTI"], ["WTI", "WTI"],
  ["XBRUSD", "BRENT"], ["UKOIL", "BRENT"], ["BRENT", "BRENT"],
  ["BTCUSD", "BTCUSD"], ["XBTUSD", "BTCUSD"], ["ETHUSD", "ETHUSD"],
  ["USDX", "DXY"], ["DXY", "DXY"], ["USDINDEX", "DXY"],
].sort((a, b) => b[0].length - a[0].length);

/** Chart symbol for a broker symbol, or null when it is not one of the charted markets. */
export function chartSymbol(brokerSymbol) {
  const s = String(brokerSymbol ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const [alias, id] of ALIASES) if (s.startsWith(alias) && s.length - alias.length <= 4) return id;
  return null;
}

/** Bar length in seconds for a timeframe id. */
export const tfSeconds = (tf) => ({ "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1D": 86400, "1W": 604800 })[tf] ?? 3600;
