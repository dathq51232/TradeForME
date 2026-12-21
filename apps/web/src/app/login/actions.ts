"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/member";

// Signing in with an email: the admin and the accounts from before codes. Members use code-form.tsx, and there is no
// sign-up (the database refuses it, see supabase/migrations/*_member_codes.sql).

/** Back to the email form of /login with a message. */
const back = (key: "error" | "info", msg: string, next: string, email = "") =>
  redirect(`/login?mode=email&${key}=${encodeURIComponent(msg)}&next=${encodeURIComponent(next)}${email ? `&email=${encodeURIComponent(email)}` : ""}`);

const callbackUrl = async (next: string) => {
  const origin = (await headers()).get("origin") ?? "";
  return `${origin}/auth/callback?next=${encodeURIComponent(next)}`;
};

export async function signIn(form: FormData) {
  const next = safeNext(form.get("next"), "/dashboard");
  const email = String(form.get("email") ?? "").trim();
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password: String(form.get("password") ?? "") });
  if (error) {
    if (error.code === "email_not_confirmed") {
      // send the confirmation link again, to this site, rather than leave the user stuck
      await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: await callbackUrl(next) } });
      back("info", "Email chưa được xác nhận. Đã gửi lại email xác nhận: mở email và bấm vào liên kết, rồi đăng nhập.", next, email);
    }
    if (error.code === "invalid_credentials") back("error", "Email hoặc mật khẩu không đúng.", next, email);
    if (error.code === "user_banned") back("error", "Tài khoản này đã bị khoá.", next, email);
    if (error.status === 429) back("error", "Thử quá nhiều lần. Đợi vài phút rồi thử lại.", next, email);
    back("error", `Không đăng nhập được: ${error.message}`, next, email);
  }
  redirect(next);
}
