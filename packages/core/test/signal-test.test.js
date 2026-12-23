import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve, elliottPredictions, signalTest, summarize } from "../src/signal-test.js";
import { elliottWaves } from "../src/elliott.js";

/** Bars along straight legs between waypoints, `per` bars a leg, with a small wick on each bar. */
function path(points, per = 10) {
  const bars = [];
  let prev = points[0];
  for (let s = 1; s < points.length; s++) {
    const n = Array.isArray(per) ? per[s - 1] : per;
    for (let k = 1; k <= n; k++) {
      const close = points[s - 1] + ((points[s] - points[s - 1]) * k) / n;
      bars.push({ time: bars.length * 3600, open: prev, high: Math.max(prev, close) + 0.2, low: Math.min(prev, close) - 0.2, close, volume: 1 });
      prev = close;
    }
  }
  return bars;
}

test("resolve: the level reached first decides; a bar touching both is a miss", () => {
  const bars = path([100, 110, 90], 10);
  assert.equal(resolve(bars, 0, { dir: 1, hit: 105, fail: 95 }).outcome, "hit");
  assert.equal(resolve(bars, 0, { dir: -1, hit: 95, fail: 105 }).outcome, "miss");
  const wide = [{ time: 0, open: 100, high: 120, low: 80, close: 100 }];
  assert.equal(resolve(wide, 0, { dir: 1, hit: 110, fail: 90 }).outcome, "miss");
  assert.equal(resolve(bars, 0, { dir: 1, hit: 500, fail: 1 }, 5).outcome, "expired");
  assert.equal(resolve(bars, 0, { dir: 1, hit: 500, fail: 1 }, 500).outcome, "open");
});

test("wave 4 counted: predicts a fifth beyond wave 3, wrong if price enters wave 1", () => {
  const c = elliottWaves(path([100, 120, 108, 150, 138]));
  const [p] = elliottPredictions(c);
  assert.equal(p.kind, "wave4");
  assert.equal(p.dir, 1);
  assert.equal(Math.round(p.hit), 150);
  assert.equal(Math.round(p.fail), 120);
});

test("the top is called only after a close beyond the 2-4 line", () => {
  // a long wave 4, so the 2-4 line rises slowly; the fifth tops at 160 and turns, still above the line
  const legs = [10, 10, 10, 60, 8, 7];
  const early = elliottWaves(path([100, 120, 108, 150, 138, 160, 150], legs));
  assert.equal(early.endConfirmed, false);
  assert.match(early.text, /chưa phá đường 2-4/);
  assert.deepEqual(elliottPredictions(early).filter((p) => p.kind === "top"), []);
  assert.equal(elliottPredictions(early, { topAfter24: false }).filter((p) => p.kind === "top").length, 1);
  // further down it closes below the line, short of the 38.2% it predicts: confirmed
  const late = elliottWaves(path([100, 120, 108, 150, 138, 160, 140], [10, 10, 10, 60, 8, 14]));
  assert.equal(late.endConfirmed, true);
  const top = elliottPredictions(late).find((p) => p.kind === "top");
  assert.ok(top);
  assert.equal(top.dir, -1);
  assert.equal(Math.round(top.fail), 160);
  const span = top.fail - late.points[0].price;
  assert.ok(Math.abs(top.hit - (top.fail - 0.382 * span)) < 1e-9);
});

/** A bare count as elliottWaves returns it: prices from the start of wave 1 on, the last point provisional or not. */
function count(stage, prices, { live = false, ...x } = {}) {
  const L = ["", "(1)", "(2)", "(3)", "(4)", "(5)", "A", "B", "C"];
  return { dir: 1, stage, endConfirmed: true, points: prices.map((price, k) => ({ i: k * 10, time: k * 36000, price, label: L[k], provisional: live && k === prices.length - 1 })), ...x };
}

test("wave C is predicted at the end of B, never once C has gone past A", () => {
  const five = [100, 120, 108, 150, 138, 160];
  const kinds = (c, o) => elliottPredictions(c, o).map((p) => p.kind);
  const [c] = elliottPredictions(count("B", [...five, 140, 152]));
  assert.equal(c.kind, "waveC");
  assert.equal(c.dir, -1);
  assert.equal(c.hit, 140);
  assert.ok(c.fail > 152);
  assert.deepEqual(kinds(count("B", [...five, 140, 152], { live: true })), [], "B still running");
  assert.deepEqual(kinds(count("B", [...five, 140, 152], { live: true }), { cAfterB: false }), ["waveC"]);
  assert.deepEqual(kinds(count("C", [...five, 140, 152, 137], { live: true })), [], "C already beyond A");
});

test("the correction after wave 5 is not predicted once wave A has made it", () => {
  const five = [100, 120, 108, 150, 138, 160];   // 38.2% of 100-160 is 137.08
  assert.deepEqual(elliottPredictions(count("A", [...five, 142], { live: true })).map((p) => p.kind), ["top"]);
  assert.deepEqual(elliottPredictions(count("A", [...five, 136], { live: true })), []);
});

