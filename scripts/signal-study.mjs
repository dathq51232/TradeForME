// The measured track record of every signal the chart shows, walk-forward on real candles (public Binance futures
// klines: gold, silver, WTI, Brent, BTC, ETH; the cache of structure-study.mjs). Each signal is read only with the
// bars up to its own and then followed forward:
//   structure   a close past the last swing low / high (structure.js)        → 1.5 ATR further before 1.5 ATR back
//   phase       the breakout candle of the market phase's box (phase.js)     → same barrier
//   candle      a candlestick pattern on the candle that closed              → same barrier, in the pattern's direction
//   div         RSI divergence / hidden divergence when its pivot is known   → same barrier
//   scalp       hidden-divergence scalp trades (scalp.js), in R, costs not counted
//   wedge, pattern, upthrust, spring, wave4, top, waveC, resume: signal-test.js (its own hit and fail levels)
// "coin" is what a random entry scores with the same levels on the same bars; "z" how many standard errors the hit
// rate is away from it (for scalp: the t of the mean R); "h" the edge in the first 60% and the last 40% of each history.
//
//   node scripts/signal-study.mjs [cacheDir] [--tfs=1m,5m,...] [--bars=20000] [--report] [--write]
//
// Rows are kept per timeframe in cacheDir/rows, so timeframes can run in separate processes; --report only prints
// from the rows already there; --write also regenerates packages/core/src/signal-stats-data.js (the numbers the
// app shows). A full run takes about a quarter of an hour.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STUDY_SYMBOLS, STUDY_TFS, defaultCache, history } from "./study-data.mjs";
import { atr as atrOf, rsiOf } from "../packages/core/src/indicators.js";
import { breakOutcomes } from "../packages/core/src/structure.js";
import { marketPhase } from "../packages/core/src/phase.js";
import { candlestickPatterns } from "../packages/core/src/patterns.js";
import { divergences } from "../packages/core/src/rsi-tools.js";
import { hiddenDivScalp } from "../packages/core/src/scalp.js";
import { signalTest } from "../packages/core/src/signal-test.js";

const args = process.argv.slice(2);
const flag = (name, def) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def; };
const cache = args.find((a) => !a.startsWith("--")) || defaultCache();
const tfs = flag("tfs", STUDY_TFS.join(",")).split(",");
const BARS = Number(flag("bars", 20000));
const K = 1.5, H = 100, WARM = 250;
/** The main-trend timeframe of each chart timeframe (the next one at least 4× larger, like the app's autoHtf). */
const HTF = { "1m": "5m", "5m": "30m", "15m": "1h", "30m": "4h", "1h": "4h", "4h": "1d" };
const rowsDir = join(cache, "rows");

/** First touch of a symmetric barrier `dist` from the close of bar j: 1 it went on, 0 it came back, null neither. */
function barrier(bars, j, d, dist, horizon = H) {
  const e = bars[j].close, hit = e + d * dist, fail = e - d * dist;
  const end = Math.min(bars.length, j + 1 + horizon);
  for (let i = j + 1; i < end; i++) {
    const b = bars[i];
    if (d > 0 ? b.low <= fail : b.high >= fail) return 0;
    if (d > 0 ? b.high >= hit : b.low <= hit) return 1;
  }
  return null;
}

