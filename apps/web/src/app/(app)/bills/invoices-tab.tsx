"use client";
import { useMemo, useState } from "react";
import { PAY_STATUS, PROVIDERS, periodLabel, plain, toCodes, toTable, toText, totals, type Bill, type BillPeriod, type PayStatus } from "@qt/shared/bills";
import { Badge, Empty, Notice, btn, td, th } from "@/components/ui";
import type { TabProps, View } from "./bills-app";
import { useLoad, vnd, when } from "./data";
import { saveBills } from "./excel";
import { Copy, PAGE, Pager, Status, field, small } from "./parts";

const SOURCE = { import: "File Excel", manual: "Bạn đánh dấu", lookup: "AppotaPay" };
type Filter = "all" | PayStatus | "voided";
const parseView = (v: string): View => { const [year, month] = v.split("-").map(Number); return v === "open" ? "open" : { year, month }; };
const viewKey = (v: View) => (v === "open" ? "open" : `${v.year}-${v.month}`);

export function InvoicesTab({ call, version, run, view, setView, periods, today }: TabProps & {
  view: View; setView: (v: View) => void; periods: BillPeriod[]; today: BillPeriod;
}) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Filter>("all");
  const [area, setArea] = useState("");
  const [provider, setProvider] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const key = viewKey(view);
  const args = useMemo(() => {
    const v = parseView(key);
    return version < 0 ? null : v === "open" ? {} : { p_year: v.year, p_month: v.month };
  }, [key, version]);
  const { data, error, stale } = useLoad<Bill[]>(call, "bill_list", args);

  const bills = useMemo(() => data ?? [], [data]);
  const areas = useMemo(() => [...new Set(bills.map((b) => b.area).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi")), [bills]);
  const voided = bills.filter((b) => b.voided).length;
  const shown = useMemo(() => {
    const s = plain(q), bare = s.replace(/ /g, "");
    return bills.filter((b) => b.voided === (status === "voided") && (status === "all" || status === "voided" || b.pay_status === status)
      && (!area || b.area === area) && (!provider || b.provider === provider)
      && (!s || plain(b.name).includes(s) || b.code.toLowerCase().includes(bare) || b.phone.replace(/\D/g, "").includes(bare) || plain(b.invoice_no).includes(s)));
  }, [bills, q, status, area, provider]);
  // what is picked and still passes the filters: nothing out of sight is ever added up or changed
  const chosen = useMemo(() => shown.filter((b) => picked.has(b.id)), [shown, picked]);
  const sum = totals(chosen);
  const amountChosen = chosen.reduce((a, b) => a + b.amount, 0); // also for bills taken out, which `totals` leaves out
  const at = Math.min(page, Math.max(0, Math.ceil(shown.length / PAGE) - 1));
  const rows = shown.slice(at * PAGE, (at + 1) * PAGE);
  const toggle = (list: Bill[], on: boolean) => setPicked((old) => {
    const next = new Set(old);
    for (const b of list) if (on) next.add(b.id); else next.delete(b.id);
    return next;
  });
  const act = async (job: () => Promise<number>, ok: (n: number) => string) => {
    setBusy(true);
    if (await run(job, ok)) setPicked(new Set());
    setBusy(false);
  };
  const ids = chosen.map((b) => b.id);
  const mark = (s: PayStatus) => act(() => call<number>("bill_set_status", { p_ids: ids, p_status: s }), (n) => `Đã chuyển ${n} hóa đơn sang “${PAY_STATUS[s]}”.`);
  const setVoid = (v: boolean) => act(() => call<number>("bill_set_void", { p_ids: ids, p_void: v }),
    (n) => (v ? `Đã bỏ ${n} hóa đơn khỏi danh sách và tổng tiền. Xem lại ở bộ lọc “Đã bỏ”.` : `Đã khôi phục ${n} hóa đơn.`));
  const save = async (list: Bill[]) => {
    setBusy(true);
    await run(async () => {
      await saveBills(list, `hoa-don-dien-${key}.xlsx`);
      await call("bill_note_export", { p_rows: list.length, p_total: totals(list).total });
    }, () => `Đã xuất ${list.length} hóa đơn ra Excel.`);
    setBusy(false);
  };
  const options = [...new Map([...periods, today].map((p) => [viewKey(p), p])).values()].sort((a, b) => b.year - a.year || b.month - a.month);
  if (view !== "open" && !options.some((p) => viewKey(p) === key)) options.unshift(view);
  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };
  const off = busy || stale;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select aria-label="Tháng" value={key} onChange={(e) => { setView(parseView(e.target.value)); setPage(0); }} className={field}>
          {options.map((p) => <option key={viewKey(p)} value={viewKey(p)}>Tháng {periodLabel(p)}</option>)}
          <option value="open">Mọi tháng: chưa trả hoặc chưa rõ</option>
        </select>
        <input type="search" aria-label="Tìm hóa đơn" placeholder="Tìm tên, mã điện, điện thoại, số hóa đơn" value={q} onChange={(e) => filter(setQ)(e.target.value)} className={`${field} min-w-60 flex-1`} />
        <select aria-label="Trạng thái" value={status} onChange={(e) => filter(setStatus)(e.target.value as Filter)} className={field}>
          <option value="all">Mọi trạng thái</option>
          {(["unpaid", "unknown", "paid"] as const).map((s) => <option key={s} value={s}>{PAY_STATUS[s]}</option>)}
          <option value="voided">Đã bỏ ({voided})</option>
        </select>
        <select aria-label="Đơn vị điện lực" value={provider} onChange={(e) => filter(setProvider)(e.target.value)} className={field}>
          <option value="">Mọi điện lực</option>
          {Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {areas.length > 0 && (
          <select aria-label="Khu vực" value={area} onChange={(e) => filter(setArea)(e.target.value)} className={field}>
            <option value="">Mọi khu vực</option>
            {areas.map((a) => <option key={a}>{a}</option>)}
          </select>
        )}
      </div>
      {error && <Notice tone="down">{error}</Notice>}
      {!data ? !error && <p className="text-sm text-muted">Đang tải…</p> : (
        <div aria-busy={stale} className={stale ? "opacity-50" : ""}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
            <span>{shown.length} hóa đơn · tổng <b className="text-foreground tabular-nums">{vnd(shown.reduce((a, b) => a + b.amount, 0))}</b></span>
            <span className="flex gap-2">
              <button type="button" disabled={off || !shown.length} onClick={() => toggle(shown, chosen.length < shown.length)} className={small}>
                {chosen.length && chosen.length === shown.length ? "Bỏ chọn tất cả" : `Chọn tất cả ${shown.length} kết quả`}
              </button>
              <button type="button" disabled={off || !shown.length} onClick={() => save(shown)} className={small}>Xuất Excel {shown.length} kết quả</button>
            </span>
          </div>
          {!shown.length ? <Empty>{bills.length ? "Không có hóa đơn nào khớp bộ lọc." : "Chưa có hóa đơn nào. Nhập file ở tab “Nhập Excel”."}</Empty> : (
            <div className="overflow-x-auto rounded-lg border border-border bg-panel">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="border-b border-border"><tr>
                  <th className={th}><input type="checkbox" aria-label="Chọn các dòng đang hiện" checked={rows.every((b) => picked.has(b.id))} onChange={(e) => toggle(rows, e.target.checked)} /></th>
                  <th className={th}>Khách hàng</th><th className={th}>Mã điện</th><th className={th}>Kỳ</th><th className={`${th} text-right`}>Số tiền</th>
                  <th className={`${th} text-right`}>kWh</th><th className={th}>Hạn trả</th><th className={th}>Điện lực</th><th className={th}>Nguồn trạng thái</th>
                </tr></thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.id} className={`border-b border-border/60 ${picked.has(b.id) ? "bg-accent/10" : ""}`}>
                      <td className={td}><input type="checkbox" aria-label={`Chọn ${b.name} ${b.code} ${periodLabel(b)}`} checked={picked.has(b.id)} onChange={(e) => toggle([b], e.target.checked)} /></td>
                      <td className={td}>{b.name}<div className="text-xs text-muted">{[b.phone, b.area].filter(Boolean).join(" · ")}</div></td>
                      <td className={td}><span className="font-mono text-xs">{b.code}</span><div className="text-xs text-muted">{b.provider ? PROVIDERS[b.provider] : ""}</div></td>
                      <td className={`${td} whitespace-nowrap`}>{periodLabel(b)}</td>
                      <td className={`${td} text-right tabular-nums ${b.voided ? "line-through" : ""}`}>{vnd(b.amount)}</td>
                      <td className={`${td} text-right tabular-nums text-muted`}>{b.kwh?.toLocaleString("vi-VN") ?? "—"}</td>
                      <td className={`${td} whitespace-nowrap text-muted`}>{b.due_on?.split("-").reverse().join("/") ?? "—"}</td>
                      <td className={td}>{b.voided ? <Badge tone="warn">Đã bỏ</Badge> : <Status of={b.pay_status} />}</td>
                      <td className={`${td} text-xs text-muted`}>{b.status_at ? <>{SOURCE[b.status_source ?? "import"]}<div>{when(b.status_at)}</div></> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager page={at} count={shown.length} set={setPage} />
        </div>
      )}
      {chosen.length > 0 && (
        <div role="region" aria-label="Hóa đơn đang chọn" className="sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-accent/50 bg-panel px-4 py-3 shadow-lg">
          <div>
            <div className="text-xs text-muted">Đang chọn {chosen.length} hóa đơn{status !== "voided" && sum.unknown_n > 0 && ` · ${sum.unknown_n} chưa xác minh`}</div>
            <div className="font-serif text-2xl tabular-nums">{vnd(amountChosen)}</div>
          </div>
          {status === "voided" ? <button type="button" disabled={off} onClick={() => setVoid(false)} className={small}>Khôi phục</button> : (
            <>
              <div className="flex flex-wrap gap-1.5">
                <Copy disabled={off} label="Chép tổng" text={() => String(amountChosen)} />
                <Copy disabled={off} label="Chép danh sách" text={() => toText(chosen)} />
                <Copy disabled={off} label="Chép bảng" text={() => toTable(chosen)} />
                <Copy disabled={off} label="Chép mã + tiền" text={() => toCodes(chosen)} />
                <button type="button" disabled={off} onClick={() => save(chosen)} className={`${btn.primary} px-2.5 py-1 text-xs`}>Xuất Excel</button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">Điện lực:
                {(["paid", "unpaid", "unknown"] as const).map((s) => <button key={s} type="button" disabled={off} onClick={() => mark(s)} className={small}>{PAY_STATUS[s]}</button>)}
              </div>
              <button type="button" disabled={off} onClick={() => setVoid(true)} className="text-xs text-warn hover:underline disabled:opacity-50">Bỏ khỏi danh sách</button>
            </>
          )}
          <button type="button" onClick={() => setPicked(new Set())} className="ml-auto text-xs text-muted hover:text-foreground">Bỏ chọn</button>
        </div>
      )}
    </>
  );
}
