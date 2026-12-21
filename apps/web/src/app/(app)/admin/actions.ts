"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser, withMsg } from "@/lib/auth";

// User management (RPCs in supabase/migrations/*_admin_users.sql). The database checks that the caller is an admin
// and refuses self-demotion, self-lock and self-delete; these only pass the form along and report back.
const back = (form: FormData) => {
  const q = String(form.get("q") ?? "").trim();
  return q ? `/admin?q=${encodeURIComponent(q)}` : "/admin";
};
const done = (form: FormData, error: { message: string } | null, ok: string) => {
  revalidatePath("/admin");
  redirect(withMsg(back(form), error ? "error" : "msg", error ? error.message : ok));
};

export async function setRole(form: FormData) {
  const { supabase } = await requireUser("/admin");
  const role = String(form.get("role"));
  const { error } = await supabase.rpc("admin_set_role", { p_user: String(form.get("user")), p_role: role });
  done(form, error, `Đã đổi quyền thành ${role}.`);
}

export async function setLocked(form: FormData) {
  const { supabase } = await requireUser("/admin");
  const locked = form.get("locked") === "1";
  const { error } = await supabase.rpc("admin_set_locked", { p_user: String(form.get("user")), p_locked: locked });
  done(form, error, locked
    ? "Đã khoá: người này không đăng nhập được nữa (phiên đang mở hết hạn trong tối đa 1 giờ)."
    : "Đã mở khoá: người này đăng nhập lại được.");
}

// ---------- members (supabase/migrations/*_member_codes.sql) ----------

export type IssuedCodes = { codes: { user: string; member: string; code: string }[]; error?: string };

/** Asks the Edge Function member-codes for codes. They are returned to the form, never put in an address or a log. */
async function issue(body: Record<string, unknown>): Promise<IssuedCodes> {
  const { supabase } = await requireUser("/admin");
  const { data, error } = await supabase.functions.invoke<IssuedCodes>("member-codes", { body });
  revalidatePath("/admin");
  if (!error) return { codes: data?.codes ?? [], error: data?.error };
  // a refusal by the function carries its reason in the response body
  const res = (error as { context?: unknown }).context;
  const told = res instanceof Response ? ((await res.json().catch(() => null)) as { message?: string } | null)?.message : undefined;
  return { codes: [], error: told || `Không gọi được máy chủ tạo mã (${error.message}).` };
}

export async function createCodes(_prev: IssuedCodes, form: FormData): Promise<IssuedCodes> {
  const days = Number(form.get("days"));
  return issue({
    action: "create", count: Number(form.get("count")), days: days || null, maxDevices: Number(form.get("maxDevices")),
    note: String(form.get("note") ?? ""),
  });
}

export async function reissueCode(_prev: IssuedCodes, form: FormData): Promise<IssuedCodes> {
  return issue({ action: "reissue", user: String(form.get("user")) });
}

export async function extendMember(form: FormData) {
  const { supabase } = await requireUser("/admin");
  const days = Number(form.get("days")) || null;
  const { data, error } = await supabase.rpc("admin_extend_member", { p_user: String(form.get("user")), p_days: days });
  done(form, error, data ? `Đã gia hạn tới ${new Date(String(data)).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}.` : "Đã bỏ hạn dùng.");
}

export async function updateMember(form: FormData) {
  const { supabase } = await requireUser("/admin");
  const { error } = await supabase.rpc("admin_update_member", {
    p_user: String(form.get("user")), p_note: String(form.get("note") ?? ""), p_max_devices: Number(form.get("maxDevices")),
  });
  done(form, error, "Đã lưu ghi chú và số thiết bị.");
}

export async function deleteUser(form: FormData) {
  const { supabase } = await requireUser("/admin");
  const { error } = await supabase.rpc("admin_delete_user", { p_user: String(form.get("user")), p_confirm_email: String(form.get("confirm") ?? "") });
  done(form, error, "Đã xoá tài khoản và toàn bộ dữ liệu của người này.");
}
