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

test("position size: the stop loses the chosen % of the account, rounded down to the lot step", async () => {
  const { positionSize } = await import("../src/scalp.js");
  // $10,000 at 1% = $100; gold 100 oz a lot, stop 300 away: 100 / (300 × 100) = 0.0033 lot -> below 0.01
  const far = positionSize(300, { balance: 10000, riskPct: 1, contract: 100 });
  assert.equal(far.lots, 0.01);
  assert.equal(far.overRisk, true);
  assert.ok(Math.abs(far.riskCash - 300) < 1e-9);
  // stop 5 away: 100 / 500 = 0.2 lot exactly
  const near = positionSize(5, { balance: 10000, riskPct: 1, contract: 100 });
  assert.equal(near.lots, 0.2);
  assert.equal(near.overRisk, false);
  assert.ok(Math.abs(near.pct - 1) < 1e-9);
  // never more than asked: 0.237 -> 0.23
  assert.equal(positionSize(4.22, { balance: 10000, riskPct: 1, contract: 100 }).lots, 0.23);
  assert.equal(positionSize(5, { balance: 0, riskPct: 1, contract: 100 }), null);
});

test("a stop wider than the cap is skipped, or taken with a note when the cap is lifted", async () => {
  const { hiddenDivScalp, WIDE_ATR } = await import("../src/scalp.js");
  const btc = load("btc-1d.json");
  const capped = hiddenDivScalp(btc, { trend: "off" });
  const open = hiddenDivScalp(btc, { trend: "off", maxRiskAtr: Infinity });
  assert.ok(capped.every((t) => t.risk <= 3 * t.atr + 1e-9));
  const wide = open.filter((t) => t.risk > WIDE_ATR * t.atr);
  assert.ok(open.length >= capped.length);
  for (const t of wide) assert.ok(t.reasons.some((r) => r.startsWith("SL xa")), "a wide stop says so");
});
