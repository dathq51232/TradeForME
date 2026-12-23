import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hiddenDivScalp, scalpBook, SCALP_WARMUP, scalpStats } from "../src/scalp.js";
import { divergences } from "../src/rsi-tools.js";
import { compute, rsiOf } from "../src/indicators.js";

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

/** The forming candle at four moments: open, first extreme, second extreme, close. */
const ticks = (b) => {
  const path = b.close >= b.open ? [b.open, b.low, b.high, b.close] : [b.open, b.high, b.low, b.close];
  return path.map((_, k) => { const q = path.slice(0, k + 1); return { ...b, high: Math.max(...q), low: Math.min(...q), close: q[k], volume: (b.volume * (k + 1)) / 4 }; });
};
const fixed = ({ dir, time, time1, divTime, entryType, entry, sl, tps, risk, reasons }) => JSON.stringify({ dir, time, time1, divTime, entryType, entry, sl, tps, risk, reasons });

test("scalp book: a trade never moves, vanishes or turns up late while candles form, the window slides and prices are rescaled", () => {
  const bars = load("btc-1d.json");
  const win = 320, opts = { trend: "off", maxRiskAtr: Infinity };
  assert.ok(bars.length > win + 150, `${bars.length} bars`);
  let book = null, shown = [], born = 0;
  for (let i = win; i < bars.length; i++) {
    // the USD rate the window was loaded with changes from load to load
    const f = 1 + 0.0004 * Math.sin(i);
    const base = bars.slice(i - win, i).map((b) => ({ ...b, open: b.open * f, high: b.high * f, low: b.low * f, close: b.close * f }));
    for (const [k, forming] of ticks(bars[i]).entries()) {
      const r = scalpBook([...base, forming], book, opts);
      if (k > 0) assert.equal(r.book, book, "nothing is recorded while the candle forms");
      book = i % 7 ? r.book : JSON.parse(JSON.stringify(r.book));     // also through a reload of the page
      const now = r.trades.map(fixed);
      assert.deepEqual(now.slice(0, shown.length), shown, "what was shown stays as it was, in its place");
      if (i > win) for (const t of r.trades.slice(shown.length)) { born++; assert.equal(t.time, bars[i - 1].time, "a new trade comes with the candle that just closed"); assert.equal(k, 0); }
      if (i > win) for (const t of r.trades.slice(shown.length)) if (t.entryType === "market") assert.equal(t.entry, base[win - 1].close, "entered at that candle's close");
      shown = now;
    }
  }
  assert.ok(born >= 3, `${born} trades came up on the way`);
});

test("scalp book: a finished trade keeps its result, and the first reading is the plain one on closed candles", () => {
  const bars = load("btc-1d.json");
  const opts = { trend: "off", maxRiskAtr: Infinity };
  const all = scalpBook(bars, null, opts);
  const plain = hiddenDivScalp(bars, { ...opts, warmup: SCALP_WARMUP, forming: true });
  assert.deepEqual(all.trades.map(fixed), plain.map(fixed));
  assert.deepEqual(all.trades.map((t) => [t.status, t.r, t.exitTime]), plain.map((t) => [t.status, t.r, t.exitTime]));
  assert.ok(all.trades.every((t) => bars[t.i].time === t.time && t.i >= SCALP_WARMUP));
  // read in two parts, with the prices of the second one doubled: the results of the first part stand
  const cut = bars.length - 40, one = scalpBook(bars.slice(0, cut), null, opts);
  const two = scalpBook(bars.map((b) => ({ ...b, open: b.open * 2, high: b.high * 2, low: b.low * 2, close: b.close * 2 })), one.book, opts);
  one.book.trades.forEach((t, k) => { if (t.exitTime != null) assert.deepEqual([two.trades[k].status, two.trades[k].r, two.trades[k].exitTime], [t.status, t.r, t.exitTime]); });
});

test("scalp book: a trade left running while the candles in between were never read has no known result", () => {
  const bars = load("btc-1d.json");
  const opts = { trend: "off", maxRiskAtr: Infinity };
  // the first cut that leaves a trade running
  let n = 260, r;
  do r = scalpBook(bars.slice(0, n++), null, opts); while (n < bars.length && !["open", "pending"].includes(r.book.trades.at(-1)?.status));
  const at = r.book.trades.at(-1).walk.at, from = bars.findIndex((b) => b.time > at);
  assert.equal(scalpBook(bars.slice(from), r.book, opts).trades[r.book.trades.length - 1].status === "lost", false, "no candle missing: followed on");
  const later = scalpBook(bars.slice(from + 3), r.book, opts).trades[r.book.trades.length - 1];
  assert.equal(later.status, "lost");
  assert.equal(later.r, null);
  assert.equal(scalpStats([later]).closed, 0);
});

