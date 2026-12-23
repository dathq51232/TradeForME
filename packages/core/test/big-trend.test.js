import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bigTrend } from "../src/big-trend.js";
import { hiddenDivScalp } from "../src/scalp.js";
import { rsiBreakSignals } from "../src/rsi-break.js";
import { compute } from "../src/indicators.js";

const H4 = 14400, D1 = 86400, W = 604800, END = 2000 * W;
/** n candles ending at END, each closing 1 further in `dir`. */
const run = (step, dir, n = 400, end = END) => Array.from({ length: n }, (_, i) => {
  const c = 1000 + dir * i;
  return { time: end - (n - i) * step, open: c, high: c + 0.5, low: c - 0.5, close: c, volume: 1 };
});
const frames = (h4, d1, w) => ({ h4: run(H4, h4), d1: run(D1, d1), w: run(W, w) });
const dirOf = (h4, d1, w, tf = 900) => bigTrend(frames(h4, d1, w), END).now(tf).dir;

test("H4 and D1 must agree and the week must not be against them", () => {
  assert.equal(dirOf(1, 1, 1), 1);
  assert.equal(dirOf(-1, -1, -1), -1);
  assert.equal(dirOf(1, -1, 1), 0, "H4 against D1");
  assert.equal(dirOf(1, 1, -1), 0, "the week against both");
  assert.equal(bigTrend({ ...frames(1, 1, 1), w: run(W, 1, 30) }, END).now(900).dir, 1, "too few weeks: neutral");
  assert.equal(bigTrend({ ...frames(1, 1, 1), d1: run(D1, 1, 100) }, END).now(900).dir, 0, "no D1 trend yet: stand aside");
  assert.equal(bigTrend({ h4: [], d1: [], w: [] }, END).now(900).dir, 0);
});

test("a timeframe smaller than the signal's own is not asked", () => {
  assert.equal(dirOf(-1, 1, 1, H4), 0);
  assert.equal(dirOf(-1, 1, 1, D1), 1);
  assert.equal(dirOf(-1, -1, 1, W), 1);
});

test("only candles closed by the signal's close are read, and none still forming when loaded", () => {
  // H4 falls for 400 candles, then turns up for 400
  const down = run(H4, -1, 400, END - 400 * H4), up = run(H4, 1, 400).map((b) => ({ ...b, open: b.open + 1000, high: b.high + 1000, low: b.low + 1000, close: b.close + 1000 }));
  const all = { h4: [...down, ...up], d1: run(D1, 1), w: run(W, 1) };
  const t = bigTrend(all, END), turn = END - 400 * H4;
  assert.equal(t.at(turn - 900, 900).h4, -1, "the last falling candle has just closed");
  assert.equal(t.at(END - 900, 900).h4, 1);
  for (let k = 0; k < 800; k += 37) {
    // reading with fewer candles loaded never changes an earlier answer
    const time = END - 800 * H4 + 210 * H4 + k * 900 * 8;
    const cut = time + 900;
    const then = bigTrend({ h4: all.h4.filter((b) => b.time < cut), d1: all.d1.filter((b) => b.time < cut), w: all.w.filter((b) => b.time < cut) }, cut);
    assert.deepEqual(then.at(time, 900), t.at(time, 900));
  }
});

const raw = JSON.parse(readFileSync(new URL("./fixtures/btcusdt-15m-2026-11-14.json", import.meta.url), "utf8"));
const bars = raw.map((k) => ({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));

test("the gate keeps scalps, RSI breaks and RSI marks on its side only", () => {
  const all = hiddenDivScalp(bars, { trend: "off" });
  assert.ok(new Set(all.map((t) => t.dir)).size === 2, "the fixture has both sides");
  for (const dir of [1, -1]) {
    const got = hiddenDivScalp(bars, { trend: "off", gate: () => dir });
    assert.ok(got.length && got.every((t) => t.dir === dir));
    assert.ok(rsiBreakSignals(bars, { gate: () => dir }).every((t) => t.dir === dir));
    const { markers, boxes } = compute("rsiTools", bars, { gate: () => dir });
    assert.ok(markers.length && markers.every((m) => m.position === (dir > 0 ? "belowBar" : "aboveBar")));
    assert.ok(boxes.every((b) => b.color === (dir > 0 ? "#22c55e" : "#f43f5e")));
  }
  assert.equal(hiddenDivScalp(bars, { trend: "off", gate: () => 0 }).length, 0);
  assert.equal(compute("rsiTools", bars, { gate: () => 0 }).markers.length, 0);
  const open = compute("rsiTools", bars, {});
  assert.equal(new Set(open.markers.map((m) => m.position)).size, 2, "without a gate nothing is left out");
});
