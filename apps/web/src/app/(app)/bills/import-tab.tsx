"use client";
import { useMemo, useState, type ChangeEvent } from "react";
import { FIELD_LABEL, PAY_STATUS, findHeader, keyOf, outcome, parseSheet, periodLabel, type BillPeriod, type ImportRow, type KnownBill, type SheetCell } from "@qt/shared/bills";
import { Badge, Empty, Notice, Panel, btn, td, th } from "@/components/ui";
import type { Tone } from "@/lib/format";
import type { Tab, TabProps, View } from "./bills-app";
import { useLoad, vnd, when, type ImportResult, type Overview } from "./data";
import { readWorkbook, saveTemplate } from "./excel";
import { PAGE, Pager, field, small } from "./parts";

type Kind = ReturnType<typeof outcome> | "error";
const KIND: Record<Kind, { label: string; tone: Tone }> = {
  error: { label: "Lỗi, bỏ qua", tone: "down" }, changed: { label: "Sửa", tone: "warn" }, restored: { label: "Khôi phục", tone: "warn" },
  new: { label: "Hóa đơn mới", tone: "up" }, account: { label: "Khách mới", tone: "accent" }, customer: { label: "Chỉ khách hàng", tone: "muted" }, same: { label: "Không đổi", tone: "muted" },
};
const ORDER = Object.keys(KIND) as Kind[];
const said = (r: ImportResult) => `${r.new} hóa đơn mới, ${r.changed} sửa, ${r.same} không đổi, ${r.accounts_new} mã điện mới`;

