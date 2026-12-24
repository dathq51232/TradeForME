"use client";
import { useMemo, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { checkEntries, splitPaste, type Entry, type EntryCheck } from "@qt/shared/bills";
import { Panel, btn } from "@/components/ui";
import type { Run } from "./bills-app";
import type { Call, Customer, ImportResult } from "./data";
import { field, small } from "./parts";

const COLS: { key: keyof Entry; label: string; max: number }[] = [
  { key: "code", label: "Mã khách hàng", max: 40 }, { key: "name", label: "Tên (không bắt buộc)", max: 200 },
  { key: "phone", label: "Điện thoại (không bắt buộc)", max: 40 }, { key: "address", label: "Địa chỉ (không bắt buộc)", max: 400 },
];
const GRID = "grid grid-cols-1 gap-2 sm:grid-cols-[11rem_minmax(0,1fr)_11rem_minmax(0,1.4fr)]";
const TONE: Record<EntryCheck["state"], string> = { empty: "", ok: "text-warn", stored: "text-muted", error: "text-down" };
const LIMIT = 200;
const blank = (): Entry => ({ code: "", name: "", phone: "", address: "" });
const START = () => [blank(), blank(), blank()];

/** Boxes to type or paste electricity account codes into. Stores accounts only, never a bill; a code already stored is left as it is. */
export function CodeEntry({ call, run, customers }: { call: Call; run: Run; customers?: Customer[] }) {
  const [rows, setRows] = useState<Entry[]>(START);
  const [cut, setCut] = useState(0);
  const [busy, setBusy] = useState(false);
  const stored = useMemo(() => new Map((customers ?? []).flatMap((c) => c.accounts.map((a) => [a.code, c.name] as const))), [customers]);
  const checks = useMemo(() => checkEntries(rows, stored), [rows, stored]);
  const good = checks.flatMap((c) => (c.data ? [c.data] : []));
  const bad = checks.filter((c) => c.state === "error").length;

  /** Writes cells from row i, column j on, adding rows as needed. */
  const fill = (i: number, j: number, cells: string[][]) => {
    const next = [...rows];
    cells.forEach((line, k) => {
      if (i + k >= LIMIT) return;
      while (next.length <= i + k) next.push(blank());
      const row = { ...next[i + k] };
      line.forEach((v, n) => { const col = COLS[j + n]; if (col) row[col.key] = v; });
      next[i + k] = row;
    });
    setCut(Math.max(0, i + cells.length - LIMIT));
    setRows(next);
  };
  const paste = (e: ClipboardEvent, i: number, j: number) => {
    const cells = splitPaste(e.clipboardData.getData("text"));
    if (cells && (cells.length > 1 || cells[0]?.length > 1)) { e.preventDefault(); fill(i, j, cells); }
  };
  const down = (e: KeyboardEvent<HTMLInputElement>, i: number, j: number) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault(); // Enter goes to the box below, as in a spreadsheet; saving takes the button
    e.currentTarget.form?.querySelector<HTMLInputElement>(`[data-at="${i + 1}-${j}"]`)?.focus();
  };
  const save = async () => {
    setBusy(true);
    const ok = await run(() => call<ImportResult>("bill_import", { p_file: "Nhập mã trực tiếp", p_rows: good }), (r) => `Đã lưu ${r.accounts_new} mã khách hàng.`);
    setBusy(false);
    if (!ok) return;
    const left = rows.filter((_, i) => checks[i].state === "error"); // stays to be corrected
    setRows([...left, ...START()]);
    setCut(0);
  };

  return (
    <Panel title="Nhập mã khách hàng" className="mb-4">
      <form onSubmit={(e) => { e.preventDefault(); if (!busy && customers && good.length) void save(); }}>
        <div aria-hidden className={`${GRID} mb-1 hidden text-xs text-muted sm:grid`}>{COLS.map((c) => <span key={c.key}>{c.label}</span>)}</div>
        <fieldset disabled={busy} className="grid max-h-[28rem] grid-cols-1 gap-3 overflow-y-auto sm:gap-2">
          {rows.map((r, i) => (
            <div key={i}>
              <div className={GRID}>
                {COLS.map((c, j) => (
                  <input key={c.key} data-at={`${i}-${j}`} aria-label={`${c.label}, dòng ${i + 1}`} aria-invalid={j === 0 && checks[i].state === "error"} maxLength={c.max}
                    value={r[c.key]} placeholder={j === 0 ? "PB…" : c.label} autoComplete="off" spellCheck={false} autoCapitalize={j === 0 ? "characters" : undefined}
                    onChange={(e) => fill(i, j, [[e.target.value]])} onPaste={(e) => paste(e, i, j)} onKeyDown={(e) => down(e, i, j)}
                    className={`${field} min-w-0 ${j === 0 ? "font-mono uppercase placeholder:normal-case" : "sm:placeholder:text-transparent"}`} />
                ))}
              </div>
              {checks[i].note && <p className={`mt-0.5 text-xs ${TONE[checks[i].state]}`}>{checks[i].note}</p>}
            </div>
          ))}
        </fieldset>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy || !customers || !good.length} className={btn.primary}>{busy ? "Đang lưu…" : good.length > 1 ? `Lưu ${good.length} mã` : "Lưu mã"}</button>
          <button type="button" disabled={busy || rows.length >= LIMIT} onClick={() => setRows([...rows, blank()])} className={small}>Thêm ô</button>
          {bad > 0 && <span className="text-sm text-down">{bad} dòng cần sửa, chưa lưu được</span>}
          {cut > 0 && <span role="alert" className="text-sm text-down">Mỗi lần tối đa {LIMIT} dòng: {cut} dòng cuối chưa được dán vào.</span>}
        </div>
        <p className="mt-2 text-xs text-muted">Có thể dán cả danh sách mã, hoặc dán nhiều cột từ Excel theo đúng thứ tự các ô. Phần này chỉ lưu mã, chưa có số tiền.</p>
      </form>
    </Panel>
  );
}
