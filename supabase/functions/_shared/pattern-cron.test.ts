// pattern-cron on real BTCUSDT 15m bars (packages/core/test/fixtures), against the real migrations (PGlite),
// with fake Binance and Telegram endpoints.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb, rpcAdapter } from "../../tests/pglite.mjs";
import { route, type Db } from "./ea.ts";
import { patternCron, patternEvents, readSignals, resolveOpen, justClosed, followTrend, LOG_SYMBOLS, TFS, type Bar, type OpenSignal } from "./pattern-cron.ts";
import { candlestickPatterns } from "./vendor/patterns.js";
import { structureRead } from "./vendor/structure.js";

const raw = JSON.parse(readFileSync(new URL("../../../packages/core/test/fixtures/btcusdt-15m-2026-11-14.json", import.meta.url), "utf8")) as unknown[][];
const bars: Bar[] = raw.map((k) => ({ time: Number(k[0]) / 1000, open: +String(k[1]), high: +String(k[2]), low: +String(k[3]), close: +String(k[4]), volume: +String(k[5]) }));
const STEP = 900;

// the newest bar that closes with a candlestick pattern the alerts report
const K = (() => {
  for (let k = bars.length - 2; k > 200; k--) {
    const c = (candlestickPatterns(bars.slice(0, k + 1)) as { i: number; bias: number; kind: string }[]).find((x) => x.i === k);
    if (c && c.bias !== 0 && !c.kind.endsWith("Marubozu")) return k;
  }
  throw new Error("no candlestick pattern in the fixture");
})();
const closeOfK = bars[K].time + STEP; // the moment bar K closes (and K+1 starts forming)

test("only closed candles count, and a timeframe is checked right after its candle closes", () => {
  assert.equal(justClosed("15m", closeOfK + 30), true);
  assert.equal(justClosed("15m", closeOfK + 300), false);
  assert.equal(justClosed("1h", 7200 + 60), true);
  // K+1 is still forming at closeOfK + 30: it must not be read
  const ev = patternEvents("BTCUSD", "15m", bars.slice(0, K + 2), closeOfK + 30);
  const candle = ev.find((e) => e.type === "candle");
  assert.ok(candle, JSON.stringify(ev.map((e) => e.title)));
  assert.ok(candle.key.endsWith(`|${bars[K].time}`), "the candle that just closed, not the one forming");
  assert.match(candle.title, /^BTCUSD M15: nến /);
  assert.match(candle.body, /không phải khuyến nghị/);
});

test("a small wedge breaking out is reported on the candle that broke it", () => {
  // patterns.test.js: the fixture's wedge is broken at 01:45 UTC on 14/11/2026
  const t = Date.parse("2026-11-14T01:45:00Z") / 1000;
  const upTo = bars.filter((b) => b.time <= t);
  const ev = patternEvents("BTCUSD", "15m", upTo, t + STEP + 10);
  const w = ev.find((e) => e.type === "wedge");
  assert.ok(w, JSON.stringify(ev.map((e) => e.title)));
  assert.match(w.title, /Nêm nhỏ giảm \(tiếp diễn\) (đã phá|sẵn sàng)/);
});

// ---------- the whole run ----------
let pg: Awaited<ReturnType<typeof openDb>>;
let db: Db;
let secret: string;
const ALICE = "00000000-0000-0000-0000-00000000000a";
const BOB = "00000000-0000-0000-0000-00000000000b";
const telegram: { chat_id: string; text: string }[] = [];
let klineCalls = 0;
// the main trend the run reads on 4h, 1d and 1w: steady candles one way, ended before bar K closes
const candleDir = (candlestickPatterns(bars.slice(0, K + 1)) as { i: number; bias: number; kind: string }[]).find((x) => x.i === K && x.bias !== 0 && !x.kind.endsWith("Marubozu"))!.bias;
let trendDir: number | null = candleDir;
const trending = (tf: string, dir: number) => {
  const step = { "4h": 14400, "1d": 86400, "1w": 604800 }[tf]!, end = Math.floor(closeOfK / step) * step;
  return Array.from({ length: 400 }, (_, i) => { const c = String(1000 + dir * i); return [(end - (400 - i) * step) * 1000, c, c, c, c, "1"]; });
};
let extra: unknown[][] = []; // candles added after the fixture's, for the runs that come later
const fakeFetch = async (url: string, init?: RequestInit) => {
  if (url.includes("telegram")) { telegram.push(JSON.parse(String(init?.body))); return Response.json({ ok: true }); }
  const big = /interval=(4h|1d|1w)&/.exec(url)?.[1];
  if (big && trendDir != null) return Response.json(trending(big, trendDir));
  if (url.includes("/api/v3/klines")) { klineCalls++; return Response.json([...raw.slice(0, K + 2), ...extra]); }
  return new Response("not found", { status: 404 });
};
// gold, silver and oil have no fake source here: their errors are reported and the other jobs still run
const NO_SOURCE = /^(XAUUSD|XAGUSD|WTI|BRENT) /;
const run = async (nowSec: number) => {
  const res = await route((r) => patternCron(r, { db, fetch: fakeFetch, telegramToken: "t", now: () => nowSec * 1000 }))(
    new Request("http://edge/pattern-cron", { method: "POST", headers: { "x-qt-cron": secret }, body: "{}" }));
  return { status: res.status, body: await res.json() };
};
const notes = async (user: string) => (await pg.query("select title from public.notifications where user_id = $1 and link like '/charts%'", [user])).rows as { title: string }[];

