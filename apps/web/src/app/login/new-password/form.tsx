"use client";
import { useActionState } from "react";
import { setPassword } from "../actions";
import { Alert, Card, Field, LockIcon, PasswordInput, SubmitButton } from "../parts";

export function NewPasswordForm({ email }: { email: string }) {
  const [problem, action, pending] = useActionState(setPassword, null);
  return (
    <Card title="Đặt mật khẩu mới" sub={`Cho tài khoản ${email}`} brand="">
      <form action={action} className="mt-6 space-y-4">
        {problem && <Alert tone="down">{problem}</Alert>}
        {/* tells a password manager which account the new password is for */}
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
        <Field label="Mật khẩu mới" icon={<LockIcon />}>
          <PasswordInput name="password" autoComplete="new-password" minLength={8} placeholder="Ít nhất 8 ký tự" />
        </Field>
        <Field label="Nhập lại mật khẩu mới" icon={<LockIcon />}>
          <PasswordInput name="again" autoComplete="new-password" minLength={8} placeholder="••••••••" />
        </Field>
        <SubmitButton pending={pending}>Lưu mật khẩu</SubmitButton>
        <p className="text-center text-xs text-muted">Các thiết bị khác đang đăng nhập tài khoản này sẽ bị đăng xuất.</p>
      </form>
    </Card>
  );
}
