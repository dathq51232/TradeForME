"use client";
import { useState } from "react";
import { requestReset, signIn } from "./actions";
import { CodeForm } from "./code-form";
import { Alert, Card, Field, LockIcon, MailIcon, PasswordInput, ShieldIcon, Submit, inputCls } from "./parts";

/** "code": members. "email": the admin and the accounts from before codes. "forgot": a link to set a new password. */
export type AuthMode = "code" | "email" | "forgot";

const COPY: Record<AuthMode, { title: string; sub: string }> = {
  code: { title: "Nhập mã truy cập", sub: "Mỗi thành viên dùng một mã riêng do quản trị viên cấp." },
  email: { title: "Đăng nhập quản trị", sub: "Dành cho quản trị viên và các tài khoản email đã có." },
  forgot: { title: "Quên mật khẩu", sub: "Nhập email quản trị để nhận liên kết đặt mật khẩu mới." },
};

export function AuthForm({ initialMode, error, info, next, email: initialEmail }: {
  initialMode: AuthMode; error?: string; info?: string; next: string; email: string;
}) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState(initialEmail);   // kept when moving between the two email forms
  // a message from the server belongs to the form it came from
  const msg = mode === initialMode ? { error, info } : {};
  const forgot = mode === "forgot";

  return (
    <Card {...COPY[mode]}>
      {mode === "code" ? <CodeForm {...msg} next={next} /> : (
        <form key={mode} action={forgot ? requestReset : signIn} className="mt-6 space-y-4">
          {msg.error && <Alert tone="down">{msg.error}</Alert>}
          {msg.info && <Alert tone="up">{msg.info}</Alert>}
          <input type="hidden" name="next" value={next} />
          <Field label="Email" icon={<MailIcon />}>
            <input name="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ban@email.com" className={inputCls} />
          </Field>
          {!forgot && (
            <Field label="Mật khẩu" icon={<LockIcon />}>
              <PasswordInput name="password" autoComplete="current-password" minLength={6} placeholder="••••••••" />
            </Field>
          )}
          <Submit>{forgot ? "Gửi liên kết" : "Đăng nhập"}</Submit>
          <p className="text-center text-sm">
            <button type="button" onClick={() => setMode(forgot ? "email" : "forgot")} className="text-muted hover:text-foreground hover:underline">
              {forgot ? "Quay lại đăng nhập" : "Quên mật khẩu?"}
            </button>
          </p>
        </form>
      )}

      <div className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><ShieldIcon /> Xác thực bởi Supabase</span>
        <button type="button" onClick={() => setMode(mode === "code" ? "email" : "code")} className="font-medium hover:text-foreground hover:underline">
          {mode === "code" ? "Đăng nhập quản trị" : "Dùng mã truy cập"}
        </button>
      </div>
    </Card>
  );
}