test("signalTest scores no reading whose level is already behind the price", () => {
  const bars = path([100, 120, 108, 150, 138, 165, 140, 155, 128, 150, 140, 175, 160, 190, 150, 172, 120, 150, 110], 12);
  const r = signalTest(bars, { detectors: ["elliott"], warmup: 40, horizon: 50 });
  assert.ok(r.signals.length > 0);
  for (const s of r.signals) {
    assert.ok((s.hit - s.close) * s.dir > 0, `${s.kind} at ${s.i}: already past its hit level`);
    assert.ok((s.close - s.fail) * s.dir > 0, `${s.kind} at ${s.i}: already past its fail level`);
  }
  assert.equal(typeof r.settled, "object");
});

test("no look-ahead: a prediction made at bar t is the same whatever comes after t", () => {
  const bars = path([100, 120, 108, 150, 138, 165, 140, 155, 128, 150, 140, 175, 160, 190], 12);
  const full = signalTest(bars, { detectors: ["elliott"], warmup: 40, horizon: 50 });
  const cut = 120;
  // same history, a different future
  const other = [...bars.slice(0, cut + 1), ...path([bars[cut].close, bars[cut].close * 0.5], 60).map((b, k) => ({ ...b, time: bars[cut].time + (k + 1) * 3600 }))];
  const alt = signalTest(other, { detectors: ["elliott"], warmup: 40, horizon: 50 });
  const before = (r) => r.signals.filter((s) => s.i <= cut).map((s) => [s.key, s.i, s.hit, s.fail]);
  assert.ok(before(full).length > 0);
  assert.deepEqual(before(alt), before(full));
});

test("summary: rate leaves open ones out; edge is rate minus the coin's rate", () => {
  const s = summarize([
    { kind: "x", outcome: "hit", i: 0, at: 4, base: 0.5 },
    { kind: "x", outcome: "miss", i: 0, at: 2, base: 0.5 },
    { kind: "x", outcome: "hit", i: 0, at: 6, base: 0.8 },
    { kind: "x", outcome: "open", i: 0, at: null, base: 0.9 },
  ]);
  assert.equal(s.x.n, 4);
  assert.equal(s.x.open, 1);
  assert.equal(s.x.rate, 2 / 3);
  assert.ok(Math.abs(s.x.base - 0.6) < 1e-9);
  assert.ok(Math.abs(s.x.edge - (2 / 3 - 0.6)) < 1e-9);
  assert.equal(s.x.bars, 5);
});

/** 60 bars falling 0.5 a bar under the EMA20, a rally into it, a wick through it, then a long drop. */
function upthrustBars() {
  const bars = [];
  const bar = (o, h, l, c) => bars.push({ time: bars.length * 3600, open: o, high: h, low: l, close: c, volume: 1 });
  let c = 130;
  for (let i = 0; i < 60; i++) { const o = c; c -= 0.5; bar(o, o + 0.2, c - 0.2, c); }
  for (const d of [1.5, 1.5, 1.5]) { const o = c; c += d; bar(o, c + 0.2, o - 0.2, c); }
  { const o = c; bars.push({ time: bars.length * 3600, open: o, high: o + 4, low: o - 0.2, close: o - 0.3, volume: 3 }); c = o - 0.3; }
  for (let k = 0; k < 30; k++) { const o = c; c -= 1.2; bar(o, o + 0.2, c - 0.2, c); }
  return bars;
}

test("upthrust: taken walk-forward on its confirming bar, with its checklist and R", () => {
  const bars = upthrustBars();
  const r = signalTest(bars, { detectors: ["upthrust"], warmup: 40, upthrust: { period: 20 } });
  const s = r.signals.filter((x) => x.kind === "upthrust");
  assert.equal(s.length, 1);
  const [u] = s;
  assert.equal(u.dir, -1);
  assert.equal(u.outcome, "hit");
  assert.ok(Math.abs(u.r - 2) < 1e-9, String(u.r));        // the target is 2R
  assert.deepEqual(Object.keys(u.checks), ["trend", "hiddenDiv", "ema200", "volume"]);
  assert.equal(u.checks.volume, true);
  assert.ok(u.i > 63, "seen only once confirmed, after the peak");
  assert.equal(r.summary.upthrust.avgR, 2);
  // the same reading whatever comes after it: the bars after the confirmation do not change it
  const cut = signalTest(bars.slice(0, u.i + 1), { detectors: ["upthrust"], warmup: 40, upthrust: { period: 20 } }).signals[0];
  assert.equal(cut.key, u.key);
  assert.equal(cut.hit, u.hit);
});

test("summarize: average and total R, open ones left out", () => {
  const s = summarize([
    { kind: "wedge", outcome: "hit", r: 2, i: 0, at: 5, base: 0.3 },
    { kind: "wedge", outcome: "miss", r: -1, i: 0, at: 3, base: 0.3 },
    { kind: "wedge", outcome: "open", r: null, i: 0, at: null, base: 0.3 },
  ]);
  assert.equal(s.wedge.totalR, 1);
  assert.equal(s.wedge.avgR, 0.5);
});
