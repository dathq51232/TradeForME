import { test } from "node:test";
import assert from "node:assert/strict";
import { structureBreaks, structureSummary, structureLive, seriesStructure, structureRead, breakOutcomes } from "../src/structure.js";

// a zigzag through the given turning points, `leg` bars per leg, thin wicks
function zigzag(points, leg = 6) {
  const closes = [points[0]];
  for (let k = 1; k < points.length; k++) for (let s = 1; s <= leg; s++) closes.push(points[k - 1] + ((points[k] - points[k - 1]) * s) / leg);
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { time: i * 60, open: o, high: Math.max(o, c) + 0.05, low: Math.min(o, c) - 0.05, close: c, volume: 1 };
  });
}

test("a close under the last swing low breaks the structure down", () => {
  // up: 100 → 110 → 105 → 115 → 108, then down through 108's... the low at 105 is taken out
  const bars = zigzag([100, 110, 105, 115, 108, 112, 101]);
  const r = structureBreaks(bars, { depth: 3 });
  const down = r.events.filter((e) => e.dir === -1);
  assert.equal(down.length, 1);
  assert.ok(Math.abs(down[0].level - 107.95) < 0.2, `level ${down[0].level}`);
  assert.equal(down[0].kind, "choch", "the structure was rising: a change of character");
  assert.ok(bars[down[0].i].close < down[0].level && bars[down[0].i - 1].close >= down[0].level, "on the first close under it");
  assert.equal(r.trend, -1);
  assert.equal(r.low, null, "the broken low is no longer a level");
});

test("breaks with the structure are BOS, up and down mirrored", () => {
  const up = structureBreaks(zigzag([100, 110, 105, 115, 110, 121]), { depth: 3 });
  assert.deepEqual(up.events.map((e) => `${e.dir}${e.kind}`), ["1bos", "1bos"]);
  const down = structureBreaks(zigzag([100, 90, 95, 85, 90, 79]), { depth: 3 });
  assert.deepEqual(down.events.map((e) => `${e.dir}${e.kind}`), ["-1bos", "-1bos"]);
});

test("no look-ahead: earlier bars give the same events", () => {
  const bars = zigzag([100, 110, 105, 115, 108, 112, 101, 104, 96]);
  const full = structureBreaks(bars, { depth: 3 }).events;
  for (const cut of [20, 30, 40, bars.length - 1]) {
    const part = structureBreaks(bars.slice(0, cut), { depth: 3 }).events;
    assert.deepEqual(part, full.filter((e) => e.i < cut), `cut at ${cut}`);
  }
});

test("the summary has the levels and the age of the last break; a newer price breaks it live", () => {
  const bars = zigzag([100, 110, 105, 115, 108, 112, 110]);
  const s = structureSummary(bars, { depth: 3 });
  assert.equal(s.trend, 1);
  assert.ok(s.low && Math.abs(s.low.price - 107.95) < 0.2);
  assert.equal(s.last.dir, 1);
  assert.equal(s.last.ago, bars.length - 1 - s.last.i);
  assert.equal(structureLive(s, 109), null);
  const hit = structureLive(s, 107);
  assert.deepEqual([hit.dir, hit.kind, hit.level], [-1, "choch", s.low.price]);
  assert.equal(structureSummary([]), null);
});

// a seeded random walk with wicks: real-looking bars for the walk-forward checks
function walk(n, seed = 7) {
  let x = seed;
  const rnd = () => ((x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const bars = [];
  let c = 100;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = o + (rnd() - 0.5) * 2;
    bars.push({ time: i * 60, open: o, high: Math.max(o, c) + rnd() * 0.6, low: Math.min(o, c) - rnd() * 0.6, close: c, volume: 1 });
  }
  return bars;
}

test("strictly causal on random bars: no event changes or appears late when more bars come", () => {
  const bars = walk(900);
  const full = structureRead(bars, { depth: 5 }).events;
  assert.ok(full.length > 20, `${full.length} breaks`);
  for (const cut of [300, 555, 801]) {
    const part = structureRead(bars.slice(0, cut), { depth: 5 }).events;
    assert.deepEqual(part, full.filter((e) => e.i < cut), `cut at ${cut}`);
  }
});

test("the RSI has its own structure, read on the bar of each price break", () => {
  const bars = walk(900);
  const r = structureRead(bars, { depth: 5 });
  assert.equal(r.values.length, bars.length);
  assert.ok(r.rsi.events.length > 20, "RSI swings break too");
  for (const e of r.events.slice(5)) {
    assert.ok(e.rsi.value >= 0 && e.rsi.value <= 100);
    assert.equal(e.rsi.trend, r.rsi.trend[e.i]);
    assert.equal(e.rsi.strong, e.dir < 0 ? e.rsi.value <= 30 : e.rsi.value >= 70);
  }
  // an oscillator given three times is its own high, low and close
  const v = [50, 55, 60, 52, 48, 51, 58, 49, 45, 50, 47, 40];
  const s = seriesStructure(v, v, v, 1);
  assert.deepEqual(s.events.map((e) => [e.dir, e.i, e.level]), [[-1, 8, 48], [-1, 11, 45]], "49 holds the low at 48, 45 breaks it; then 40 breaks the low at 45");
  const sum = structureSummary(bars, { depth: 5 });
  assert.equal(sum.rsi.trend, r.rsi.trend[bars.length - 1]);
  assert.equal(sum.rsi.agree, sum.trend && sum.rsi.trend ? sum.trend === sum.rsi.trend : null);
});

test("outcomes: a random walk follows through about as often as a coin, and each row only needs later bars for its result", () => {
  const bars = walk(6000, 11);
  const { rows, base } = breakOutcomes(bars, { depth: 5, k: 1.5, horizon: 100 });
  const done = rows.filter((r) => r.follow != null);
  assert.ok(done.length > 150, `${done.length} breaks`);
  const rate = done.reduce((a, r) => a + r.follow, 0) / done.length;
  assert.ok(Math.abs(rate - 0.5) < 0.09, `follow-through ${rate}`);
  assert.ok(Math.abs(base.up - 0.5) < 0.06 && Math.abs(base.down - 0.5) < 0.06, `base ${base.up} ${base.down}`);
  // the breaks and their RSI readings are the same on a shorter history; only the outcomes still open differ
  const part = breakOutcomes(bars.slice(0, 3000), { depth: 5 }).rows;
  const same = rows.filter((r) => r.i < 3000);
  assert.deepEqual(part.map((r) => [r.i, r.dir, r.kind, r.rsi]), same.map((r) => [r.i, r.dir, r.kind, r.rsi]));
  // a steady fall: every break down follows through
  const fall = Array.from({ length: 700 }, (_, i) => {
    const o = 1000 - i * 0.5 + (i % 12 < 4 ? 2 : 0), c = 1000 - (i + 1) * 0.5 + ((i + 1) % 12 < 4 ? 2 : 0);
    return { time: i * 60, open: o, high: Math.max(o, c) + 0.1, low: Math.min(o, c) - 0.1, close: c, volume: 1 };
  });
  const f = breakOutcomes(fall, { depth: 2, warmup: 50 }).rows.filter((r) => r.follow != null && r.dir < 0);
  assert.ok(f.length > 10 && f.every((r) => r.follow === 1), `${f.length} breaks down in a fall`);
});