test("the RSI indicator draws a divergence only once the candle that confirms it has closed", () => {
  const bars = load("btc-1d.json");
  const d = divergences(bars, rsiOf(bars.map((b) => b.close), 14), { left: 5, right: 5 }).at(-1);
  const names = (n) => compute("rsiTools", bars.slice(0, n)).priceMarkers.filter((m) => m.time === bars[d.confirmed].time && m.text === d.name).length;
  assert.equal(names(d.confirmed + 1), 0, "its candle is still the last one");
  assert.equal(names(d.confirmed + 2), 1, "the next candle has opened");
});

test("early entry: in at the close of the pivot candle, stop past the first pivot, one target at 3.5R", () => {
  const bars = load("xau-15m.json");
  const all = hiddenDivScalp(bars, { mode: "early", warmup: SCALP_WARMUP });
  // 22/12 15:45 (UTC+7), gold: the high of 12:45 is the first pivot, the target is reached at 20:00
  const at = Date.UTC(2026, 11, 22, 8, 45) / 1000;
  const t = all.find((x) => x.time === at);
  assert.ok(t, "the sell of 22/12 15:45");
  assert.equal(t.dir, -1);
  assert.equal(t.entry, bars[t.i].close);
  assert.equal(t.p1, 3614.39);
  assert.ok(Math.abs(t.sl - (t.p1 + 0.15 * t.atr)) < 1e-9);
  assert.equal(t.status, "tp");
  assert.ok(Math.abs(t.r - 3.5) < 1e-9);
  assert.equal(t.exitTime, Date.UTC(2026, 11, 22, 13, 0) / 1000);
  // waiting for the pivot takes the same divergence three candles later
  assert.ok(hiddenDivScalp(bars, { warmup: SCALP_WARMUP }).some((x) => x.divTime === at && x.time === at + 45 * 60));
  for (const f of ["btc-1d.json", "xau-15m.json"]) {
    const bs = load(f), ts = hiddenDivScalp(bs, { mode: "early", trend: "off", maxRiskAtr: Infinity, warmup: 60 });
    assert.ok(ts.length > 3, `${f}: ${ts.length}`);
    for (const x of ts) {
      assert.equal(x.i, x.i2);
      assert.ok(x.dir * (x.entry - x.sl) > 0 && (x.dir > 0 ? x.sl < x.p1 : x.sl > x.p1));
      assert.ok(x.dir * (bs[x.i].close - bs[x.i].open) < 0, "the candle runs into the pivot");
      assert.equal(x.tps.length, 1);
      if (x.status === "sl") assert.ok(Math.abs(x.r + 1) < 1e-9);
      // known on its own candle: the bars after it change nothing
      const own = hiddenDivScalp(bs.slice(0, x.i + 1), { mode: "early", trend: "off", maxRiskAtr: Infinity, warmup: 60 }).at(-1);
      assert.deepEqual([own.time, own.entry, own.sl, own.tps, own.status], [x.time, x.entry, x.sl, x.tps, "open"]);
    }
  }
});

test("early entry in the scalp book: taken when its candle closes, never while it forms", () => {
  const bars = load("xau-15m.json"), opts = { mode: "early" };
  const at = Date.UTC(2026, 11, 22, 8, 45) / 1000, i = bars.findIndex((b) => b.time === at);
  const before = scalpBook(bars.slice(0, i + 1), null, opts);
  assert.ok(!before.trades.some((t) => t.time === at), "the pivot candle is still forming");
  const after = scalpBook(bars.slice(0, i + 2), before.book, opts);
  assert.equal(after.trades.at(-1).time, at);
  const done = scalpBook(bars, JSON.parse(JSON.stringify(after.book)), opts).trades.find((t) => t.time === at);
  assert.deepEqual([done.entry, done.sl, done.status], [after.trades.at(-1).entry, after.trades.at(-1).sl, "tp"]);
});
