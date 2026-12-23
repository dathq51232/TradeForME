"use client";
// The MT5 broker's quote on top of Binance's price: Binance moves the chart (a stream, every candle there is), MT5
// says where the price stands. Once a minute the last minutes of the master EA's prices are set against the same
// minutes on Binance (mt5Correction); the multiplier goes on the candles as they load and on the live price. With the
// EA off or its prices old there is none, and the price stays converted to spot USD.
import { useSyncExternalStore } from "react";
import { SYMBOLS, fetchFuturesUsd, mt5Correction } from "@qt/shared/market";

export type Mt5State = { /** multiplier for prices in spot USD; null: not following MT5 */ k: number | null; /** time of the EA's newest candle, 0 when it never sent one */ last: number };
const NONE: Mt5State = { k: null, last: 0 };
const EVERY = 60_000;

const state = new Map<string, Mt5State>();
const loading = new Map<string, { at: number; run: Promise<Mt5State> }>();
const subs = new Set<() => void>();

const getJson = async (url: string) => {
  // the chart waits for this on its first load: give up soon, the candles are set right when it comes later
  const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(`${new URL(url, location.href).host} ${r.status}`);
  return r.json();
};

async function read(symbol: string): Promise<Mt5State> {
  const { bars } = (await getJson(`/api/mt5?symbol=${symbol}`)) as { bars: Bar[] };
  const last = bars.length ? bars[bars.length - 1].time : 0, now = Date.now() / 1000;
  // nothing recent to set Binance against: spare the request
  if (now - last > 600) return { k: null, last };
  const spot = await fetchFuturesUsd(getJson, SYMBOLS[symbol].futures!, "1m", 40);
  return { k: spot.factor ? mt5Correction(bars, spot.bars, now) : null, last };
}

/** The state for `symbol`, at most a minute old. */
export function loadMt5(symbol: string): Promise<Mt5State> {
  const info = SYMBOLS[symbol];
  if (!info?.broker || !info.futures) return Promise.resolve(NONE);
  const cur = loading.get(symbol);
  if (cur && Date.now() - cur.at < EVERY - 5000) return cur.run;
  const run = read(symbol).catch(() => {
    // one failed read keeps the last answer, but not once its prices are old
    const s = state.get(symbol) ?? NONE;
    return Date.now() / 1000 - s.last > 600 ? { ...s, k: null } : s;
  }).then((s) => {
    const was = state.get(symbol);
    if (!was || was.k !== s.k || was.last !== s.last) { state.set(symbol, s); subs.forEach((f) => f()); }
    return s;
  });
  loading.set(symbol, { at: Date.now(), run });
  return run;
}

/** The multiplier in force for a perpetual (1 without one). */
export function mt5Factor(ticker: string) {
  for (const [symbol, s] of state) if (SYMBOLS[symbol].futures === ticker) return s.k ?? 1;
  return 1;
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useMt5 = (symbol: string) => useSyncExternalStore(subscribe, () => state.get(symbol) ?? NONE, () => NONE);

/** Keeps the state of `symbols` fresh; returns the stop function. */
export function followMt5(symbols: string[]) {
  const run = () => symbols.forEach((s) => { void loadMt5(s); });
  run();
  const t = setInterval(run, EVERY);
  return () => clearInterval(t);
}
