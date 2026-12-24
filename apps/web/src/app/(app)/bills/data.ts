"use client";
import { useEffect, useState } from "react";
import type { BillPeriod, Totals } from "@qt/shared/bills";
import { createClient } from "@/lib/supabase/client";

/** Calls a bill_* function of the database; a refusal is thrown with its message. */
export type Call = <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;

let client: ReturnType<typeof createClient> | null = null;
export const callDb: Call = async <T,>(fn: string, args?: Record<string, unknown>) => {
  client ??= createClient();
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
};

export type Overview = {
  customers: number; accounts: number;
  periods: (BillPeriod & Omit<Totals, "n"> & { n: number })[];
  imports: { id: string; at: string; file_name: string; result: ImportResult }[];
};
export type ImportResult = { rows: number; accounts_new: number; new: number; changed: number; same: number };
export type Account = { id: string; code: string; provider: string | null; active: boolean; open_n: number; open_sum: number };
export type Customer = {
  id: string; name: string; phone: string; address: string; area: string; note: string; active: boolean; accounts: Account[];
};

/**
 * The answer to `fn(args)`; asked again whenever `args` is another object (memoise it), null asks nothing. While a newer
 * answer is awaited the last one stays, marked `stale`: show it, but do not act on it.
 */
export function useLoad<T>(call: Call, fn: string, args: Record<string, unknown> | null) {
  const [got, setGot] = useState<{ args: object; data?: T; error?: string } | null>(null);
  useEffect(() => {
    if (!args) return;
    let gone = false;
    call<T>(fn, args).then(
      (data) => { if (!gone) setGot({ args, data }); },
      (e: Error) => { if (!gone) setGot({ args, error: e.message }); });
    return () => { gone = true; };
  }, [call, fn, args]);
  return { data: got?.data, error: got?.error, stale: args != null && got?.args !== args };
}

export const vnd = (n: number) => `${n.toLocaleString("vi-VN")}đ`;
export const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