function study(sym, tf, all, htf) {
  const rows = [];
  const add = (id, oos, o, base, r, x = {}) => rows.push({ id, sym, oos: oos ? 1 : 0, o, base, r, ...x });

  // structure: on the whole history, like structure-study.mjs (STRUCTURE_STATS), plus entries 1–3 bars late
  const atrAll = atrOf(all), sSplit = Math.floor(all.length * 0.6);
  const st = breakOutcomes(all, { depth: 5, k: K, horizon: H });
  for (const x of st.rows) {
    if (x.follow == null) continue;
    const base = x.dir > 0 ? st.base.up : st.base.down;
    add("structure", x.i >= sSplit, x.follow ? 1 : 0, base, x.follow ? 1 : -1, { strong: x.rsi.strong ? 1 : 0 });
    for (const d of [1, 2, 3]) {
      const j = x.i + d;
      const o = j < all.length && atrAll[j] > 0 ? barrier(all, j, x.dir, K * atrAll[j]) : null;
      if (o != null) add(`late${d}`, x.i >= sSplit, o, base, o ? 1 : -1);
    }
  }

  // everything else: the newest BARS bars
  const b = all.slice(-BARS), n = b.length, atr = atrOf(b), split = Math.floor(n * 0.6);
  const coin = { 1: [0, 0], "-1": [0, 0] };
  for (let j = WARM; j < n - 1; j += 5) {
    if (!(atr[j] > 0)) continue;
    for (const d of [1, -1]) { const o = barrier(b, j, d, K * atr[j]); if (o != null) { coin[d][0] += o; coin[d][1]++; } }
  }
  const base = (d) => coin[d][0] / coin[d][1];
  const follow = (id, i, d, x) => {
    if (i < WARM || i >= n || !(atr[i] > 0)) return;
    const o = barrier(b, i, d, K * atr[i]);
    if (o != null) add(id, i >= split, o, base(d), o ? 1 : -1, x);
  };
  for (const e of marketPhase(b).events) if (e.type === "breakUp" || e.type === "breakDown") follow("phase", e.i, e.type === "breakUp" ? 1 : -1);
  for (const c of candlestickPatterns(b)) if (c.bias !== 0 && !c.kind.endsWith("Marubozu")) follow("candle", c.i, c.bias, { kind: c.kind });
  const rsi = rsiOf(b.map((x) => x.close), 14);
  for (const d of divergences(b, rsi, { left: 5, right: 5, hidden: true })) {
    follow(d.kind.startsWith("hidden") ? "hiddenDiv" : "div", d.confirmed, d.kind === "bull" || d.kind === "hiddenBull" ? 1 : -1);
  }
  for (const t of hiddenDivScalp(b, { trend: "ema" })) {
    if (t.r != null && t.status !== "cancelled") add("scalp", t.i >= split, t.r > 0.001 ? 1 : 0, null, t.r);
  }
  const res = signalTest(b, { detectors: ["wedges", "patterns", "upthrust", "elliott"], every: 2, horizon: 200, warmup: 300, upthrust: { period: 200, htfBars: htf } });
  for (const s of res.signals) {
    if (s.outcome !== "hit" && s.outcome !== "miss") continue;
    add(s.kind, s.i >= split, s.outcome === "hit" ? 1 : 0, s.base, s.r, s.confluence != null ? { c: s.confluence } : {});
  }
  return { rows, candles: all.length, repaint: res.repaintPer100, ...daysOf(all) };
}
/** Calendar days covered by the newest BARS bars (every signal but structure) and by the whole history (structure). */
function daysOf(all) {
  const span = (L) => (L.length ? Math.round((L[L.length - 1].time - L[0].time) / 86400) : 0);
  return { days: span(all.slice(-BARS)), daysAll: span(all) };
}