before(async () => {
  pg = await openDb();
  db = rpcAdapter(pg);
  await pg.exec(`insert into auth.users (id, email) values ('${ALICE}', 'a@x.test'), ('${BOB}', 'b@x.test');
    update public.profiles set telegram_chat_id = '42' where id = '${ALICE}';
    insert into public.pattern_alert_settings (user_id, enabled, symbols, timeframes, candles) values
      ('${ALICE}', true, '{BTCUSD}', '{15m}', true),
      ('${BOB}', true, '{XAUUSD}', '{15m}', true);`);
  secret = ((await pg.query("select secret from private.cron_secret")).rows[0] as { secret: string }).secret;
});

test("refuses calls without the cron secret", async () => {
  const res = await route((r) => patternCron(r, { db, fetch: fakeFetch }))(
    new Request("http://edge/pattern-cron", { method: "POST", headers: { "x-qt-cron": "0".repeat(64) }, body: "{}" }));
  assert.equal(res.status, 401);
});

test("between candle closes nothing is fetched", async () => {
  const r = await run(closeOfK + 200); // no timeframe closes here (5m closed 200 s ago)
  assert.equal(r.status, 200);
  assert.equal(r.body.jobs, 0);
  assert.equal(klineCalls, 0);
});

test("right after a close: followers of that symbol and timeframe get the in-app note and Telegram, once", async () => {
  const r = await run(closeOfK + 30);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.events >= 1);
  assert.deepEqual(r.body.errors.filter((e: string) => !NO_SOURCE.test(e)), []);
  assert.ok(r.body.errors.some((e: string) => e.startsWith("XAUUSD 15m")), "Bob's XAUUSD is tried and reported");
  const a = await notes(ALICE);
  assert.ok(a.some((n) => /^BTCUSD M15: nến /.test(n.title)), JSON.stringify(a));
  assert.equal((await notes(BOB)).length, 0, "Bob follows XAUUSD only");
  assert.ok(telegram.length >= 1 && telegram.every((m) => m.chat_id === "42" && m.text.startsWith("📐 BTCUSD M15")));
  const before = a.length, sent = telegram.length;
  await run(closeOfK + 90); // the next minute, same closed candle
  assert.equal((await notes(ALICE)).length, before, "each event goes to a user once");
  assert.equal(telegram.length, sent);
});

test("signals against the main trend, or without one, are not told; the log still takes them", async () => {
  const count = async () => (await notes(ALICE)).length;
  const logged = async () => Number(((await pg.query("select count(*) as n from public.signal_log")).rows[0] as { n: string }).n);
  await pg.exec("delete from private.pattern_sent;");
  const before = await count();
  assert.ok(await logged() > 0);
  trendDir = -candleDir;
  const against = await run(closeOfK + 30);
  const told = (await notes(ALICE)).slice(before);
  assert.equal(told.some((n) => /: nến /.test(n.title)), false, JSON.stringify(told));
  assert.ok(against.body.log.read > 0);
  trendDir = candleDir;
  // the rule itself: a side must match, no side yet needs only a trend, and no trend tells nothing
  const e = (dir: 1 | -1 | 0) => ({ type: "candle" as const, symbol: "BTCUSD", tf: "15m", key: `${dir}`, title: "", body: "", dir });
  assert.deepEqual(followTrend([e(1), e(-1), e(0)], 1).map((x) => x.dir), [1, 0]);
  assert.deepEqual(followTrend([e(1), e(-1), e(0)], 0), []);
});

