import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALONE_NOTE, SIGNAL_STATS, SIGNAL_IDS, SIGNAL_INFO, STAT_TFS, STRUCTURE_LATE_BARS, MIN_SAMPLE, LAYER_SIGNALS, VERDICT_LABEL,
  conclusion, edgeAlone, layerVerdict, rejectStat, scoreRows, signalStat, signalVerdict, statText, tfSpan, verdictOf,
} from "../src/signal-stats.js";
import { STRUCTURE_STATS, structureReliable } from "../src/structure.js";

test("every measured cell has its figures, and every signal has a label", () => {
  for (const id of SIGNAL_IDS) {
    assert.ok(SIGNAL_INFO[id].label && SIGNAL_INFO[id].goal, id);
    assert.ok(SIGNAL_STATS.cells[id], `no cells for ${id}`);
    for (const [tf, c] of Object.entries(SIGNAL_STATS.cells[id])) {
      assert.ok(STAT_TFS.includes(tf), `${id} ${tf}`);
      assert.ok(c.n > 0 && c.rate >= 0 && c.rate <= 1 && Number.isFinite(c.z) && c.h.length === 2 && c.m.length === 2, `${id} ${tf}`);
      // only the scalp, which is counted in R, has no coin to compare with
      assert.equal(c.coin == null, id === "scalp", `${id} ${tf}`);
    }
  }
  for (const ids of Object.values(LAYER_SIGNALS)) for (const id of ids) assert.ok(SIGNAL_IDS.includes(id), id);
});

test("verdict: an edge needs two standard errors and both halves of the history", () => {
  const c = (o) => ({ n: 1000, rate: 0.55, coin: 0.5, r: 0.1, z: 3, h: [0.04, 0.06], m: [5, 6], ...o });
  assert.equal(verdictOf(c()), "edge");
  assert.equal(verdictOf(c({ z: 1.9 })), "coin");
  assert.equal(verdictOf(c({ h: [0.12, -0.01] })), "coin", "one lucky half is not an edge");
  assert.equal(verdictOf(c({ z: -2.4, h: [-0.02, -0.03] })), "worse");
  assert.equal(verdictOf(c({ z: -2.4, h: [-0.02, 0.01] })), "coin");
  assert.equal(verdictOf(c({ n: MIN_SAMPLE - 1 })), "few");
  assert.equal(verdictOf(null), "few");
  assert.equal(signalVerdict("structure", "1d"), signalVerdict("structure", "1D"), "1d and 1D are the same timeframe");
});

test("the structure cells are the figures the structure board shows", () => {
  for (const tf of STAT_TFS) {
    const c = signalStat("structure", tf), s = STRUCTURE_STATS.byTf[tf];
    assert.equal(c.n, s.n, tf);
    assert.equal(c.rate, s.follow, tf);
    assert.equal(signalVerdict("structure", tf) === "edge", structureReliable(tf), tf);
  }
  assert.equal(SIGNAL_STATS.candles, STRUCTURE_STATS.candles);
  assert.equal(SIGNAL_STATS.strong.strong.rate, STRUCTURE_STATS.strong.follow);
  // entering late: the edge is measured 1, 2 and 3 bars after the break, and stops counting where it is gone
  assert.ok(STRUCTURE_LATE_BARS >= 0 && STRUCTURE_LATE_BARS <= 3);
  for (let d = 1; d <= STRUCTURE_LATE_BARS; d++) assert.equal(verdictOf(SIGNAL_STATS.late[d]), "edge");
  if (STRUCTURE_LATE_BARS < 3) assert.notEqual(verdictOf(SIGNAL_STATS.late[STRUCTURE_LATE_BARS + 1]), "edge");
});

test("text of a cell, for a rate against a coin and for the scalp in R", () => {
  assert.equal(statText({ n: 4945, rate: 0.522, coin: 0.495, r: 0.043, z: 3.7, h: [0.017, 0.04], m: [6, 6] }), "đúng 52,2% · đồng xu 49,5% · 4.945 mẫu");
  assert.equal(statText({ n: 828, rate: 0.448, coin: null, r: 0.111, z: 2.1, h: [0.11, 0.11], m: [4, 6] }), "thắng 44,8% · TB +0,11R mỗi lệnh (chưa tính phí) · 828 lệnh");
  assert.equal(statText(null), "chưa đo");
});

