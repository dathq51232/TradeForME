"use client";
import { useCallback, useMemo, useState } from "react";
import type { BillPeriod } from "@qt/shared/bills";
import { Notice, PageHeader } from "@/components/ui";
import { callDb, useLoad, type Call, type Overview } from "./data";
import { CustomersTab } from "./customers-tab";
import { ImportTab } from "./import-tab";
import { InvoicesTab } from "./invoices-tab";
import { LookupTab, lookupBills, type Lookup } from "./lookup-tab";
import { OverviewTab } from "./overview-tab";

const TABS = { overview: "Tổng quan", lookup: "Tra mã", customers: "Khách hàng", bills: "Hóa đơn", import: "Nhập Excel" } as const;
export type Tab = keyof typeof TABS;
/** A month, or every month's bills not known to be paid. */
export type View = BillPeriod | "open";

export function BillsApp({ today, call = callDb, lookup = lookupBills }: { today: BillPeriod; call?: Call; lookup?: Lookup }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [picked, setPicked] = useState<View | null>(null);
  const [version, setVersion] = useState(0);
  const [told, setTold] = useState<{ tone: "up" | "down"; text: string } | null>(null);
  // `version` makes the arguments new after every change, so what is shown is read again
  const args = useMemo(() => (version >= 0 ? {} : null), [version]);
  const overview = useLoad<Overview>(call, "bill_overview", args);
  const latest = overview.data?.periods[0];
  const view: View = picked ?? (latest ? { year: latest.year, month: latest.month } : today);

  /** Runs a change, says how it went and reads everything again. */
  const run = useCallback(async <T,>(job: () => Promise<T>, ok: (r: T) => string) => {
    try {
      const r = await job();
      setTold({ tone: "up", text: ok(r) });
      setVersion((v) => v + 1);
      return true;
    } catch (e) {
      setTold({ tone: "down", text: (e as Error).message });
      return false;
    }
  }, []);
  const go = (t: Tab, v?: View) => { setTab(t); setTold(null); if (v) setPicked(v); };
  const shared = { call, version, run };

  return (
    <>
      <PageHeader title="Hóa đơn điện"
        sub="Khách hàng, mã điện và hóa đơn từng tháng, nhập từ Excel hoặc tra theo mã. Trạng thái là của điện lực, theo file bạn nhập, kết quả tra mã hoặc bạn tự đánh dấu." />
      <div role="tablist" aria-label="Hóa đơn điện" className="mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => go(t)}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${tab === t ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground"}`}>
            {TABS[t]}
          </button>
        ))}
      </div>
      {told && <div role={told.tone === "down" ? "alert" : "status"}><Notice tone={told.tone}>{told.text}</Notice></div>}
      {overview.error && <Notice tone="down">Không đọc được dữ liệu: {overview.error}</Notice>}
      {tab === "overview" && <OverviewTab {...shared} data={overview.data} today={today} go={go} />}
      {tab === "lookup" && <LookupTab {...shared} lookup={lookup} />}
      {tab === "customers" && <CustomersTab {...shared} />}
      {tab === "bills" && <InvoicesTab {...shared} view={view} setView={setPicked} periods={overview.data?.periods ?? []} today={today} />}
      {tab === "import" && <ImportTab {...shared} today={today} imports={overview.data?.imports ?? []} go={go} />}
    </>
  );
}

export type Run = <T>(job: () => Promise<T>, ok: (r: T) => string) => Promise<boolean>;
export type TabProps = { call: Call; version: number; run: Run };
