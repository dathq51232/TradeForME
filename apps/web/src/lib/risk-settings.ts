"use client";
// The trader's account for position sizing: balance, the % of it a stop may lose, and the contract size per lot of
// each symbol (brokers differ, so it can be changed). Kept in this browser (localStorage), read through
// useRiskSettings(). With a balance and a % set, the scalp takes wide stops too and sizes them down instead.
import { useSyncExternalStore } from "react";

export type RiskSettings = { balance: number; riskPct: number; contract: Record<string, number> };

const KEY = "qt-risk";
/** Units per standard lot on a typical MT5 broker. */
export const CONTRACT_DEFAULT: Record<string, number> = { XAUUSD: 100, XAGUSD: 5000, WTI: 1000, BRENT: 1000, BTCUSD: 1, ETHUSD: 1, DXY: 1000 };
export const RISK_DEFAULT: RiskSettings = { balance: 0, riskPct: 1, contract: {} };

const pos = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
function clean(raw: unknown): RiskSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<RiskSettings>;
  const contract: Record<string, number> = {};
  if (s.contract && typeof s.contract === "object") for (const [k, v] of Object.entries(s.contract)) if (pos(v)) contract[k] = v;
  return { balance: pos(s.balance), riskPct: Math.min(100, pos(s.riskPct) || RISK_DEFAULT.riskPct), contract };
}

let cache: { raw: string | null; value: RiskSettings } | null = null;
const listeners = new Set<() => void>();
function read(): RiskSettings {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (cache && cache.raw === raw) return cache.value;
  let parsed: unknown = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { /* broken entry: defaults */ }
  cache = { raw, value: clean(parsed) };
  return cache.value;
}
function subscribe(f: () => void) {
  listeners.add(f);
  window.addEventListener("storage", f);
  return () => { listeners.delete(f); window.removeEventListener("storage", f); };
}
export function saveRisk(patch: Partial<RiskSettings>) {
  const v = clean({ ...read(), ...patch });
  const raw = JSON.stringify(v);
  try { window.localStorage.setItem(KEY, raw); } catch { /* this visit only */ }
  cache = { raw, value: v };
  for (const f of listeners) f();
}
export function useRiskSettings(): RiskSettings {
  return useSyncExternalStore(subscribe, read, () => RISK_DEFAULT);
}
/** Contract size per lot for `symbol`: the user's, else the usual one, else 1. */
export const contractOf = (s: RiskSettings, symbol: string) => s.contract[symbol] || CONTRACT_DEFAULT[symbol] || 1;
/** Sizing is on once a balance and a % are set. */
export const sizingOn = (s: RiskSettings) => s.balance > 0 && s.riskPct > 0;
