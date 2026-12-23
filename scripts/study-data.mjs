// Real candles for the studies (structure-study.mjs, signal-study.mjs): public Binance futures klines for gold,
// silver, WTI, Brent (perpetuals), BTC and ETH, on every timeframe of the app, downloaded once into a cache folder.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const STUDY_SYMBOLS = ["XAUUSDT", "XAGUSDT", "CLUSDT", "BZUSDT", "BTCUSDT", "ETHUSDT"];
export const STUDY_TFS = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"];
export const defaultCache = () => join(tmpdir(), "qt-structure-study");
const HOST = "https://fapi.binance.com/fapi/v1/klines";
// the gold token has years of spot history before the gold perpetual opened
const SPOT = new Set(["PAXGUSDT"]), SPOT_HOST = "https://data-api.binance.vision/api/v3/klines";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Up to `total` closed bars of `sym` on `tf`, oldest first; read from `cache` when already downloaded. */
export async function history(cache, sym, tf, total = 40000) {
  mkdirSync(cache, { recursive: true });
  const file = join(cache, `${sym}_${tf}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  let bars = [], end = null;
  const host = SPOT.has(sym) ? SPOT_HOST : HOST, size = SPOT.has(sym) ? 1000 : 1500;
  while (bars.length < total) {
    const url = `${host}?symbol=${sym}&interval=${tf}&limit=${size}${end ? `&endTime=${end}` : ""}`;
    let page = null;
    for (let tries = 0; tries < 4 && !page; tries++) {
      try { const r = await fetch(url); if (r.ok) page = await r.json(); else await sleep(2000); } catch { await sleep(2000); }
    }
    if (!page?.length) break;
    const got = page.map((x) => ({ time: Math.floor(x[0] / 1000), open: +x[1], high: +x[2], low: +x[3], close: +x[4], volume: +x[5] }))
      .filter((b) => !bars.length || b.time < bars[0].time);
    if (!got.length) break;
    bars = got.concat(bars);
    end = bars[0].time * 1000 - 1;
    if (page.length < size) break;
    await sleep(150);
  }
  bars.pop(); // the forming candle
  writeFileSync(file, JSON.stringify(bars));
  return bars;
}