test("conclusion: only live signals with a measured edge on their own timeframe count", () => {
  assert.equal(conclusion([]).state, "none");
  // breaks on 5m scored under a coin: listed, not counted
  const small = conclusion([{ id: "structure", tf: "5m", dir: -1, text: "Gãy đáy 5m" }]);
  assert.equal(small.state, "none");
  assert.equal(small.ignored.length, 1);
  assert.equal(small.ignored[0].verdict, "worse");
  const down = conclusion([{ id: "structure", tf: "1h", dir: -1, text: "Gãy đáy 1H" }, { id: "structure", tf: "5m", dir: 1, text: "Phá đỉnh 5m" }]);
  assert.equal(down.state, "down");
  assert.deepEqual(down.counted.map((r) => r.text), ["Gãy đáy 1H"]);
  assert.match(down.counted[0].stat, /^đúng 52,1% · đồng xu /);
  // a break with the RSI past 30 / 70 its way shows the figure measured for those
  const strong = conclusion([{ id: "structure", tf: "1h", dir: -1, text: "Gãy đáy 1H", strong: true }]);
  assert.equal(strong.counted[0].cell, SIGNAL_STATS.strong.strong);
  const mixed = conclusion([{ id: "structure", tf: "1h", dir: -1, text: "a" }, { id: "structure", tf: "4h", dir: 1, text: "b" }]);
  assert.equal(mixed.state, "mixed");
  // a reading that repaints (the Elliott count) never counts, whatever it scored: tried on a cell that has an edge
  const wave = conclusion([{ id: "structure", tf: "1h", dir: 1, text: "vẽ lại", repaints: true }]);
  assert.equal(wave.state, "none");
  assert.equal(wave.ignored[0].verdict, "edge");
});

test("wave C is measured before it passes A, not after", () => {
  // read off a C already labelled (so already past A) it scored 93-96% against a coin's 87% on every timeframe
  for (const tf of STAT_TFS) {
    const c = signalStat("waveC", tf);
    if (c.n >= MIN_SAMPLE) assert.ok(c.rate < 0.85 && signalVerdict("waveC", tf) !== "edge", `${tf} ${c.rate}`);
  }
});

test("a reversal candle at the EMA: the side and confluence that held up speak first", () => {
  const sell4 = rejectStat("upthrust", "1h", 4);
  assert.equal(sell4.by, "confluence");
  assert.equal(sell4.verdict, "edge");
  assert.equal(sell4.cell, SIGNAL_STATS.confluence.upthrust[4]);
  const buy4 = rejectStat("spring", "1h", 4);
  assert.equal(buy4.by, "tf");
  assert.notEqual(buy4.verdict, "edge");
  const c = conclusion([{ id: "upthrust", tf: "1h", dir: -1, text: "Nhấn chìm giảm", confluence: 4 }, { id: "spring", tf: "1h", dir: 1, text: "Sao Mai", confluence: 4 }]);
  assert.equal(c.state, "down");
  assert.equal(c.ignored.length, 1);
});

test("layers and the table", () => {
  assert.equal(layerVerdict("structure", "1h"), "edge");
  assert.equal(layerVerdict("structure", "5m"), "worse");
  assert.equal(layerVerdict("levels", "1h"), null, "key levels are context, not a signal");
  const rows = scoreRows();
  assert.equal(rows.length, SIGNAL_IDS.length);
  assert.ok(rows.every((r) => r.cells.length === STAT_TFS.length && r.label));
});