test("a kind of event the user switched off is not sent", async () => {
  await pg.exec(`update public.pattern_alert_settings set formed = false, breakout = false, wedges = false, candles = false where user_id = '${ALICE}';
    delete from private.pattern_sent;`);
  const before = (await notes(ALICE)).length;
  await run(closeOfK + 30);
  assert.equal((await notes(ALICE)).length, before);
});

// ---------- alerts with a measured edge ----------
// the newest closed candle of the fixture that breaks the structure with the RSI past 30 / 70 its way
const B = (() => {
  const ev = (structureRead(bars, { depth: 5 }).events as { i: number; dir: number; level: number; rsi: { strong: boolean } }[]).filter((e) => e.rsi.strong && e.i > 250);
  if (!ev.length) throw new Error("no strong structure break in the fixture");
  return ev[ev.length - 1];
})();

test("a structure break with a strong RSI is told on timeframes where breaks beat a coin, and logged on all", () => {
  const upTo = bars.slice(0, B.i + 2); // B.i closed, the next one forming
  // read as 1h candles (same bars, a timeframe where breaks have a measured edge)
  const h1 = readSignals("BTCUSD", "1h", upTo, bars[B.i].time + 3600 + 10);
  const told = h1.events.find((e) => e.type === "structure");
  assert.ok(told, JSON.stringify(h1.events.map((e) => e.title)));
  assert.match(told.title, B.dir < 0 ? /^BTCUSD H1: gãy đáy .*RSI \d+ \(mạnh\)$/ : /^BTCUSD H1: phá đỉnh .*RSI \d+ \(mạnh\)$/);
  assert.match(told.body, /Đo trên nến thật: gãy\/phá kèm RSI mạnh ở khung 30m trở lên đi tiếp 53,3% trên 2\.791 lần \(vào ngẫu nhiên: 49,7%\)/);
  // 15m breaks scored under a coin: nobody is told, the log still takes it
  const m15 = readSignals("BTCUSD", "15m", upTo, bars[B.i].time + STEP + 10);
  assert.equal(m15.events.some((e) => e.type === "structure"), false);
  const logged = m15.log.find((x) => x.kind === "structure");
  assert.ok(logged, JSON.stringify(m15.log.map((x) => x.kind)));
  assert.equal(logged.dir, B.dir);
  assert.equal(logged.emitted_at, bars[B.i].time + STEP);
  assert.equal(logged.price, bars[B.i].close);
  assert.equal(logged.base, 0.5, "1.5 ATR either way");
  assert.equal((logged.detail as { strong: boolean }).strong, true);
});

test("a reversal candle at the EMA is told on the side and confluence that beat a coin", () => {
  // gold 1h (Binance XAUUSDT): a bearish engulfing at EMA200 closed at 14:00 UTC on 11/12/2026 with 4 of 4 conditions
  const gold = (JSON.parse(readFileSync(new URL("../../../packages/core/test/fixtures/xauusdt-1h-2026-12-11.json", import.meta.url), "utf8")) as number[][])
    .map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));
  const last = gold[gold.length - 2];
  assert.equal(last.time, Date.parse("2026-12-11T14:00:00Z") / 1000);
  const r = readSignals("XAUUSD", "1h", gold, last.time + 3600 + 10);
  const logged = r.log.find((x) => x.kind === "upthrust");
  assert.ok(logged, JSON.stringify(r.log.map((x) => x.kind)));
  assert.equal(logged.dir, -1);
  assert.ok(logged.hit < logged.price && logged.price < logged.fail);
  assert.ok(Math.abs(logged.base - 1 / 3) < 0.02, "target 2R against a stop 1R away");
  assert.equal((logged.detail as { confluence: number }).confluence, 4);
  const told = r.events.find((e) => e.type === "reject");
  assert.ok(told, JSON.stringify(r.events.map((e) => e.title)));
  assert.equal(told.title, "XAUUSD H1: Nhấn chìm giảm tại EMA (bán), hợp lưu 4/4");
  assert.match(told.body, /Đo trên nến thật \(phía bán, hợp lưu 4\/4\): chạm 2R trước SL 45,7% trên 278 lần \(vào ngẫu nhiên: 33,4%\)/);
  // one candle earlier there is no such pattern: nothing is told
  assert.equal(readSignals("XAUUSD", "1h", gold.slice(0, -1), last.time + 10).events.some((e) => e.type === "reject"), false);
});

