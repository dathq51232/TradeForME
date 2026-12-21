"use client";
// The pieces the two sign-in forms share.
import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export const inputCls =
  "w-full rounded-xl border border-border bg-background py-3 pl-11 pr-11 text-sm text-foreground placeholder:text-muted/60 transition focus:border-up focus:outline-none focus:ring-4 focus:ring-up/15";

/** The box of a sign-in form: the brand on small screens (or always, where nothing beside it shows it), title, form. */
export function Card({ title, sub, brand = "lg:hidden", children }: { title: string; sub: string; brand?: string; children: ReactNode }) {
  return (
    <div className="qt-rise w-full max-w-md rounded-2xl border border-border bg-panel/80 p-7 shadow-2xl shadow-black/40 backdrop-blur sm:p-8">
      <div className={`mb-6 flex items-center gap-2.5 ${brand}`}>
        <span className="grid size-9 place-items-center rounded-lg bg-gradient-to-br from-up to-accent">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="#04130a" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 17 9 11 13 15 21 7" /><polyline points="15 7 21 7 21 13" /></svg>
        </span>
        <span className="font-bold">Quant Terminal <span className="text-up">Cloud</span></span>
      </div>
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-1.5 text-sm text-muted">{sub}</p>
      {children}
    </div>
  );
}

export function Field({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-foreground/85">{label}</span>
      <span className="relative block text-muted focus-within:text-up">
        <span aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2">{icon}</span>
        {children}
      </span>
    </label>
  );
}

export function PasswordInput({ name, autoComplete, minLength, placeholder }: {
  name: string; autoComplete: string; minLength?: number; placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <>
      <input name={name} type={show ? "text" : "password"} required minLength={minLength} autoComplete={autoComplete} placeholder={placeholder} className={inputCls} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted hover:bg-panel-2 hover:text-foreground">
        {show ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </>
  );
}

/** The submit button of a form with a server action. */
export function Submit({ children }: { children: ReactNode }) {
  return <SubmitButton pending={useFormStatus().pending}>{children}</SubmitButton>;
}

export function SubmitButton({ children, pending, disabled }: { children: ReactNode; pending: boolean; disabled?: boolean }) {
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className="relative w-full rounded-xl bg-gradient-to-br from-up to-[#00a676] py-3 text-sm font-bold text-[#04130a] shadow-lg shadow-up/25 transition hover:-translate-y-px hover:shadow-up/40 hover:brightness-105 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
    >
      <span className={pending ? "invisible" : ""}>{children}</span>
      {pending && (
        <span aria-label="Đang xử lý" className="absolute inset-0 m-auto size-5 animate-spin rounded-full border-[2.5px] border-[#04130a]/30 border-t-[#04130a]" />
      )}
    </button>
  );
}

export function Alert({ tone, children }: { tone: "up" | "down"; children: ReactNode }) {
  const cls = tone === "down" ? "border-down/40 bg-down/10 text-down" : "border-up/40 bg-up/10 text-up";
  return (
    <p role={tone === "down" ? "alert" : "status"} className={`flex gap-2 rounded-xl border px-3.5 py-2.5 text-sm ${cls}`}>
      <span aria-hidden>{tone === "down" ? "■" : "●"}</span>
      <span>{children}</span>
    </p>
  );
}

/* ---------- icons ---------- */

const ico = { viewBox: "0 0 24 24", className: "size-[18px]", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
export const MailIcon = () => <svg {...ico}><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></svg>;
export const LockIcon = () => <svg {...ico}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>;
export const KeyIcon = () => <svg {...ico}><circle cx="7.5" cy="15.5" r="4.5" /><path d="m10.7 12.3 9.3-9.3M16 7l3 3M13.5 9.5l2 2" /></svg>;
const EyeIcon = () => <svg {...ico}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>;
const EyeOffIcon = () => <svg {...ico}><path d="M17.9 17.9A10.1 10.1 0 0 1 12 20C5 20 1 12 1 12a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.2 3.2M1 1l22 22" /></svg>;
export const ShieldIcon = () => <svg {...ico} className="size-3.5 text-up"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>;
