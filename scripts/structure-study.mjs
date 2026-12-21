// What is a structure break worth, and does the RSI's structure tell a real break from a false one?
// Walk-forward on real candles (public Binance klines: gold, silver, WTI, Brent perpetuals, BTC, ETH), every break
// seen only with the bars up to its own (packages/core/src/structure.js: breakOutcomes).
//
//   node scripts/structure-study.mjs [cacheDir] [barsPerSeries=40000] [depth=5] [k=1.5]
//
// Downloads once into cacheDir (default: the system temp folder), then prints, per timeframe and per RSI reading:
//   đi tiếp: after the break, price went a further k ATR that way before it came back k ATR (a coin's rate on the
//            same bars is "nền"; "hơn nền" is the edge, shown for the first 60% and last 40% of each history too)
//   kế tiếp: the next break was in the same direction (the structure continued)
// The numbers shown in the app (STRUCTURE_STATS) are this script's output.
import { breakOutcomes } from "../packages/core/src/structure.js";
import { STUDY_SYMBOLS as SYMBOLS, STUDY_TFS as TFS, defaultCache, history as download } from "./study-data.mjs";

const [cacheArg, totalArg, depthArg, kArg] = process.argv.slice(2);
const cache = cacheArg || defaultCache();
const total = Number(totalArg) || 40000, depth = Number(depthArg) || 5, k = Number(kArg) || 1.5;
const history = (sym, tf) => download(cache, sym, tf, total);

const rows = [];
let candles = 0;
for (const sym of SYMBOLS) for (const tf of TFS) {
  const bars = await history(sym, tf);
  if (bars.length < 600) continue;
  candles += bars.length;
  const r = breakOutcomes(bars, { depth, k });
  const split = Math.floor(bars.length * 0.6);
  for (const x of r.rows) rows.push({ ...x, sym, tf, oos: x.i >= split, base: x.dir > 0 ? r.base.up : r.base.down });
}

const pc = (v, w = 5) => (Number.isFinite(v) ? (v * 100).toFixed(1) : "—").padStart(w);
function stat(list) {
  const done = list.filter((r) => r.follow != null), nx = list.filter((r) => r.next != null);
  const rate = done.reduce((a, r) => a + r.follow, 0) / done.length;
  return { n: done.length, rate, edge: rate - done.reduce((a, r) => a + r.base, 0) / done.length, next: nx.reduce((a, r) => a + r.next, 0) / nx.length };
}
function line(label, list) {
  if (!list.length) return;
  const a = stat(list), is = stat(list.filter((r) => !r.oos)), oos = stat(list.filter((r) => r.oos));
  const syms = [...new Set(list.map((r) => r.sym))];
  const pos = syms.filter((s) => stat(list.filter((r) => r.sym === s)).edge > 0).length;
  const ci = 1.96 * Math.sqrt((a.rate * (1 - a.rate)) / Math.max(1, a.n));
  console.log(`${label.padEnd(34)} n=${String(a.n).padStart(6)}  đi tiếp ${pc(a.rate)}% ±${pc(ci, 3)}  hơn nền ${pc(a.edge)} (60% đầu ${pc(is.edge)}, 40% cuối ${pc(oos.edge)}; ${pos}/${syms.length} mã dương)  kế tiếp cùng hướng ${pc(a.next)}%`);
}
const SMALL = new Set(["1m", "5m", "15m"]);
console.log(`${candles.toLocaleString("en-US")} nến, ${rows.length.toLocaleString("en-US")} lần gãy/phá; depth ${depth}, rào ${k} ATR, tối đa 100 nến`);
line("TẤT CẢ", rows);
console.log("\n== theo khung");
for (const tf of TFS) line(tf, rows.filter((r) => r.tf === tf));
for (const [name, f] of [["KHUNG NHỎ (1m–15m)", (r) => SMALL.has(r.tf)], ["KHUNG LỚN (30m–1D)", (r) => !SMALL.has(r.tf)]]) {
  const L = rows.filter(f);
  console.log(`\n== ${name}`);
  line("tất cả", L);
  line("gãy đáy", L.filter((r) => r.dir < 0));
  line("phá đỉnh", L.filter((r) => r.dir > 0));
  line("tiếp diễn (BOS)", L.filter((r) => r.kind === "bos"));
  line("đổi chiều (CHoCH)", L.filter((r) => r.kind === "choch"));
  line("cấu trúc RSI cùng hướng", L.filter((r) => r.rsi.trend === r.dir));
  line("cấu trúc RSI ngược hướng", L.filter((r) => r.rsi.trend === -r.dir));
  line("RSI vượt mức ở đỉnh/đáy cũ", L.filter((r) => !r.rsi.diverge));
  line("RSI không vượt (phân kỳ)", L.filter((r) => r.rsi.diverge));
  line("RSI ≤30 / ≥70 theo hướng phá", L.filter((r) => r.rsi.strong));
  line("RSI chưa tới 30 / 70", L.filter((r) => !r.rsi.strong));
}