test("every logged signal has its two levels on the right sides of the close it was read on", () => {
  let n = 0;
  const kinds = new Set<string>();
  for (let k = 260; k < bars.length - 1; k++) {
    const r = readSignals("BTCUSD", "15m", bars.slice(0, k + 2), bars[k].time + STEP + 10);
    assert.equal(new Set(r.log.map((x) => x.key)).size, r.log.length, "keys are unique");
    for (const x of r.log) {
      n++; kinds.add(x.kind);
      assert.equal(x.price, bars[k].close);
      assert.ok(x.dir * (x.hit - x.price) > 0 && x.dir * (x.price - x.fail) > 0, `${x.key}: ${x.fail} / ${x.price} / ${x.hit}`);
      assert.ok(x.base > 0 && x.base < 1 && x.horizon > 0, x.key);
    }
  }
  assert.ok(n > 20, `only ${n} signals`);
  for (const k of ["structure", "candle"]) assert.ok(kinds.has(k), `${k} never logged: ${[...kinds]}`);
});

test("an open signal is settled by the level reached first; the failing one when a candle touches both", () => {
  const t0 = 1_000_000 * 900, mk = (i: number, high: number, low: number): Bar => ({ time: t0 + i * 900, open: 100, high, low, close: 100, volume: 1 });
  const quiet = [mk(0, 100.5, 99.5), mk(1, 100.5, 99.5), mk(2, 100.5, 99.5)];
  const sig = (o: Partial<OpenSignal>): OpenSignal => ({ id: 1, symbol: "BTCUSD", tf: "15m", dir: 1, price: 100, hit: 103, fail: 99, horizon: 100, emitted_at: t0 + 900, ...o });
  const now = (i: number) => t0 + (i + 1) * 900 + 5; // candle i has closed
  // the candle the signal was read on (index 0) does not count, even though it would hit
  assert.deepEqual(resolveOpen([sig({})], [mk(0, 110, 99.5), ...quiet.slice(1)], "15m", now(2)), []);
  assert.deepEqual(resolveOpen([sig({})], [...quiet, mk(3, 103.2, 99.5)], "15m", now(3)), [{ id: 1, outcome: "hit", resolved_at: t0 + 4 * 900, r: 3 }]);
  assert.deepEqual(resolveOpen([sig({})], [...quiet, mk(3, 104, 98)], "15m", now(3)), [{ id: 1, outcome: "miss", resolved_at: t0 + 4 * 900, r: -1 }]);
  assert.deepEqual(resolveOpen([sig({ dir: -1, hit: 97, fail: 101 })], [...quiet, mk(3, 100.5, 96)], "15m", now(3)), [{ id: 1, outcome: "hit", resolved_at: t0 + 4 * 900, r: 3 }]);
  // a candle still forming decides nothing
  assert.deepEqual(resolveOpen([sig({})], [...quiet, mk(3, 104, 98)], "15m", now(2)), []);
  assert.deepEqual(resolveOpen([sig({ horizon: 2 })], quiet, "15m", now(2)), [{ id: 1, outcome: "expired", resolved_at: t0 + 3 * 900, r: null }]);
});

// ---------- the signal log, through the whole run ----------
const logRows = async (where = "true") => (await pg.query(`select key, symbol, tf, kind, dir, outcome, r, extract(epoch from emitted_at)::bigint as emitted, extract(epoch from resolved_at)::bigint as resolved from public.signal_log where ${where} order by id`)).rows as
  { key: string; symbol: string; tf: string; kind: string; dir: number; outcome: string | null; r: string | null; emitted: string; resolved: string | null }[];

test("the run logs each signal once, for the log's markets whether or not anyone follows them", async () => {
  assert.ok(LOG_SYMBOLS.includes("ETHUSD") && TFS.includes("30m"));
  const first = await logRows();
  assert.ok(first.length > 0, "the runs above logged what they read");
  assert.ok(first.some((x) => x.symbol === "ETHUSD"), "nobody follows ETHUSD, it is logged all the same");
  assert.ok(first.every((x) => x.outcome === null), "nothing settled yet");
  const m15 = first.filter((x) => x.tf === "15m");
  assert.ok(m15.length > 0 && m15.every((x) => Number(x.emitted) === closeOfK), "stamped with the close of the candle it was read on");
  const r = await run(closeOfK + 100); // the same closed candle again
  assert.equal(r.body.log.new, 0);
  assert.equal((await logRows()).length, first.length);
});

