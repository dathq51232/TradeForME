import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { marketPhase, phaseSummary, eventText } from "../src/phase.js";
import { compute } from "../src/indicators.js";

const btc = JSON.parse(readFileSync(new URL("./fixtures/btc-1d.json", import.meta.url), "utf8"));
const day = 86400;
// one bar per close, a fixed half-point wick either side
const bars = (closes) => closes.map((c, i) => ({ time: i * day, open: i ? closes[i - 1] : c, high: Math.max(c, i ? closes[i - 1] : c) + 0.5, low: Math.min(c, i ? closes[i - 1] : c) - 0.5, close: c, volume: 1 }));
// a 40-bar range between 99 and 101
const range = Array.from({ length: 40 }, (_, i) => 100 + (i % 2 ? 1 : -1));
const rise = (from, n, step = 1.5) => Array.from({ length: n }, (_, i) => from + (i + 1) * step);
const types = (r) => r.events.map((e) => e.type + (e.reason ? `:${e.reason}` : ""));

test("no phase until the ATR is ready, then a sideways box", () => {
  const r = marketPhase(bars(range.slice(0, 20)));
  assert.ok(Number.isNaN(r.state[12]));
  assert.equal(r.state[13], 0);
  assert.equal(r.state[19], 0);
  assert.deepEqual(r.events, []);
  assert.ok(r.boxHi[19] >= 101 && r.boxLo[19] <= 99);
});

test("a close out of the box is the breakout; the phase then runs with the wave", () => {
  const r = marketPhase(bars([...range, ...rise(101, 15)]));
  assert.equal(r.events[0].type, "breakUp");
  const at = r.events[0].i;
  assert.ok(at >= 40 && at <= 42, `breakout at ${at}`);
  assert.equal(r.state[at], 1);
  assert.equal(r.state.at(-1), 1);
  assert.ok(r.trail.at(-1) > r.trail[at], "the stop ratchets up");
  assert.ok(Number.isNaN(r.boxHi[at]), "no box while trending");
  // the same fall breaks down
  const d = marketPhase(bars([...range, ...rise(99, 15, -1.5)]));
  assert.equal(d.events[0].type, "breakDown");
  assert.equal(d.state.at(-1), -1);
});

test("a sharp drop from the top ends the up wave in a sideways box", () => {
  const up = [...range, ...rise(101, 20)];
  const r = marketPhase(bars([...up, ...rise(up.at(-1), 6, -3)]));
  assert.deepEqual(types(r).slice(0, 1), ["breakUp"]);
  const end = r.events.find((e) => e.type === "endUp");
  assert.ok(end, types(r).join(","));
  assert.ok(["distance", "structure"].includes(end.reason));
  assert.equal(r.state[end.i], 0);
  assert.equal(r.boxHi[end.i], Math.max(...bars(up).map((b) => b.high)), "the new box starts at the top of the wave");
});

test("a wave that stops making highs ends after `stall` bars", () => {
  const up = [...range, ...rise(101, 12)];
  const top = up.at(-1);
  const flat = Array.from({ length: 30 }, (_, i) => top - 1 + (i % 2 ? 0.4 : -0.4));
  const r = marketPhase(bars([...up, ...flat]), { stall: 10 });
  const end = r.events.find((e) => e.type === "endUp");
  assert.equal(end?.reason, "stall");
  assert.equal(end.i - end.wave.to, 10);
});

test("a close straight back into the box is a false breakout and the old box carries on", () => {
  const r = marketPhase(bars([...range, 103, 100, 100.5, 99.5, 100, 100.4]));
  assert.deepEqual(types(r), ["breakUp", "endUp:fakeout"]);
  const end = r.events[1];
  assert.ok(r.boxLo[end.i] <= 99, "the box still reaches back to the range");
});

test("a retest of the broken edge is not a false breakout", () => {
  const r = marketPhase(bars([...range, 103, 104, 101.3, 102.5, 104, 105.5, 107]));
  assert.deepEqual(types(r), ["breakUp"]);
  assert.equal(r.state.at(-1), 1);
});

test("nothing repaints: a shorter history gives the same phases and events", () => {
  const full = marketPhase(btc);
  for (const k of [200, 431, 650, 877, 999]) {
    const part = marketPhase(btc.slice(0, k));
    assert.deepEqual(part.state, full.state.slice(0, k), `state at ${k}`);
    assert.deepEqual(part.trail, full.trail.slice(0, k), `trail at ${k}`);
    assert.deepEqual(part.boxHi, full.boxHi.slice(0, k), `box at ${k}`);
    assert.deepEqual(part.events.map((e) => e.i), full.events.filter((e) => e.i < k).map((e) => e.i), `events at ${k}`);
  }
});

test("real data: phases alternate through sideways, every event names itself", () => {
  const r = marketPhase(btc);
  assert.ok(r.events.length > 10);
  for (let k = 1; k < r.events.length; k++) {
    const a = r.events[k - 1], b = r.events[k];
    // a trend always ends in sideways before the next one starts
    assert.ok(a.type.startsWith("break") ? b.type.startsWith("end") : b.type.startsWith("break"), `${a.type} then ${b.type}`);
    assert.ok(b.i > a.i);
  }
  for (const e of r.events) assert.ok(eventText(e).length > 5);
  const counts = [1, -1, 0].map((s) => r.state.filter((x) => x === s).length);
  assert.ok(counts.every((c) => c > 0), String(counts));
});

test("summary and indicator", () => {
  const s = phaseSummary(btc);
  assert.ok([1, -1, 0].includes(s.state));
  assert.ok(s.bars >= 1 && s.since <= btc.at(-1).time);
  if (s.state === 0) assert.ok(s.boxHi >= s.boxLo && s.stop === null);
  else assert.ok(Number.isFinite(s.stop));
  assert.equal(phaseSummary(btc.slice(0, 5)), null);

  const out = compute("phase", btc);
  assert.equal(out.markers.length, marketPhase(btc).events.length);
  assert.equal(out.background.length, btc.length);
  assert.match(out.status.at(-1).text, /nến$/);
  assert.equal(compute("phase", btc, { shade: "Không" }).background, undefined);
});
