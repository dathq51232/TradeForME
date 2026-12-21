"use client";
import { useState } from "react";
import { signIn } from "./actions";
import { CodeForm } from "./code-form";
import { Alert, Field, LockIcon, MailIcon, PasswordInput, ShieldIcon, Submit, inputCls } from "./parts";

/** "code": members. "email": the admin and the accounts from before codes. */
export type AuthMode = "code" | "email";

const COPY: Record<AuthMode, { title: string; sub: string }> = {
  code: { title: "Nhập mã truy cập", sub: "Mỗi thành viên dùng một mã riêng do quản trị viên cấp." },
  email: { title: "Đăng nhập quản trị", sub: "Dành cho quản trị viên và các tài khoản email đã có." },
};

export function AuthForm({ initialMode, error, info, next, email }: {
  initialMode: AuthMode; error?: string; info?: string; next: string; email: string;
}) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  // a message from the server belongs to the form it came from
  const msg = mode === initialMode ? { error, info } : {};

  return (
    <div className="qt-rise w-full max-w-md rounded-2xl border border-border bg-panel/80 p-7 shadow-2xl shadow-black/40 backdrop-blur sm:p-8">
      {/* mobile brand */}
      <div className="mb-6 flex items-center gap-2.5 lg:hidden">
        <span className="grid size-9 place-items-center rounded-lg bg-gradient-to-br from-up to-accent">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="#04130a" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 17 9 11 13 15 21 7" /><polyline points="15 7 21 7 21 13" /></svg>
        </span>
        <span className="font-bold">Quant Terminal <span className="text-up">Cloud</span></span>
      </div>

      <h1 className="text-2xl font-bold tracking-tight">{COPY[mode].title}</h1>
      <p className="mt-1.5 text-sm text-muted">{COPY[mode].sub}</p>

      {mode === "code" ? <CodeForm {...msg} next={next} /> : (
        <form action={signIn} className="mt-6 space-y-4">
          {msg.error && <Alert tone="down">{msg.error}</Alert>}
          {msg.info && <Alert tone="up">{msg.info}</Alert>}
          <input type="hidden" name="next" value={next} />
          <Field label="Email" icon={<MailIcon />}>
            <input name="email" type="email" required autoComplete="email" defaultValue={email} placeholder="ban@email.com" className={inputCls} />
          </Field>
          <Field label="Mật khẩu" icon={<LockIcon />}>
            <PasswordInput name="password" autoComplete="current-password" minLength={6} placeholder="••••••••" />
          </Field>
          <Submit>Đăng nhập</Submit>
        </form>
      )}

      <div className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><ShieldIcon /> Xác thực bởi Supabase</span>
        <button type="button" onClick={() => setMode(mode === "code" ? "email" : "code")} className="font-medium hover:text-foreground hover:underline">
          {mode === "code" ? "Đăng nhập quản trị" : "Dùng mã truy cập"}
        </button>
      </div>
    </div>
  );
}
