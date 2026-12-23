import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SYMBOLS, DEFAULT_WATCHLIST, TF_IDS, parseBinance, parseCoinbase, parseYahoo, parseBrokerRows, quoteFromDaily, dedupeBars, quoteFromTicker, tickerStreamUrl, spotUsdFactor, scaleBars, fetchSpotUsdFactor,
  usesFutures, toSpotUsd, fetchFuturesUsd, mt5Correction, joinDaily, isWeekend,
} from "../src/market.js";

test("every symbol has a source and the watchlist only names known symbols", () => {
  for (const [id, s] of Object.entries(SYMBOLS)) assert.ok(s.binance || s.yahoo, id + " needs a data source");
  for (const id of DEFAULT_WATCHLIST) assert.ok(SYMBOLS[id], id);
  assert.ok(TF_IDS.includes("1D") && TF_IDS.includes("4h"));
});

test("Binance klines parse to numbers in seconds", () => {
  const [b] = parseBinance([[1700000000000, "1.5", "2", "1", "1.8", "10.5", 0]]);
  assert.deepEqual(b, { time: 1700000000, open: 1.5, high: 2, low: 1, close: 1.8, volume: 10.5 });
});

test("Coinbase candles are reordered and mapped", () => {
  const bars = parseCoinbase([[120, 1, 4, 2, 3, 9], [60, 1, 2, 1.5, 1.8, 5]]);
  assert.deepEqual(bars.map((b) => b.time), [60, 120]);
  assert.deepEqual(bars[1], { time: 120, open: 2, high: 4, low: 1, close: 3, volume: 9 });
});

test("Yahoo skips empty rows and pins daily bars to the exchange date", () => {
  const j = { chart: { result: [{ meta: { gmtoffset: -14400 }, timestamp: [1700020800, 1700107200, 1700193600],
    indicators: { quote: [{ open: [1, null, 3], high: [2, null, 4], low: [0.5, null, 2], close: [1.5, null, 3.5], volume: [10, null, null] }] } }] } };
  const bars = parseYahoo(j, true);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].time % 86400, 0);
  assert.equal(bars[1].volume, 0);
  assert.throws(() => parseYahoo({ chart: { error: { description: "No data found" } } }, false), /No data found/);
});

test("broker rows, dedupe and daily quote", () => {
  const bars = parseBrokerRows([{ ts: "2026-11-13T10:01:00Z", o: "1", h: "2", l: "0.5", c: "1.5", v: "3" },
    { ts: "2026-11-13T10:00:00Z", o: "1", h: "1", l: "1", c: "1", v: "0" }]);
  assert.equal(bars[0].time, Date.parse("2026-11-13T10:00:00Z") / 1000);
  assert.equal(dedupeBars([{ time: 1, close: 1 }, { time: 1, close: 2 }])[0].close, 2);
  const q = quoteFromDaily([{ time: 0, open: 100, close: 100 }, { time: 86400, open: 100, close: 102 }]);
  assert.equal(q.price, 102);
  assert.equal(Number(q.changePct.toFixed(2)), 2);
  assert.equal(quoteFromDaily([]), null);
});

test("broker symbols map to chart symbols", async () => {
  const { chartSymbol, tfSeconds } = await import("../src/market.js");
  const cases = { XAUUSDm: "XAUUSD", "GOLD.pro": "XAUUSD", "#USOIL": "WTI", "XTIUSD.cash": "WTI", UKOIL: "BRENT", BTCUSDT: "BTCUSD",
    "ETHUSD.r": "ETHUSD", USDX: "DXY", XAGUSD: "XAGUSD", EURUSD: null, XAUUSDJPYXX: null, "": null };
  for (const [broker, id] of Object.entries(cases)) assert.equal(chartSymbol(broker), id, broker);
  assert.equal(tfSeconds("4h"), 14400);
});

test("quoteFromTicker reads both the REST answer and the stream event", () => {
  const rest = quoteFromTicker({ lastPrice: "95000.5", priceChange: "-500", priceChangePercent: "-0.52", closeTime: 1763000000999 });
  const ws = quoteFromTicker({ e: "24hrTicker", c: "95000.5", p: "-500", P: "-0.52", E: 1763000000999 });
  assert.deepEqual(rest, { price: 95000.5, change: -500, changePct: -0.52, time: 1763000000 });
  assert.deepEqual(ws, rest);
  assert.equal(quoteFromTicker({ e: "24hrTicker", c: "0" }), null);
});

test("tickerStreamUrl prefers spot, falls back to the perpetual, none for Yahoo-only symbols", () => {
  assert.match(tickerStreamUrl(SYMBOLS.BTCUSD), /binance\.vision\/ws\/btcusdt@ticker$/);
  assert.match(tickerStreamUrl(SYMBOLS.XAUUSD), /fstream\.binance\.com\/market\/ws\/xauusdt@ticker$/);
  assert.equal(tickerStreamUrl(SYMBOLS.DXY), null);
});

test("spotUsdFactor strips the perpetual premium and the USDT rate", () => {
  // live sample: XAUUSDT mark 3761.74, index 3759.10, USDC/USDT 1.00092 -> about 3755.64 USD
  const f = spotUsdFactor("3761.74003751", "3759.09520309", "1.00092");
  assert.ok(Math.abs(3761.74003751 * f - 3755.64) < 0.01);
  assert.equal(spotUsdFactor(undefined, "1", "1"), null);
  assert.equal(spotUsdFactor("100", "50", "1"), null);
  const [b] = scaleBars([{ time: 1, open: 10, high: 20, low: 5, close: 15, volume: 7 }], 0.5);
  assert.deepEqual(b, { time: 1, open: 5, high: 10, low: 2.5, close: 7.5, volume: 7 });
});

