"use client";
import { useMemo, useState } from "react";
import { MAX_CODES, compare, splitCodes, type Answer, type KnownAccount, type LookupMode, type LookupResponse, type LookupRow } from "@qt/shared/bill-lookup";
import { PAY_STATUS, periodLabel } from "@qt/shared/bills";
import { Badge, Notice, Panel, btn, td, th } from "@/components/ui";
import type { Tone } from "@/lib/format";
import type { TabProps } from "./bills-app";
import { useLoad, vnd, when, type ImportResult } from "./data";
import { Copy, Status, field } from "./parts";

/** Asks the server for at most MAX_CODES codes. */
export type Lookup = (codes: string[]) => Promise<LookupResponse>;
export const lookupBills: Lookup = async (codes) => {
  const res = await fetch("/api/bills/lookup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codes }) });
  const body = (await res.json().catch(() => null)) as (LookupResponse & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? `Máy chủ trả lỗi ${res.status}`);
  return body;
};

const LIMIT = 200;
const STATE: Record<Answer["state"], { label: string; tone: Tone }> = {
  due: { label: PAY_STATUS.unpaid, tone: "down" }, paid: { label: PAY_STATUS.paid, tone: "up" }, none: { label: "Không thấy nợ", tone: "muted" },
  unsure: { label: "Kiểm tra lại mã", tone: "warn" }, failed: { label: "Chưa tra được", tone: "warn" }, setup: { label: "Chưa tra được", tone: "warn" },
};
const KIND: Record<LookupRow["kind"], string> = { new: "Hóa đơn mới", changed: "Cập nhật", same: "Không đổi", conflict: "Không lưu: tháng này đã có hóa đơn số khác" };
const NO_ROWS: LookupRow[] = [];

export function LookupTab({ call, version, run, lookup }: TabProps & { lookup: Lookup }) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string[]>([]);
  const [mode, setMode] = useState<LookupMode | "off" | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const { codes, bad } = useMemo(() => splitCodes(text), [text]);
  const args = useMemo(() => (asked.length && version >= 0 ? { p_codes: asked } : null), [asked, version]);
  const known = useLoad<KnownAccount[]>(call, "bill_lookup_known", args);
  const ready = !known.stale && !known.error;

  const search = async () => {
    setBusy(true); setProblem(""); setAnswers([]); setMode(null); setAsked(codes);
    try {
      for (let i = 0; i < codes.length; i += MAX_CODES) {
        const r = await lookup(codes.slice(i, i + MAX_CODES));
        setMode(r.mode);
        setAnswers((old) => [...old, ...r.answers]);
        if (r.mode === "off" || r.answers.some((a) => a.state === "setup")) break; // the rest would be refused the same way
      }
    } catch (e) { setProblem((e as Error).message); }
    setBusy(false);
  };

  const list = useMemo(() => {
    const held = new Map((known.data ?? []).map((k) => [k.code, k])), got = new Map(answers.map((a) => [a.code, a]));
    return asked.map((code) => { const a = got.get(code), k = held.get(code); return { code, a, k, rows: a ? compare(a, k) : NO_ROWS }; });
  }, [asked, answers, known.data]);
  const all = list.flatMap((x) => x.rows);
  const keep = all.filter((r) => r.kind !== "conflict");
  const due = answers.flatMap((a) => (a.state === "due" ? a.bills.map((b) => ({ code: a.code, amount: b.amount })) : []));
  const setup = answers.find((a) => a.state === "setup");
  const undone = keep.filter((r) => r.was?.pay_status === "paid" && r.data.status === "unpaid").length;
  const fake = mode === "sandbox";

  const save = async () => {
    setBusy(true);
    await run(() => call<ImportResult>("bill_lookup_save", { p_rows: keep.map((r) => r.data) }),
      (r) => `Đã lưu kết quả tra: ${r.new} hóa đơn mới, ${r.changed} cập nhật, ${r.same} không đổi, ${r.accounts_new} mã điện mới.`);
    setBusy(false);
  };

  return (
    <div className="grid grid-cols-1 gap-4">
      <Panel title="Tra theo mã khách hàng">
        <form onSubmit={(e) => { e.preventDefault(); if (!busy && codes.length && codes.length <= LIMIT) void search(); }}>
          <label className="grid gap-1 text-xs text-muted">Mã khách hàng điện lực, một hoặc nhiều mã
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="PB…" spellCheck={false} autoCapitalize="characters" className={`${field} font-mono`} />
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy || !codes.length || codes.length > LIMIT} className={btn.primary}>{busy ? "Đang tra…" : codes.length > 1 ? `Tra ${codes.length} mã` : "Tra mã"}</button>
            {busy && asked.length > MAX_CODES && <span className="text-sm text-muted">{answers.length}/{asked.length}</span>}
            {codes.length > LIMIT && <span className="text-sm text-down">Mỗi lần tra tối đa {LIMIT} mã.</span>}
            {bad.length > 0 && <span className="text-sm text-warn">Không phải mã điện, bỏ qua: {bad.slice(0, 5).join(", ")}{bad.length > 5 && ` và ${bad.length - 5} mục khác`}</span>}
          </div>
        </form>
      </Panel>

      {problem && <div role="alert"><Notice tone="down">{problem}</Notice></div>}
      {mode === "off" && <Notice tone="warn">Chưa nối AppotaPay nên chưa tra được số tiền mới. Bên dưới là số liệu đã lưu trong app.</Notice>}
      {fake && <Notice tone="warn">Đang ở chế độ thử nghiệm: tên và số tiền dưới đây là giả, không phải hóa đơn thật và không lưu được.</Notice>}
      {setup && <Notice tone="down">{setup.message}. Đã dừng tra.</Notice>}
      {known.error && <Notice tone="down">Không đọc được số liệu đã lưu: {known.error}</Notice>}

      {asked.length > 0 && (
        <Panel title="Kết quả">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b border-border"><tr>
                <th className={th}>Khách hàng</th><th className={th}>Mã điện</th><th className={th}>Kỳ</th><th className={`${th} text-right`}>Số tiền</th>
                <th className={th}>Điện lực báo</th><th className={th}>Đã lưu trong app</th>
              </tr></thead>
              <tbody>
                {list.map(({ code, a, k, rows }) => (rows.length ? rows : [null]).map((r, i) => {
                  const last = r ? r.was : k?.bills.find((b) => !b.voided);
                  return (
                    <tr key={`${code}-${i}`} className="border-b border-border/60 align-top">
                      <td className={td}>{k?.name || a?.name || "—"}{!k && a?.address && <div className="text-xs text-muted">{a.address}</div>}</td>
                      <td className={`${td} font-mono text-xs`}>{code}</td>
                      <td className={`${td} whitespace-nowrap`}>{r ? periodLabel(r.data) : "—"}</td>
                      <td className={`${td} text-right tabular-nums`}>{r ? vnd(r.data.amount) : "—"}</td>
                      <td className={td}>
                        {a ? <Badge tone={STATE[a.state].tone}>{STATE[a.state].label}</Badge> : <span className="text-muted">{busy ? "Đang tra…" : "Chưa tra"}</span>}
                        <div className="max-w-xs text-xs text-muted">
                          {a && !["due", "setup"].includes(a.state) && <div>{a.message}</div>}
                          {a?.state === "paid" && <div>{r ? "Số tiền lấy từ hóa đơn đã lưu gần nhất" : "Chưa biết số tiền: app chưa lưu hóa đơn nào của mã này"}</div>}
                          {a?.state === "due" && a.unread > 0 && i === 0 && <div className="text-warn">Còn {a.unread} hóa đơn không đọc được</div>}
                          {a?.other && !fake && i === 0 && <div className="text-warn">Điện lực trả về mã khác: {a.other}</div>}
                        </div>
                      </td>
                      <td className={td}>
                        {!ready ? "…" : last ? (
                          <><span className="tabular-nums">{periodLabel(last)} · {vnd(last.amount)}</span> <Status of={last.pay_status} />{last.status_at && <div className="text-xs text-muted">{when(last.status_at)}</div>}</>
                        ) : <span className="text-muted">Chưa có</span>}
                        {ready && r && !fake && <div className={`text-xs ${r.kind === "conflict" ? "text-warn" : "text-muted"}`}>{KIND[r.kind]}</div>}
                      </td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
          {ready && !fake && undone > 0 && <div className="mt-3"><Notice tone="warn">{undone} hóa đơn đang là “Đã thanh toán” sẽ đổi về “Chưa thanh toán”.</Notice></div>}
          {answers.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={save} disabled={busy || !ready || fake || !keep.length} className={btn.primary}>{fake ? "Không lưu dữ liệu thử" : `Lưu ${keep.length} hóa đơn`}</button>
              <Copy label="Chép mã + tiền" disabled={busy || !due.length} text={() => due.map((b) => `${b.code}\t${b.amount}`).join("\n")} />
              <span className="text-sm text-muted">Tổng chưa thanh toán: <b className="tabular-nums text-foreground">{vnd(due.reduce((s, b) => s + b.amount, 0))}</b> · {due.length} hóa đơn</span>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
