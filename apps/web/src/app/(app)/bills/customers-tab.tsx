"use client";
import { useMemo, useState, type FormEvent } from "react";
import { PAY_STATUS, PROVIDERS, parseCode, parsePhone, periodLabel, plain, type PayStatus } from "@qt/shared/bills";
import { Badge, Empty, Notice, Panel, btn, td, th } from "@/components/ui";
import type { TabProps } from "./bills-app";
import { CodeEntry } from "./code-entry";
import { useLoad, vnd, when, type Call, type Customer } from "./data";
import { PAGE, Pager, Status, field, small } from "./parts";

const NEW: Customer = { id: "", name: "", phone: "", address: "", area: "", note: "", active: true, accounts: [] };

export function CustomersTab({ call, version, run }: TabProps) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<Customer | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const args = useMemo(() => (version >= 0 ? {} : null), [version]);
  const { data, error, stale } = useLoad<Customer[]>(call, "bill_customer_list", args);
  const shown = useMemo(() => {
    const s = plain(q), bare = s.replace(/ /g, "");
    return (data ?? []).filter((c) => !s || plain(`${c.name} ${c.area} ${c.address}`).includes(s) || c.phone.replace(/\D/g, "").includes(bare)
      || c.accounts.some((a) => a.code.toLowerCase().includes(bare)));
  }, [data, q]);
  const at = Math.min(page, Math.max(0, Math.ceil(shown.length / PAGE) - 1));
  return (
    <>
      <CodeEntry call={call} run={run} customers={stale ? undefined : data} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Tìm khách hàng" placeholder="Tìm tên, mã điện, điện thoại, địa chỉ" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} className={`${field} min-w-60 flex-1`} />
        <button type="button" onClick={() => setEdit(NEW)} className={btn.primary}>Thêm khách hàng</button>
      </div>
      {edit && <Editor key={edit.id} of={edit} close={() => setEdit(null)} save={(p) => run(() => call("bill_save_customer", { p }), () => `Đã lưu ${String(p.name)}.`)} />}
      {error && <Notice tone="down">{error}</Notice>}
      {!data ? !error && <p className="text-sm text-muted">Đang tải…</p> : !shown.length ? (
        <Empty>{data.length ? "Không có khách hàng nào khớp." : "Chưa có khách hàng. Nhập mã vào các ô ở trên, hoặc nhập từ Excel."}</Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-panel">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="border-b border-border"><tr>
              <th className={th}>Khách hàng ({shown.length})</th><th className={th}>Địa chỉ</th><th className={th}>Mã điện</th>
              <th className={`${th} text-right`}>Chưa trả / chưa rõ</th><th className={th}></th>
            </tr></thead>
            <tbody>
              {shown.slice(at * PAGE, (at + 1) * PAGE).map((c) => {
                const n = c.accounts.reduce((a, x) => a + x.open_n, 0);
                return [
                  <tr key={c.id} className="border-b border-border/60 align-top">
                    <td className={td}>{c.name} {!c.active && <Badge tone="muted">Ngừng quản lý</Badge>}<div className="text-xs text-muted">{[c.phone, c.area].filter(Boolean).join(" · ") || "—"}</div></td>
                    <td className={`${td} text-muted`}>{c.address || "—"}{c.note && <div className="text-xs">{c.note}</div>}</td>
                    <td className={td}>{c.accounts.map((a) => (
                      <div key={a.id} className={`font-mono text-xs ${a.active ? "" : "text-muted line-through"}`} title={a.active ? undefined : "Ngừng dùng"}>{a.code}</div>
                    ))}{!c.accounts.length && <span className="text-muted">chưa có</span>}</td>
                    <td className={`${td} text-right tabular-nums`}>{n ? <>{vnd(c.accounts.reduce((a, x) => a + x.open_sum, 0))}<div className="text-xs text-muted">{n} hóa đơn</div></> : "—"}</td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      <button type="button" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)} className={small}>Lịch sử</button>{" "}
                      <button type="button" onClick={() => { setEdit(c); window.scrollTo({ top: 0, behavior: "smooth" }); }} className={small}>Sửa</button>
                    </td>
                  </tr>,
                  open === c.id && <tr key={`${c.id}h`} className="border-b border-border/60 bg-panel-2"><td colSpan={5} className="px-3 py-3"><History call={call} id={c.id} version={version} /></td></tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={at} count={shown.length} set={setPage} />
    </>
  );
}

type Was = { amount: number; pay_status: PayStatus; voided: boolean };
type Past = { id: string; code: string; year: number; month: number; seq: number; amount: number; kwh: number | null; pay_status: PayStatus; voided: boolean; changes: { at: string; old: Was; new: Was }[] };
const diff = (o: Was, n: Was) => [
  o.amount !== n.amount && `${vnd(o.amount)} → ${vnd(n.amount)}`,
  o.pay_status !== n.pay_status && `${PAY_STATUS[o.pay_status]} → ${PAY_STATUS[n.pay_status]}`,
  o.voided !== n.voided && (n.voided ? "bỏ khỏi danh sách" : "khôi phục"),
].filter(Boolean).join(", ");

function History({ call, id, version }: { call: Call; id: string; version: number }) {
  const args = useMemo(() => (version >= 0 ? { p_customer: id } : null), [id, version]);
  const { data, error } = useLoad<Past[]>(call, "bill_customer_history", args);
  if (error) return <p className="text-sm text-down">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Đang tải…</p>;
  if (!data.length) return <p className="text-sm text-muted">Khách này chưa có hóa đơn nào.</p>;
  return (
    <ul className="max-h-96 divide-y divide-border/60 overflow-y-auto text-sm">
      {data.map((b) => (
        <li key={b.id} className="py-1.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="w-28">{periodLabel(b)}</span><span className="font-mono text-xs text-muted">{b.code}</span>
            <span className={`tabular-nums ${b.voided ? "line-through" : ""}`}>{vnd(b.amount)}</span>{b.voided ? <Badge tone="warn">Đã bỏ</Badge> : <Status of={b.pay_status} />}
          </div>
          {b.changes.map((c) => <div key={c.at} className="text-xs text-muted">{when(c.at)}: {diff(c.old, c.new)}</div>)}
        </li>
      ))}
    </ul>
  );
}

function Editor({ of: c, close, save }: { of: Customer; close: () => void; save: (p: Record<string, unknown>) => Promise<boolean> }) {
  type Acc = { id: string | null; code: string; provider: string; active: boolean };
  const [accounts, setAccounts] = useState<Acc[]>(() => c.accounts.length
    ? c.accounts.map((a) => ({ id: a.id, code: a.code, provider: a.provider ?? "", active: a.active })) : [{ id: null, code: "", provider: "", active: true }]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (i: number, v: Partial<Acc>) => setAccounts((l) => l.map((a, j) => (j === i ? { ...a, ...v } : a)));
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? "").trim();
    const list = accounts.filter((a) => a.id || a.code.trim()).map((a) => ({ ...a, code: parseCode(a.code) }));
    if (list.some((a) => !a.code)) return setProblem("Mã điện chỉ gồm chữ và số, từ 4 đến 20 ký tự.");
    if (new Set(list.map((a) => a.code)).size < list.length) return setProblem("Một mã điện bị nhập hai lần.");
    setProblem("");
    setBusy(true);
    const ok = await save({ id: c.id, name: text("name"), phone: parsePhone(text("phone")), address: text("address"), area: text("area"), note: text("note"), active: f.get("active") === "on", accounts: list });
    setBusy(false);
    if (ok) close();
  };
  const label = "grid gap-1 text-xs text-muted";
  return (
    <Panel title={c.id ? `Sửa ${c.name}` : "Thêm khách hàng"} className="mb-4">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Tên khách hàng<input name="name" required maxLength={200} defaultValue={c.name} autoComplete="off" className={field} /></label>
        <label className={label}>Số điện thoại<input name="phone" maxLength={40} defaultValue={c.phone} autoComplete="off" className={field} /></label>
        <label className={label}>Địa chỉ<input name="address" maxLength={400} defaultValue={c.address} autoComplete="off" className={field} /></label>
        <label className={label}>Khu vực / nhóm<input name="area" maxLength={100} defaultValue={c.area} autoComplete="off" className={field} /></label>
        <label className={`${label} sm:col-span-2`}>Ghi chú<input name="note" maxLength={500} defaultValue={c.note} autoComplete="off" className={field} /></label>
        <fieldset className="grid gap-2 sm:col-span-2">
          <legend className="mb-1 text-xs text-muted">Mã điện</legend>
          {accounts.map((a, i) => (
            <div key={a.id ?? `n${i}`} className="flex flex-wrap items-center gap-2">
              <input aria-label={`Mã điện ${i + 1}`} value={a.code} onChange={(e) => set(i, { code: e.target.value })} placeholder="PE01000123456" className={`${field} w-48 font-mono`} />
              <select aria-label={`Đơn vị điện lực ${i + 1}`} value={a.provider} onChange={(e) => set(i, { provider: e.target.value })} className={field}>
                <option value="">Chưa rõ điện lực</option>{Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              {a.id && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={a.active} onChange={(e) => set(i, { active: e.target.checked })} /> Đang dùng</label>}
            </div>
          ))}
          <button type="button" onClick={() => setAccounts((l) => [...l, { id: null, code: "", provider: "", active: true }])} className={`${small} justify-self-start`}>Thêm mã điện</button>
        </fieldset>
        <label className={`flex items-center gap-1.5 text-sm ${c.id ? "" : "hidden"}`}><input name="active" type="checkbox" defaultChecked={c.active} /> Đang quản lý khách này</label>
        <div className="flex items-center gap-2 sm:col-span-2">
          <button disabled={busy} className={btn.primary}>Lưu</button><button type="button" onClick={close} className={btn.ghost}>Hủy</button>
          {problem && <span role="alert" className="text-sm text-down">{problem}</span>}
        </div>
      </form>
    </Panel>
  );
}