test("an edge on one timeframe with none on either neighbour stands alone", () => {
  const own = (id, tf) => verdictOf(signalStat(id, tf));
  let alone = 0;
  for (const id of SIGNAL_IDS) for (const [i, tf] of STAT_TFS.entries()) {
    const near = [STAT_TFS[i - 1], STAT_TFS[i + 1]].filter(Boolean).some((t) => own(id, t) === "edge");
    assert.equal(edgeAlone(id, tf), own(id, tf) === "edge" && !near, `${id} ${tf}`);
    // the verdict everything acts on is the cell's own, except for a lone edge
    assert.equal(signalVerdict(id, tf), edgeAlone(id, tf) ? "alone" : own(id, tf), `${id} ${tf}`);
    if (edgeAlone(id, tf)) alone++;
  }
  assert.ok(alone > 0, "the measured table has lone edges, or this rule tests nothing");
  // structure breaks hold on neighbouring timeframes from 30m up; a cell without an edge is never "alone"
  for (const tf of ["30m", "1h", "4h", "1D"]) assert.equal(signalVerdict("structure", tf), "edge", tf);
  assert.equal(edgeAlone("structure", "5m"), false);
  assert.equal(edgeAlone("structure", "1d"), edgeAlone("structure", "1D"));
  assert.equal(edgeAlone("structure", "2h"), false, "an unknown timeframe has no neighbours and no edge");
  const rows = scoreRows();
  assert.ok(rows.every((r) => r.cells.every((c) => c.verdict === signalVerdict(r.id, c.tf))));
  assert.ok(VERDICT_LABEL.alone && ALONE_NOTE);
});

test("a lone edge counts for nothing: not in the conclusion, not for its layer, not for an alert", () => {
  // the scalp's edge on 15m has no edge on 5m or 30m beside it
  assert.equal(verdictOf(signalStat("scalp", "15m")), "edge");
  assert.equal(signalVerdict("scalp", "15m"), "alone");
  const c = conclusion([{ id: "scalp", tf: "15m", dir: 1, text: "Scalp mua 15m" }, { id: "phase", tf: "4h", dir: -1, text: "Phá vỡ hộp xuống 4H" }]);
  assert.equal(c.state, "none");
  assert.deepEqual(c.ignored.map((r) => r.verdict), ["alone", "alone"]);
  assert.match(c.ignored[0].stat, /R mỗi lệnh/, "the ignored signal still shows what it measured");
  // beside an edge that holds on its neighbours, only that one speaks
  const d = conclusion([{ id: "structure", tf: "1h", dir: -1, text: "Gãy đáy 1H" }, { id: "wedge", tf: "30m", dir: 1, text: "Nêm đã phá 30m" }]);
  assert.equal(d.state, "down");
  assert.deepEqual(d.counted.map((r) => r.text), ["Gãy đáy 1H"]);
  // a layer whose best signal is a lone edge is not an edge layer (so the chart draws it faint)
  assert.equal(layerVerdict("wedges", "1m"), "alone");
  assert.equal(layerVerdict("wedges", "30m"), "alone");
  assert.equal(layerVerdict("wedges", "5m"), "coin");
  // one of a layer's signals with an edge that holds is enough, whatever the others are
  assert.equal(signalVerdict("wave4", "30m"), "alone");
  assert.equal(layerVerdict("elliott", "30m"), "alone", "no Elliott reading has an edge that holds");
  assert.equal(layerVerdict("structure", "30m"), "edge");
  // a reversal candle judged by its timeframe: the sell side's 1m edge stands alone, so it is no ground for an alert
  const sell = rejectStat("upthrust", "1m", 1);
  assert.equal(sell.by, "tf");
  assert.equal(sell.verdict, "alone");
  assert.equal(sell.cell, signalStat("upthrust", "1m"));
  // judged by confluence it is measured across every timeframe: no neighbours to stand alone among
  assert.equal(rejectStat("upthrust", "1m", 4).verdict, "edge");
});

test("every timeframe says how much calendar time its cells stand on", () => {
  for (const tf of STAT_TFS) {
    const x = tfSpan(tf);
    assert.ok(x, `no span for ${tf}`);
    assert.ok(x.markets >= 1 && x.markets <= 6);
    assert.equal(x.symbols.length, x.markets);
    for (const [a, b] of [x.days, x.structure]) assert.ok(a > 0 && a <= b, `${tf} ${a}..${b}`);
    // structure is read on the whole history, the rest on its newest bars: never a shorter stretch
    assert.ok(x.structure[1] >= x.days[1]);
  }
  assert.equal(tfSpan("1d"), tfSpan("1D"));
  assert.equal(tfSpan("2h"), null);
  assert.ok(SIGNAL_STATS.bars > 0);
});
