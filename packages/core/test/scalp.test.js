import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hiddenDivScalp, scalpStats } from "../src/scalp.js";

const load = (f) => { const j = JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8")); return Array.isArray(j) ? j : j.bars; };

test("hidden divergence scalp: entry, stop and three targets on the right side, in order", () => {
  const bars = load("btc-1d.json");
  const trades = hiddenDivScalp(bars, { trend: "off" });
  assert.ok(trades.length > 3, `found ${trades.length}`);
  for (const t of trades) {
    assert.ok(t.dir * (t.entry - t.sl) > 0, "stop beyond entry");
    assert.equal(t.tps.length, 3);
    assert.ok(t.dir * (t.tps[0] - t.entry) > 0 && t.dir * (t.tps[1] - t.tps[0]) > 0 && t.dir * (t.tps[2] - t.tps[1]) > 0, "targets in order");
    assert.ok(t.dir > 0 ? t.sl < t.p2 : t.sl > t.p2, "stop past the divergence's extreme");
    assert.ok(t.i >= t.i2, "known only after the divergence ends");
    if (t.status === "sl") assert.ok(Math.abs(t.r + 1) < 1e-9);
    if (t.status === "tp3") assert.ok(t.r > 0);
  }
  // one position at a time: a trade starts after the one before ended
  for (let k = 1; k < trades.length; k++) if (trades[k - 1].exitTime != null) assert.ok(trades[k].time > trades[k - 1].exitTime);
});

test("hidden divergence scalp is causal: cutting the bars does not change earlier signals", () => {
  const bars = load("btc-1d.json");
  const full = hiddenDivScalp(bars, { trend: "off" });
  const t = full[Math.floor(full.length / 2)];
  const cut = hiddenDivScalp(bars.slice(0, t.i + 1), { trend: "off" });
  const same = cut.find((x) => x.time === t.time);
  assert.ok(same, "the signal is there on its own bar");
  assert.equal(same.entry, t.entry);
  assert.equal(same.sl, t.sl);
  assert.deepEqual(same.tps, t.tps);
});

test("scalpStats: wins, losses and R of closed trades; cancelled ones left out", () => {
  const s = scalpStats([{ r: 2, status: "tp3" }, { r: -1, status: "sl" }, { r: 0, status: "cancelled" }, { r: null, status: "open" }]);
  assert.deepEqual([s.n, s.closed, s.wins, s.losses, s.totalR, s.avgR], [4, 2, 1, 1, 1, 0.5]);
});
