"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { NEW_PASSWORD, memberOf, safeNext } from "@/lib/member";
import { withMsg } from "@/lib/auth";

// Signing in with an email: the admin and the accounts from before codes. Members use code-form.tsx, and there is no
// sign-up (the database refuses it, see supabase/migrations/*_member_codes.sql).

/** Back to an email form of /login with a message. */
const back = (key: "error" | "info", msg: string, next: string, email = "", mode: "email" | "forgot" = "email") =>
  redirect(`/login?mode=${mode}&${key}=${encodeURIComponent(msg)}&next=${encodeURIComponent(next)}${email ? `&email=${encodeURIComponent(email)}` : ""}`);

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

/** Emails a link that signs in once and opens the page to set a new password. */
export async function requestReset(form: FormData) {
  const next = safeNext(form.get("next"), "/dashboard");
  const email = String(form.get("email") ?? "").trim();
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: await callbackUrl(NEW_PASSWORD) });
  if (error) {
    back("error", error.status === 429 ? "Vừa gửi nhiều email quá. Đợi một lúc (có thể tới 1 giờ) rồi thử lại."
      : `Không gửi được email: ${error.message}`, next, email, "forgot");
  }
  // the same words whether or not the address has an account, so the form does not tell which ones do
  back("info", "Nếu email này có tài khoản, liên kết đặt mật khẩu đã được gửi. Mở liên kết trong chính trình duyệt này; mỗi liên kết chỉ dùng được một lần. Không thấy email thì xem mục Thư rác.", next, email, "forgot");
}

/** Sets the password of the signed-in account (new-password/page.tsx). Returns what is wrong with it. */
export async function setPassword(_: string | null, form: FormData): Promise<string | null> {
  const password = String(form.get("password") ?? "");
  if (password.length < 8) return "Mật khẩu cần ít nhất 8 ký tự.";
  if (new TextEncoder().encode(password).length > 72) return "Mật khẩu quá dài (tối đa 72 ký tự không dấu).";
  if (password !== String(form.get("again") ?? "")) return "Hai ô mật khẩu chưa giống nhau.";

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) back("error", "Phiên đặt mật khẩu đã hết. Gửi lại liên kết mới.", "", "", "forgot");
  if (memberOf(data?.claims)) return "Tài khoản dùng mã không có mật khẩu.";   // a new one would make the code useless

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "same_password") return "Mật khẩu mới phải khác mật khẩu cũ.";
    if (error.code === "weak_password") return "Mật khẩu quá yếu. Dùng mật khẩu dài hơn, có cả chữ và số.";
    if (error.status === 429) return "Thử quá nhiều lần. Đợi vài phút rồi thử lại.";
    return `Không đổi được mật khẩu: ${error.message}`;
  }
  await supabase.auth.signOut({ scope: "others" });   // whoever was signed in with the old password is out
  redirect(withMsg("/dashboard", "msg", "Đã đặt mật khẩu mới."));
}
