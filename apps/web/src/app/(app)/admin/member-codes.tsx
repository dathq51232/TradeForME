"use client";
import { useActionState, useState } from "react";
import { btn } from "@/components/ui";
import { createCodes, reissueCode, type IssuedCodes } from "./actions";

const NONE: IssuedCodes = { codes: [] };
const field = "rounded border border-border bg-background px-2 py-1 text-sm";

function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* select it by hand */ }
  };
  return <button type="button" onClick={copy} className={`${btn.ghost} shrink-0 whitespace-nowrap px-2 py-0.5 text-xs`}>{copied ? "Đã chép ✓" : label}</button>;
}

/** Codes just made. They exist nowhere else, so this stays until the admin makes others or leaves the page. */
function Issued({ codes }: { codes: IssuedCodes["codes"] }) {
  return (
    <div role="status" className="mt-3 rounded-md border border-up/40 bg-up/10 p-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span><b className="text-up">Chép ngay:</b> mã chỉ hiện một lần này, rời trang là không xem lại được.</span>
        {codes.length > 1 && <Copy text={codes.map((c) => `${c.member}\t${c.code}`).join("\n")} label={`Chép cả ${codes.length} mã`} />}
      </div>
      <ul className="mt-2 grid max-h-72 gap-1 overflow-y-auto">
        {codes.map((c) => (
          <li key={c.code} className="flex items-center gap-3 rounded bg-background px-2 py-1">
            <span className="w-16 shrink-0 font-mono text-xs text-muted">{c.member}</span>
            <code className="flex-1 select-all whitespace-nowrap font-mono text-sm tracking-wide">{c.code}</code>
            <Copy text={c.code} label="Chép mã" />
          </li>
        ))}
      </ul>
    </div>
  );
}

const Problem = ({ children }: { children: string }) => (
  <p role="alert" className="mt-2 max-w-prose rounded-md border border-down/40 bg-down/10 px-3 py-2 text-left text-sm text-down">{children}</p>
);

export function CreateCodes() {
  const [state, action, pending] = useActionState(createCodes, NONE);
  return (
    <div>
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-muted">Số mã
          <input name="count" type="number" min={1} max={50} required defaultValue={1} className={`${field} w-20`} />
        </label>
        <label className="grid gap-1 text-xs text-muted">Hạn dùng, tính từ hôm nay
          <select name="days" defaultValue="30" className={field}>
            <option value="7">7 ngày</option><option value="30">30 ngày</option><option value="90">90 ngày</option>
            <option value="180">180 ngày</option><option value="365">365 ngày</option><option value="0">Không giới hạn</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted">Số thiết bị mỗi mã
          <input name="maxDevices" type="number" min={1} max={20} required defaultValue={2} className={`${field} w-20`} />
        </label>
        <label className="grid min-w-52 flex-1 gap-1 text-xs text-muted">Ghi chú (chỉ bạn thấy)
          <input name="note" maxLength={120} placeholder="VD: nhóm Telegram A" autoComplete="off" className={field} />
        </label>
        <button disabled={pending} className={btn.primary}>{pending ? "Đang tạo…" : "Tạo mã"}</button>
      </form>
      {!pending && state.error && <Problem>{state.error}</Problem>}
      {!pending && state.codes.length > 0 && <Issued codes={state.codes} />}
    </div>
  );
}

/** A new code for a member whose code was lost or passed on; the old one stops working. */
export function ReissueCode({ user, label }: { user: string; label: string }) {
  const [state, action, pending] = useActionState(reissueCode, NONE);
  return (
    <div className="text-xs">
      <details>
        <summary className="cursor-pointer text-right text-muted hover:text-foreground">Cấp lại mã…</summary>
        <form action={action} className="mt-1 grid justify-items-end gap-1 text-right">
          <input type="hidden" name="user" value={user} />
          <span className="text-muted">Mã cũ của {label} hỏng ngay, mọi thiết bị<br />phải nhập mã mới. Dữ liệu giữ nguyên.</span>
          <button disabled={pending} className={`${btn.warn} px-2 py-0.5 text-xs`}>{pending ? "Đang đổi…" : "Cấp mã mới"}</button>
        </form>
      </details>
      {!pending && state.error && <Problem>{state.error}</Problem>}
      {!pending && state.codes.map((c) => (
        <div key={c.code} role="status" className="mt-1 grid justify-items-end gap-1 rounded-md border border-up/40 bg-up/10 p-2 text-right">
          <span><b className="text-up">Chép ngay,</b> chỉ hiện một lần:</span>
          <code className="select-all whitespace-nowrap rounded bg-background px-1.5 py-0.5 font-mono text-xs">{c.code}</code>
          <Copy text={c.code} label="Chép mã" />
        </div>
      ))}
    </div>
  );
}