export function ImportTab({ call, version, run, today, imports, go }: TabProps & {
  today: BillPeriod; imports: Overview["imports"]; go: (t: Tab, v?: View) => void;
}) {
  const [book, setBook] = useState<{ name: string; sheets: { sheet: string; data: SheetCell[][] }[] } | null>(null);
  const [at, setAt] = useState(0);
  const [month, setMonth] = useState(`${today.year}-${String(today.month).padStart(2, "0")}`);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [only, setOnly] = useState<Kind | "warn" | "">("");

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target, file = input.files?.[0];
    if (!file) return;
    go("import"); // clears what was said about the file before
    setProblem(""); setBook(null); setPage(0); setOnly("");
    try {
      const sheets = await readWorkbook(file);
      setBook({ name: file.name, sheets });
      setAt(Math.max(0, sheets.findIndex((s) => findHeader(s.data))));
    } catch (err) { setProblem((err as Error).message); }
    input.value = ""; // the same file, corrected, can be chosen again
  };

  const sheet = book?.sheets[at]?.data;
  const parsed = useMemo(() => {
    const [year, m] = month.split("-").map(Number);
    return sheet ? parseSheet(sheet, year && m ? { year, month: m } : null) : null;
  }, [sheet, month]);
  const good = useMemo(() => (parsed?.error === undefined ? parsed?.rows ?? [] : []).filter((r) => !r.errors.length).map((r) => r.data), [parsed]);
  const args = useMemo(() => (good.length && version >= 0 ? { p_rows: good.map(({ code, year, month: mo, seq }) => ({ code, year, month: mo, seq })) } : null), [good, version]);
  const known = useLoad<KnownBill[]>(call, "bill_import_check", args);
  const ready = !known.stale && !known.error;

  const rows = useMemo(() => {
    // the answer has one entry per account and month; for a row without a bill any entry of its account will do
    const held = new Map<string, KnownBill>();
    for (const k of known.data ?? []) { held.set(keyOf(k), k); if (!held.has(k.code)) held.set(k.code, k); }
    const all = parsed?.error === undefined ? parsed?.rows ?? [] : [];
    return all.map((r: ImportRow) => {
      const was = held.get(keyOf(r.data));
      return { ...r, was, kind: (r.errors.length ? "error" : outcome(r.data, was)) as Kind, unpaid: was?.pay_status === "paid" && r.data.status === "unpaid" };
    }).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.line - b.line);
  }, [parsed, known.data]);
  const count = (k: Kind) => rows.filter((r) => r.kind === k).length;
  const warned = rows.filter((r) => r.warnings.length).length, undone = rows.filter((r) => r.unpaid && r.kind !== "error").length;
  const list = rows.filter((r) => !only || (only === "warn" ? r.warnings.length > 0 : r.kind === only));
  const bad = count("error");

  const send = async () => {
    setBusy(true);
    const ok = await run(() => call<ImportResult>("bill_import", { p_file: book?.name ?? "", p_rows: good }), (r) => `Đã nhập ${book?.name}: ${said(r)}.`);
    setBusy(false);
    if (ok) setBook(null);
  };

  return (
    <div className="grid grid-cols-1 gap-4">
      <Panel title="Chọn file Excel" action={<button type="button" onClick={() => saveTemplate().catch((e: Error) => setProblem(e.message))} className={small}>Tải file mẫu</button>}>
        <div className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1 text-xs text-muted">File .xlsx
            <input type="file" accept=".xlsx" onChange={pick} className={`${field} max-w-full`} />
          </label>
          <label className="grid gap-1 text-xs text-muted">Tháng của hóa đơn, khi file không ghi kỳ
            <input type="month" required min="2000-01" max="2100-12" value={month} onChange={(e) => setMonth(e.target.value)} className={field} />
          </label>
          {book && book.sheets.length > 1 && (
            <label className="grid gap-1 text-xs text-muted">Trang tính
              <select value={at} onChange={(e) => { setAt(Number(e.target.value)); setPage(0); }} className={field}>{book.sheets.map((s, i) => <option key={s.sheet} value={i}>{s.sheet}</option>)}</select>
            </label>
          )}
        </div>
        <p className="mt-3 text-sm text-muted">File cần có cột “Mã khách hàng”. Bạn xem trước từng dòng rồi mới lưu; nhập lại cùng một file không tạo hóa đơn trùng.</p>
        {problem && <p role="alert" className="mt-2 text-sm text-down">{problem}</p>}
      </Panel>

      {parsed?.error && <Notice tone="down">{parsed.error}</Notice>}
      {parsed && parsed.error === undefined && (
        <Panel title={`Xem trước: ${book?.name}`}>
          <p className="text-sm text-muted">
            Cột đọc được: {Object.keys(parsed.cols).map((c) => FIELD_LABEL[c]).join(", ")}.
            {parsed.ignored.length > 0 && <span className="text-warn"> Bỏ qua cột: {parsed.ignored.join(", ")}.</span>}
          </p>
          {!rows.length ? <div className="mt-3"><Empty>Dưới dòng tiêu đề không có dòng dữ liệu nào.</Empty></div> : (
            <>
              <div className="my-3 flex flex-wrap gap-1.5" role="group" aria-label="Lọc dòng xem trước">
                <button type="button" aria-pressed={!only} onClick={() => { setOnly(""); setPage(0); }} className={`${small} ${only ? "" : "bg-panel-2"}`}>Tất cả {rows.length}</button>
                {ORDER.filter((k) => count(k) > 0 && (ready || k === "error")).map((k) => (
                  <button key={k} type="button" aria-pressed={only === k} onClick={() => { setOnly(k); setPage(0); }} className={`${small} ${only === k ? "bg-panel-2" : ""}`}>{KIND[k].label} {count(k)}</button>
                ))}
                {warned > 0 && <button type="button" aria-pressed={only === "warn"} onClick={() => { setOnly("warn"); setPage(0); }} className={`${small} ${only === "warn" ? "bg-panel-2" : ""}`}>Có lưu ý {warned}</button>}
              </div>
              {known.error && <Notice tone="down">Không so được với dữ liệu đã lưu: {known.error}</Notice>}
              {ready && undone > 0 && <Notice tone="warn">{undone} hóa đơn đang là “Đã thanh toán” sẽ bị file này đổi về “Chưa thanh toán”.</Notice>}
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b border-border"><tr>
                    <th className={th}>Dòng</th><th className={th}>Kết quả</th><th className={th}>Khách hàng</th><th className={th}>Mã điện</th><th className={th}>Kỳ</th>
                    <th className={`${th} text-right`}>Số tiền</th><th className={th}>Trạng thái</th><th className={th}>Ghi chú</th>
                  </tr></thead>
                  <tbody>
                    {list.slice(page * PAGE, (page + 1) * PAGE).map((r) => {
                      const d = r.data, moved = r.kind === "changed" && r.was?.amount != null && Number(r.was.amount) !== d.amount;
                      return (
                        <tr key={r.line} className="border-b border-border/60 align-top">
                          <td className={`${td} text-muted`}>{r.line}</td>
                          <td className={td}>{ready || r.kind === "error" ? <Badge tone={KIND[r.kind].tone}>{KIND[r.kind].label}</Badge> : "…"}</td>
                          <td className={td}>{d.name || (r.was ? r.was.name : <span className="text-muted">không có tên</span>)}<div className="text-xs text-muted">{d.phone}</div></td>
                          <td className={`${td} font-mono text-xs`}>{d.code}</td>
                          <td className={`${td} whitespace-nowrap`}>{d.year && d.month ? periodLabel({ year: d.year, month: d.month, seq: d.seq }) : "—"}</td>
                          <td className={`${td} text-right tabular-nums`}>{d.amount != null && !Number.isNaN(d.amount) ? vnd(d.amount) : "—"}{moved && <div className="text-xs text-warn">trước: {vnd(Number(r.was?.amount))}</div>}</td>
                          <td className={td}>{d.status ? PAY_STATUS[d.status] : "—"}{r.unpaid && <div className="text-xs text-warn">trước: {PAY_STATUS.paid}</div>}</td>
                          <td className={`${td} text-xs`}>{r.errors.map((x) => <div key={x} className="text-down">{x}</div>)}{r.warnings.map((x) => <div key={x} className="text-muted">{x}</div>)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pager page={page} count={list.length} set={setPage} />
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button type="button" disabled={busy || !ready || !good.length} onClick={send} className={btn.primary}>
                  {busy ? "Đang lưu…" : bad ? `Nhập ${good.length} dòng, bỏ qua ${bad} dòng lỗi` : `Nhập ${good.length} dòng`}
                </button>
                <button type="button" onClick={() => setBook(null)} className={btn.ghost}>Hủy</button>
                <span className="text-sm text-muted">Tổng tiền các dòng sẽ nhập: <b className="tabular-nums text-foreground">{vnd(good.reduce((a, d) => a + (d.amount ?? 0), 0))}</b></span>
              </div>
            </>
          )}
        </Panel>
      )}

      <Panel title="Các lần nhập gần đây" action={<button type="button" onClick={() => go("bills")} className="text-xs text-accent hover:underline">Xem hóa đơn ›</button>}>
        {!imports.length ? <p className="text-sm text-muted">Chưa nhập file nào.</p> : (
          <ul className="divide-y divide-border/60 text-sm">
            {imports.map((m) => <li key={m.id} className="flex flex-wrap justify-between gap-x-4 py-1.5"><span>{m.file_name || "không tên"}</span><span className="text-muted">{when(m.at)} · {said(m.result)}</span></li>)}
          </ul>
        )}
      </Panel>
    </div>
  );
}