test("fetchSpotUsdFactor reads premiumIndex and USDCUSDT, null when a call fails", async () => {
  const ok = async (url) => ({ ok: true, json: async () => (url.includes("premiumIndex") ? { markPrice: "101", indexPrice: "100" } : { price: "1" }) });
  assert.ok(Math.abs((await fetchSpotUsdFactor(ok, "XAUUSDT")) - 100 / 101) < 1e-12);
  assert.equal(await fetchSpotUsdFactor(async () => ({ ok: false }), "XAUUSDT"), null);
  assert.equal(await fetchSpotUsdFactor(async () => { throw new Error("451"); }, "XAUUSDT"), null);
});

const flat = (time, close) => ({ time, open: close, high: close, low: close, close, volume: 1 });

test("each perpetual candle is converted with the factor of its own time, and later candles never change it", () => {
  // the premium goes from 1% to 0 halfway; USDT is 0.1% under a dollar
  const n = 40, perp = Array.from({ length: n }, (_, i) => flat(i * 60, i < 20 ? 101 : 100));
  const index = perp.map((b) => flat(b.time, 100)), usd = [flat(0, 1.001), flat(1200, 1.001)];
  const { bars, factor } = toSpotUsd(perp, index, usd);
  assert.ok(Math.abs(bars[10].close - 100 / 1.001) < 1e-9 && Math.abs(bars[39].close - 100 / 1.001) < 1e-9);
  assert.ok(Math.abs(factor - 1 / 1.001) < 1e-12);
  for (let k = 1; k <= n; k++) assert.deepEqual(toSpotUsd(perp.slice(0, k), index, usd).bars, bars.slice(0, k));
  // one stray index minute does not make a jump
  const stray = index.map((b, i) => (i === 30 ? flat(b.time, 101) : b));
  assert.ok(Math.abs(toSpotUsd(perp, stray, usd).bars[30].close - 100 / 1.001) < 1e-9);
  // candles before the first known factor take that one; without an index the candles stay as they came
  assert.ok(Math.abs(toSpotUsd(perp, index.slice(3), usd).bars[0].close - 100 / 1.001) < 1e-9);
  assert.deepEqual(toSpotUsd(perp, [], usd), { bars: perp, factor: null });
});

test("fetchFuturesUsd needs the perpetual only, and pages USDC/USDT past 1000", async () => {
  const asked = [];
  const rows = (n, c, end = 90_000_000) => Array.from({ length: n }, (_, i) => [end - (n - 1 - i) * 60000, c, c, c, c, 1]);
  const get = async (url) => {
    asked.push(url);
    const n = Number(/limit=(\d+)/.exec(url)[1]);
    if (url.includes("/fapi/v1/klines")) return rows(n, "101");
    if (url.includes("indexPriceKlines")) return rows(n, "100");
    return rows(n, "1", Number(/endTime=(\d+)/.exec(url)?.[1] ?? 90_000_000));
  };
  const got = await fetchFuturesUsd(get, "XAUUSDT", "1m", 1500);
  assert.equal(got.bars.length, 1500);
  assert.ok(got.bars.every((b) => Math.abs(b.close - 100) < 1e-9));
  assert.deepEqual(asked.filter((u) => u.includes("USDCUSDT")).map((u) => /limit=(\d+)/.exec(u)[1]), ["1000", "500"]);
  const noIndex = await fetchFuturesUsd(async (u) => { if (!u.includes("/fapi/v1/klines")) throw new Error("451"); return get(u); }, "XAUUSDT", "1m", 5);
  assert.deepEqual([noIndex.factor, noIndex.bars[0].close], [null, 101]);
  await assert.rejects(fetchFuturesUsd(async () => { throw new Error("451"); }, "XAUUSDT", "1m", 5), /451/);
});

test("the MT5 correction follows the EA's fresh prices only", () => {
  const spot = Array.from({ length: 30 }, (_, i) => flat(i * 60, 3600)), mt5 = spot.slice(0, 29).map((b) => flat(b.time, 3599.4));
  assert.ok(Math.abs(3600 * mt5Correction(mt5, spot, 1800) - 3599.4) < 1e-9);
  assert.equal(mt5Correction(mt5, spot, 28 * 60 + 301), null, "the EA stopped more than five minutes ago");
  assert.equal(mt5Correction([], spot, 1800), null);
  assert.equal(mt5Correction(mt5.slice(-2), spot, 1800), null, "too few minutes in common");
  assert.equal(mt5Correction(mt5.map((b) => flat(b.time, 3000)), spot, 1800), null, "another market");
});

test("gold's days: the perpetual, and before it the futures at its level; no weekend candles", () => {
  assert.ok(usesFutures(SYMBOLS.XAUUSD, "1D") && usesFutures(SYMBOLS.XAUUSD, "1W") && !usesFutures(SYMBOLS.WTI, "1D") && usesFutures(SYMBOLS.WTI, "4h"));
  const D = 86400, mon = 4 * D; // 1970-01-05
  const older = Array.from({ length: 40 }, (_, i) => flat(mon + i * D, 102)), recent = Array.from({ length: 30 }, (_, i) => flat(mon + (14 + i) * D, 100));
  const out = joinDaily(older, recent);
  assert.ok(out.every((b) => !isWeekend(b.time) && Math.abs(b.close - 100) < 1e-9));
  assert.deepEqual(out.map((b) => b.time), [...new Set(out.map((b) => b.time))].sort((a, b) => a - b));
  assert.equal(out[0].time, mon);
  assert.equal(joinDaily(older, []).length, 30, "without the perpetual, the futures as they are");
});