test("later runs settle what was logged, and never rewrite it", async () => {
  // two candles later price swings through both levels of everything logged: each is settled as a miss
  const k1 = bars[K + 1], t2 = k1.time + STEP;
  extra = [[t2 * 1000, String(k1.close), String(k1.close * 1.3), String(k1.close * 0.7), String(k1.close), "1"], [(t2 + STEP) * 1000, String(k1.close), String(k1.close), String(k1.close), String(k1.close), "1"]];
  const r = await run(t2 + STEP + 30);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.log.resolved > 0, JSON.stringify(r.body.log));
  const old = await logRows(`emitted_at = to_timestamp(${closeOfK}) and tf = '15m'`);
  assert.ok(old.length > 0 && old.every((x) => x.outcome !== null), JSON.stringify(old.filter((x) => x.outcome === null)));
  assert.ok(old.some((x) => x.outcome === "miss" && Number(x.r) === -1));
  assert.ok(old.every((x) => Number(x.resolved) > Number(x.emitted)));
  // an outcome is written once
  const one = old.find((x) => x.outcome === "miss")!;
  assert.equal(Number(((await db.rpc("signal_log_resolve", { p_rows: [{ id: 0, outcome: "hit", resolved_at: 1, r: 9 }] })) as { data: unknown }).data), 0);
  await pg.query("select public.signal_log_resolve($1)", [JSON.stringify([{ id: (await pg.query("select id from public.signal_log where key = $1", [one.key])).rows[0].id, outcome: "hit", resolved_at: 1, r: 9 }])]);
  assert.equal((await logRows(`key = '${one.key.replace(/'/g, "''")}'`))[0].outcome, "miss");
  extra = [];
});

test("the live track record is counted by kind and timeframe, and only signed-in users read it", async () => {
  const stats = ((await db.rpc("signal_log_stats", { p_symbol: "BTCUSD" })) as { data: { kind: string; tf: string; n: number; hit: number; miss: number; open: number; base: number | null }[] }).data;
  assert.ok(stats.length > 0);
  const rows = await logRows("symbol = 'BTCUSD'");
  assert.equal(stats.reduce((a, x) => a + x.n, 0), rows.length);
  assert.equal(stats.reduce((a, x) => a + x.miss, 0), rows.filter((x) => x.outcome === "miss").length);
  const as = async (role: string, sql: string) => {
    await pg.exec(`begin; set local role ${role}; set local request.jwt.claims = '{"sub":"${ALICE}"}';`);
    try { return { rows: (await pg.query(sql)).rows, error: null as string | null }; }
    catch (e) { return { rows: [], error: (e as Error).message }; }
    finally { await pg.exec("rollback;"); }
  };
  assert.ok((await as("authenticated", "select id from public.signal_log limit 5")).rows.length > 0);
  assert.match((await as("anon", "select id from public.signal_log limit 5")).error ?? "", /permission denied/);
  assert.ok((await as("authenticated", "update public.signal_log set outcome = 'hit' returning id")).error, "users cannot rewrite the log");
  assert.ok((await as("authenticated", "select public.signal_log_add('[]')")).error, "nor write to it");
  assert.ok((await as("authenticated", "select public.signal_log_stats(null)")).rows.length === 1);
});

test("the new kinds of alert follow their own switches", async () => {
  await pg.exec(`update public.pattern_alert_settings set structure = true, rejects = false, timeframes = '{30m,15m}' where user_id = '${ALICE}'; delete from private.pattern_sent;`);
  const before = (await notes(ALICE)).length;
  const ev = (type: string, key: string) => ({ type, symbol: "BTCUSD", tf: "30m", key, title: `BTCUSD M30: ${type}`, body: "x" });
  await db.rpc("pattern_notify", { p_events: [ev("structure", "k1"), ev("reject", "k2")] });
  const after = await notes(ALICE);
  assert.equal(after.length, before + 1);
  assert.equal(after.at(-1)?.title, "BTCUSD M30: structure");
  // small wedges scored like a coin: off for new followers
  await pg.exec(`insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000c', 'c@x.test');
    insert into public.pattern_alert_settings (user_id, enabled) values ('00000000-0000-0000-0000-00000000000c', true);`);
  const d = (await pg.query("select wedges, structure, rejects from public.pattern_alert_settings where user_id = '00000000-0000-0000-0000-00000000000c'")).rows[0];
  assert.deepEqual(d, { wedges: false, structure: true, rejects: true });
});
