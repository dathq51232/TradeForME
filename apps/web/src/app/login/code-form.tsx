"use client";
import { useState, type FormEvent } from "react";
import { codeLogin, normalizeCode } from "@qt/shared/member-code";
import { createClient } from "@/lib/supabase/client";
import { MEMBER_HOME, safeNext } from "@/lib/member";
import { Alert, Field, KeyIcon, SubmitButton, inputCls } from "./parts";

const day = (iso: string) => new Date(iso).toLocaleDateString("vi-VN");

/** Signs in with a code; returns what to tell the user, or null when signed in. */
async function enter(text: string): Promise<string | null> {
  const login = await codeLogin(text);
  if (!login) return "Mã không đúng định dạng. Mã có dạng QT-XXXX-XXXX-XXXX-XXXX.";
  // From the browser rather than a server action: Supabase counts sign-in attempts per address, and through the
  // server every member would share one.
  const supabase = createClient();
  // signing in again on this browser replaces its session instead of counting as one more device
  await supabase.auth.signOut({ scope: "local" });
  const { error } = await supabase.auth.signInWithPassword(login);
  if (error) {
    if (error.code === "invalid_credentials") return "Mã không đúng, hoặc đã được thay bằng mã mới. Kiểm tra lại từng ký tự.";
    if (error.code === "user_banned") return "Mã này đã bị khoá. Liên hệ người cấp mã.";
    if (error.status === 429) return "Thử quá nhiều lần. Đợi vài phút rồi thử lại.";
    return `Không đăng nhập được: ${error.message}`;
  }
  const { data, error: failed } = await supabase.rpc("member_login");
  const state = (data as { state: string; expires_at: string | null }[] | null)?.[0];
  if (!failed && state?.state === "ok") return null;
  await supabase.auth.signOut({ scope: "local" });
  if (state?.state === "expired") return `Mã đã hết hạn${state.expires_at ? ` ngày ${day(state.expires_at)}` : ""}. Liên hệ người cấp mã để gia hạn.`;
  return "Máy chủ chưa xác nhận được mã. Thử lại sau ít phút.";
}

export function CodeForm({ error, info, next }: { error?: string; info?: string; next: string }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(error);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(undefined);
    const msg = await enter(code).catch(() => "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.");
    // a full page load, so the server sees the new session cookie
    if (msg == null) { window.location.assign(safeNext(next, MEMBER_HOME)); return; }
    setProblem(msg);
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="mt-6 space-y-4">
      {problem ? <Alert tone="down">{problem}</Alert> : info && <Alert tone="up">{info}</Alert>}
      <Field label="Mã truy cập" icon={<KeyIcon />}>
        <input
          name="code"
          required
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
          placeholder="QT-XXXX-XXXX-XXXX-XXXX"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          className={`${inputCls} pr-4 font-mono tracking-wider`}
        />
      </Field>
      <SubmitButton pending={busy} disabled={!normalizeCode(code)}>Vào ứng dụng</SubmitButton>
      <p className="text-center text-xs text-muted">
        Không cần email, tên hay số điện thoại. Giao dịch có rủi ro; nội dung trong ứng dụng không phải khuyến nghị đầu tư.
      </p>
    </form>
  );
}
