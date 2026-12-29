"use client";
import { useMemo } from "react";
import { periodLabel, type BillPeriod } from "@qt/shared/bills";
import { Empty, Kpi, Panel, btn, td, th } from "@/components/ui";
import type { Tab, TabProps, View } from "./bills-app";
import { useLoad, vnd, type Overview } from "./data";
import { Copy } from "./parts";

type Missing = { code: string; name: string; phone: string; area: string }[];

export function OverviewTab({ call, version, data, today, go }: TabProps & { data?: Overview; today: BillPeriod; go: (t: Tab, v?: View) => void }) {
  const p = data?.periods[0];
  const year = p?.year ?? today.year, month = p?.month ?? today.month;
  const args = useMemo(() => (version >= 0 ? { p_year: year, p_month: month } : null), [year, month, version]);
  const missing = useLoad<Missing>(call, "bill_missing", p ? args : null);
  if (!data) return <p className="text-sm text-muted">Đang tải…</p>;
  if (!p) {
    return (
      <Empty>
        {data.accounts ? `Đã có ${data.accounts} mã điện, chưa có hóa đơn nào.` : "Chưa có dữ liệu."} Nhập mã khách hàng, hoặc nhập file Excel danh sách khách hàng hay hóa đơn.
        <span className="mt-3 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => go("customers")} className={btn.primary}>Nhập mã khách hàng</button>
          <button type="button" onClick={() => go("import")} className={btn.ghost}>Nhập Excel</button>
        </span>
      </Empty>
    );
  }
  const openAll = data.periods.reduce((a, x) => ({ n: a.n + x.unpaid_n + x.unknown_n, sum: a.sum + x.unpaid + x.unknown }), { n: 0, sum: 0 });
  const none = missing.data ?? [];
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`Tổng tiền tháng ${periodLabel(p)}`} value={vnd(p.total)} sub={`${p.n} hóa đơn · ${data.accounts} mã điện đang quản lý`} />
        <Kpi label="Điện lực: đã thanh toán" value={vnd(p.paid)} sub={`${p.paid_n} hóa đơn`} tone="up" />
        <Kpi label="Điện lực: chưa thanh toán" value={vnd(p.unpaid)} sub={`${p.unpaid_n} hóa đơn`} tone={p.unpaid_n ? "down" : undefined} />
        <Kpi label="Chưa xác minh" value={vnd(p.unknown)} sub={`${p.unknown_n} hóa đơn chưa rõ đã trả hay chưa`} tone={p.unknown_n ? "warn" : undefined} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Theo tháng" action={
          <button type="button" onClick={() => go("bills", "open")} className="text-xs text-accent hover:underline">
            Chưa trả hoặc chưa rõ, mọi tháng: {openAll.n} · {vnd(openAll.sum)} ›
          </button>}>
          <div className="-m-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm tabular-nums">
              <thead className="border-b border-border"><tr>
                <th className={th}>Tháng</th><th className={`${th} text-right`}>Hóa đơn</th><th className={`${th} text-right`}>Tổng tiền</th>
                <th className={`${th} text-right`}>Đã thanh toán</th><th className={`${th} text-right`}>Chưa trả / chưa rõ</th>
              </tr></thead>
              <tbody>
                {data.periods.slice(0, 24).map((x) => (
                  <tr key={periodLabel(x)} className="border-b border-border/60">
                    <td className={td}><button type="button" onClick={() => go("bills", { year: x.year, month: x.month })} className="text-accent hover:underline">{periodLabel(x)}</button></td>
                    <td className={`${td} text-right`}>{x.n}</td><td className={`${td} text-right`}>{vnd(x.total)}</td>
                    <td className={`${td} text-right`}>{vnd(x.paid)}</td><td className={`${td} text-right`}>{vnd(x.unpaid + x.unknown)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title={`Chưa có hóa đơn tháng ${periodLabel(p)} (${missing.data ? none.length : "…"})`}
          action={none.length > 0 && <Copy label="Chép mã điện" text={() => none.map((m) => m.code).join("\n")} />}>
          {missing.error ? <p className="text-sm text-down">{missing.error}</p> : !missing.data ? <p className="text-sm text-muted">Đang tải…</p>
            : !none.length ? <p className="text-sm text-muted">Mọi mã điện đang quản lý đều đã có hóa đơn tháng này.</p> : (
              <ul className="max-h-80 divide-y divide-border/60 overflow-y-auto text-sm">
                {none.map((m) => (
                  <li key={m.code} className="flex flex-wrap justify-between gap-x-3 py-1.5">
                    <span>{m.name}{m.area && <span className="text-muted"> · {m.area}</span>}</span>
                    <span className="font-mono text-xs text-muted">{m.code}</span>
                  </li>
                ))}
              </ul>
            )}
        </Panel>
      </div>
    </>
  );
}
