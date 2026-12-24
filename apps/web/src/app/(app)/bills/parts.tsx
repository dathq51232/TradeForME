"use client";
import { useState } from "react";
import { PAY_STATUS, type PayStatus } from "@qt/shared/bills";
import { Badge, btn } from "@/components/ui";

export const field = "rounded border border-border bg-background px-2 py-1 text-sm";
export const small = `${btn.ghost} shrink-0 whitespace-nowrap px-2.5 py-1 text-xs`;
const TONE = { paid: "up", unpaid: "down", unknown: "muted" } as const;
export const Status = ({ of }: { of: PayStatus }) => <Badge tone={TONE[of]}>{PAY_STATUS[of]}</Badge>;

export function Copy({ text, label, disabled }: { text: () => string; label: string; disabled?: boolean }) {
  const [state, setState] = useState<"" | "ok" | "no">("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); setState("ok"); } catch { setState("no"); }
    setTimeout(() => setState(""), 2000);
  };
  return <button type="button" onClick={copy} disabled={disabled} className={small}>{state === "ok" ? "Đã chép ✓" : state === "no" ? "Không chép được" : label}</button>;
}

export const PAGE = 100;
export function Pager({ page, count, set }: { page: number; count: number; set: (p: number) => void }) {
  if (count <= PAGE) return null;
  const last = Math.ceil(count / PAGE) - 1;
  return (
    <div className="mt-3 flex items-center justify-end gap-2 text-xs text-muted">
      <span>{page * PAGE + 1}–{Math.min(count, (page + 1) * PAGE)} trong {count}</span>
      <button type="button" disabled={page === 0} onClick={() => set(page - 1)} className={small}>Trước</button>
      <button type="button" disabled={page >= last} onClick={() => set(page + 1)} className={small}>Sau</button>
    </div>
  );
}