if (!args.includes("--report")) {
  mkdirSync(rowsDir, { recursive: true });
  for (const tf of tfs) {
    const out = { tf, series: [], rows: [] };
    for (const sym of STUDY_SYMBOLS) {
      const all = await history(cache, sym, tf);
      if (all.length < 600) continue;
      const t0 = Date.now();
      const htf = HTF[tf] ? await history(cache, sym, HTF[tf]) : undefined;
      const r = study(sym, tf, all, htf);
      out.series.push({ sym, candles: r.candles, repaint: r.repaint, days: r.days, daysAll: r.daysAll });
      out.rows.push(...r.rows);
      console.error(`${sym} ${tf}: ${r.candles} nến, ${r.rows.length} tín hiệu, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    writeFileSync(join(rowsDir, `${tf}.json`), JSON.stringify(out));
  }
}

// ---------- report ----------
const files = existsSync(rowsDir) ? readdirSync(rowsDir).filter((f) => f.endsWith(".json")) : [];
const data = files.map((f) => JSON.parse(readFileSync(join(rowsDir, f), "utf8")));
const round = (v, d = 3) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));
const mean = (L, f) => L.reduce((a, x) => a + f(x), 0) / L.length;
/** n, hit rate, the coin's rate, mean R, z, the edge in each half of the histories, markets with a positive edge. */
function cell(L) {
  if (!L.length) return null;
  const based = L[0].base != null;
  const edge = (P) => (P.length ? (based ? mean(P, (x) => x.o) - mean(P, (x) => x.base) : mean(P, (x) => x.r)) : null);
  const r = mean(L, (x) => x.r), sd = Math.sqrt(L.reduce((a, x) => a + (x.r - r) ** 2, 0) / Math.max(1, L.length - 1));
  const z = based
    ? (L.reduce((a, x) => a + x.o - x.base, 0)) / Math.sqrt(L.reduce((a, x) => a + x.base * (1 - x.base), 0))
    : r / (sd / Math.sqrt(L.length));
  const syms = [...new Set(L.map((x) => x.sym))];
  return {
    n: L.length, rate: round(mean(L, (x) => x.o)), coin: based ? round(mean(L, (x) => x.base)) : null, r: round(r), z: round(z, 1),
    h: [round(edge(L.filter((x) => !x.oos))), round(edge(L.filter((x) => x.oos)))],
    m: [syms.filter((s) => edge(L.filter((x) => x.sym === s)) > 0).length, syms.length],
  };
}
const ORDER = ["structure", "phase", "upthrust", "spring", "scalp", "div", "hiddenDiv", "candle", "wedge", "pattern", "wave4", "top", "waveC", "resume"];
const TF_KEY = (tf) => (tf === "1d" ? "1D" : tf);
const sortTf = (a, b) => STUDY_TFS.indexOf(a.tf) - STUDY_TFS.indexOf(b.tf);
data.sort(sortTf);
const cells = {}, all = {};
for (const id of ORDER) {
  cells[id] = {};
  for (const d of data) { const c = cell(d.rows.filter((x) => x.id === id)); if (c) cells[id][TF_KEY(d.tf)] = c; }
  all[id] = cell(data.flatMap((d) => d.rows.filter((x) => x.id === id)));
}
const BIG = new Set(["30m", "1h", "4h", "1d"]);
const big = data.filter((d) => BIG.has(d.tf)).flatMap((d) => d.rows);
const every = data.flatMap((d) => d.rows);
const strong = { strong: cell(big.filter((x) => x.id === "structure" && x.strong)), plain: cell(big.filter((x) => x.id === "structure" && !x.strong)) };
const late = { 0: cell(big.filter((x) => x.id === "structure")), 1: cell(big.filter((x) => x.id === "late1")), 2: cell(big.filter((x) => x.id === "late2")), 3: cell(big.filter((x) => x.id === "late3")) };
// reversal candles at the EMA by how many of the four confluence conditions held, each side apart
const confluence = { upthrust: {}, spring: {} };
for (const id of ["upthrust", "spring"]) for (const c of [0, 1, 2, 3, 4]) { const x = cell(every.filter((r) => r.id === id && r.c === c)); if (x) confluence[id][c] = x; }
const series = data.flatMap((d) => d.series);
const rep = series.filter((s) => s.repaint != null);
// how much calendar time each timeframe's cells stand on: [shortest, longest] market, in days. Rows written before
// the days were recorded are completed from the cached candles they were read from (never downloaded here).
const spans = {};
for (const d of data) {
  const per = d.series.map((x) => {
    if (x.days != null) return x;
    const file = join(cache, `${x.sym}_${d.tf}.json`);
    return existsSync(file) ? daysOf(JSON.parse(readFileSync(file, "utf8")).slice(-x.candles)) : null;
  }).filter(Boolean);
  const range = (f) => [Math.min(...per.map(f)), Math.max(...per.map(f))];
  if (per.length) spans[TF_KEY(d.tf)] = { markets: per.length, days: range((x) => x.days), structure: range((x) => x.daysAll), symbols: d.series.map((x) => x.sym.replace(/USDT$/, "")) };
}
const out = {
  measured: new Date().toISOString().slice(0, 10),
  candles: series.reduce((a, s) => a + s.candles, 0), signals: every.filter((x) => !x.id.startsWith("late")).length,
  barrierAtr: K, horizon: H, bars: BARS, spans,
  cells, all, strong, late, confluence,
  elliottRepaintPer100: rep.length ? round(mean(rep, (s) => s.repaint), 1) : null,
};

const pc = (v) => (v == null ? "  —  " : (v * 100).toFixed(1).padStart(5));
const line = (label, c) => c && console.log(`${label.padEnd(22)} n=${String(c.n).padStart(6)}  đúng ${pc(c.rate)}%  đồng xu ${pc(c.coin)}%  TB ${String(c.r).padStart(6)}R  z=${String(c.z).padStart(5)}  hai nửa ${c.h.map((v) => (v == null ? "—" : (v * (c.coin == null ? 1 : 100)).toFixed(c.coin == null ? 2 : 1))).join(" / ")}  ${c.m[0]}/${c.m[1]} mã`);
console.log(`${out.candles.toLocaleString("en-US")} nến, ${out.signals.toLocaleString("en-US")} tín hiệu; rào ${K} ATR, tối đa ${H} nến; khung: ${data.map((d) => d.tf).join(", ")}`);
for (const id of ORDER) {
  console.log(`\n== ${id}`);
  line("tất cả", all[id]);
  for (const [tf, c] of Object.entries(cells[id])) line(tf, c);
}
console.log("\n== gãy cấu trúc 30m–1D: RSI ≤30 / ≥70 theo hướng phá"); line("RSI mạnh", strong.strong); line("RSI thường", strong.plain);
console.log("\n== gãy cấu trúc 30m–1D: vào trễ n nến sau nến gãy"); for (const d of [0, 1, 2, 3]) line(`trễ ${d} nến`, late[d]);
for (const [id, name] of [["upthrust", "bán"], ["spring", "mua"]]) {
  console.log(`\n== nến đảo chiều tại EMA (${name}) theo số điều kiện hợp lưu`);
  for (const [c, x] of Object.entries(confluence[id])) line(`${c}/4`, x);
}
console.log(`\nElliott vẽ lại: ${out.elliottRepaintPer100} lần trên 100 lần đọc`);
console.log("\n== số ngày đo theo khung [mã ngắn nhất, mã dài nhất]: mọi tín hiệu | gãy cấu trúc | số mã");
for (const [tf, x] of Object.entries(spans)) console.log(`${tf.padEnd(4)} ${x.days.join("–").padStart(10)} | ${x.structure.join("–").padStart(10)} | ${x.markets}`);

if (args.includes("--write")) {
  const dest = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "core", "src", "signal-stats-data.js");
  // one measured cell per line
  const fmt = (v, depth = 0) => (v && typeof v === "object" && !Array.isArray(v) && !("n" in v) && !("markets" in v)
    ? `{\n${Object.entries(v).map(([k, x]) => `${"  ".repeat(depth + 1)}${JSON.stringify(k)}: ${fmt(x, depth + 1)}`).join(",\n")}\n${"  ".repeat(depth)}}`
    : JSON.stringify(v));
  writeFileSync(dest, `// GENERATED by scripts/signal-study.mjs --write. Do not edit: run the study again.\n// Measured track record of each signal on real candles; read through signal-stats.js.\n// A cell: n readings, rate that came true, coin = a random entry's rate with the same levels, r = mean result in\n// risk units, z = standard errors away from the coin, h = edge in the first 60% / last 40% of each history,\n// m = [markets with a positive edge, markets].\nexport const SIGNAL_DATA = ${fmt(out)};\n`);
  console.log(`\nđã ghi ${dest}`);
}
