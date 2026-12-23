// "Phá trendline RSI thuận xu hướng": when it signals, how a trade is followed, and that the past never changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RSI_BREAK_RULE, RSI_BREAK_STATS, RSI_BREAK_TFS, rsiBreakSignals } from "../src/rsi-break.js";
import { trendlineBreaks } from "../src/rsi-tools.js";
import { ema, rsiOf } from "../src/indicators.js";

const btc15m = () => JSON.parse(readFileSync(new URL("./fixtures/btcusdt-15m-2026-11-14.json", import.meta.url), "utf8"))
  .map((k) => ({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
/** A seeded random walk, long enough for many signals. */
function walk(n, seed = 7) {
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let p = 1000;
  return Array.from({ length: n }, (_, i) => {
    const open = p, close = p + (rnd() - 0.5) * 10;
    p = close;
    return { time: i * 14400, open, close, high: Math.max(open, close) + rnd() * 3, low: Math.min(open, close) - rnd() * 3, volume: 1 };
  });
}
const bars = walk(3000);

test("every signal is a break of an RSI trendline on the side of the EMA200, with the stop and target of the rule", () => {
  const list = rsiBreakSignals(bars), close = bars.map((b) => b.close), e = ema(close, 200);
  assert.ok(list.length > 20 && list.some((s) => s.dir > 0) && list.some((s) => s.dir < 0), String(list.length));
  const breaks = new Set(trendlineBreaks(rsiOf(close, 14)).filter((l) => l.seen === l.end).map((l) => `${l.seen} ${l.side}`));
  for (const s of list) {
    assert.ok(breaks.has(`${s.i} ${s.dir > 0 ? "res" : "sup"}`));
    assert.ok(s.i >= RSI_BREAK_RULE.warmup && s.touches >= 2);
    assert.ok(s.dir * (s.entry - e[s.i]) > 0, "with the trend");
    assert.ok(s.dir * (s.entry - s.stop) > 0);
    assert.ok(Math.abs((s.target - s.entry) / (s.entry - s.stop) - 2) < 1e-9);
  }
});

test("one trade at a time, each ended by the level reached first", () => {
  const list = rsiBreakSignals(bars);
  for (let k = 1; k < list.length; k++) assert.ok(list[k].i > list[k - 1].end);
  for (const s of list) {
    const hit = (b) => (s.dir > 0 ? [b.low <= s.stop, b.high >= s.target] : [b.high >= s.stop, b.low <= s.target]);
    for (let j = s.i + 1; j < s.end; j++) assert.deepEqual(hit(bars[j]), [false, false], "nothing touched before the end");
    if (s.status === "sl") assert.ok(hit(bars[s.end])[0] && s.r <= -1 + 1e-9);
    if (s.status === "tp") assert.ok(hit(bars[s.end])[1] && !hit(bars[s.end])[0] && s.r === 2);
    if (s.status === "open") assert.equal(s, list[list.length - 1]);
  }
  assert.ok(list.some((s) => s.status === "sl") && list.some((s) => s.status === "tp"));
});

test("later bars never move, add or remove an earlier signal", () => {
  const all = rsiBreakSignals(bars);
  for (let n = 300; n <= bars.length; n += 37) {
    const then = rsiBreakSignals(bars.slice(0, n));
    assert.deepEqual(then.map((s) => [s.i, s.dir, s.entry, s.stop]), all.filter((s) => s.i < n).map((s) => [s.i, s.dir, s.entry, s.stop]), `cut at ${n}`);
  }
});

test("too few bars for the EMA give no signal, and real candles do not break it", () => {
  assert.deepEqual(rsiBreakSignals(bars.slice(0, 250)), []);
  assert.deepEqual(rsiBreakSignals([]), []);
  for (const s of rsiBreakSignals(btc15m())) assert.ok(Number.isFinite(s.r) && s.end >= s.i);
});

test("the figures shown cover every timeframe the signal is shown on, and add up over the markets", () => {
  for (const tf of RSI_BREAK_TFS) {
    const s = RSI_BREAK_STATS.byTf[tf], m = Object.values(s.markets);
    assert.equal(m.reduce((a, x) => a + x.n, 0), s.n);
    assert.ok(Math.abs(m.reduce((a, x) => a + x.n * x.r, 0) / s.n - s.r) < 0.02);
  }
});
