// Edge Function member-codes: an admin makes codes, or gives a member a new one. See the migration *_member_codes.sql
// for the whole picture. Runs with the service role because only that may create a user or change a password; the
// caller is checked twice, here (a valid Supabase session) and in the database (that user is an admin).
import { codeLogin, memberLabel, newCode } from "./vendor/member-code.js";
import { HttpError, json, type Db } from "./ea.ts";

type AuthResult = { data: { user: { id: string } | null }; error: { message: string } | null };
export type AuthAdmin = {
  createUser(attrs: Record<string, unknown>): PromiseLike<AuthResult>;
  updateUserById(id: string, attrs: Record<string, unknown>): PromiseLike<AuthResult>;
};
export type MemberDeps = {
  db: Db;
  admin: AuthAdmin;
  /** the id of the user a session token belongs to, or null when the token is not valid */
  userOf(token: string): Promise<string | null>;
  now?: () => number;
};
export type IssuedCode = { user: string; member: string; code: string };

export const MAX_PER_CALL = 50;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function call<T>(db: Db, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  // these are written for the admin to read (see the migration)
  if (error) throw new HttpError(error.code === "42501" ? 403 : error.code === "22023" || error.code === "P0002" ? 400 : 500, "DB_ERROR", error.message);
  return data as T;
}
const int = (v: unknown, lo: number, hi: number, what: string) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new HttpError(400, "BAD_REQUEST", `${what} phải từ ${lo} đến ${hi}`);
  return v;
};

/**
 * POST { action: "create", count, days (null: no end), maxDevices, note } or { action: "reissue", user }.
 * Answers { codes: [{ user, member, code }] }: the only time a code is ever shown. When creating stops half way,
 * the codes made so far come back with `error`, since they work and would otherwise be lost.
 */
export async function memberCodes(req: Request, { db, admin, userOf, now = Date.now }: MemberDeps): Promise<Response> {
  if (req.method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED");
  const token = /^Bearer (\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const actor = token ? await userOf(token) : null;
  if (!actor) throw new HttpError(401, "NOT_SIGNED_IN", "Phiên đăng nhập đã hết hạn, hãy đăng nhập lại");
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") throw new HttpError(400, "BAD_JSON");

  if (body.action === "reissue") {
    const user = String(body.user ?? "");
    if (!UUID.test(user)) throw new HttpError(400, "BAD_REQUEST", "Thiếu thành viên");
    // refuses a user who is not a member, so this can never reset an email account
    const no = await call<number>(db, "member_reissue", { p_actor: actor, p_user: user });
    const code = newCode();
    const login = (await codeLogin(code))!;
    const { error } = await admin.updateUserById(user, { ...login, email_confirm: true });
    if (error) throw new HttpError(502, "AUTH_ERROR", `Chưa đổi được mã, mã cũ vẫn dùng được: ${error.message}`);
    return json(200, { codes: [{ user, member: memberLabel(no), code }] satisfies IssuedCode[] });
  }

  if (body.action !== "create") throw new HttpError(400, "BAD_REQUEST");
  const count = int(body.count, 1, MAX_PER_CALL, "Số lượng mã");
  const maxDevices = int(body.maxDevices, 1, 20, "Số thiết bị");
  const days = body.days == null ? null : int(body.days, 1, 3650, "Số ngày");
  const note = typeof body.note === "string" ? body.note : "";
  // whole seconds: the same moment in the table and in the token
  const exp = days == null ? null : Math.floor(now() / 1000) + days * 86_400;
  const codes: IssuedCode[] = [];
  for (let i = 0; i < count; i++) {
    try {
      const code = newCode();
      const login = (await codeLogin(code))!;
      const no = await call<number>(db, "member_reserve", {
        p_actor: actor, p_email: login.email, p_note: note, p_expires_at: exp == null ? null : new Date(exp * 1000).toISOString(), p_max_devices: maxDevices,
      });
      const { data, error } = await admin.createUser({ ...login, email_confirm: true, app_metadata: { member_no: no, member_exp: exp } });
      if (error || !data.user) throw new HttpError(502, "AUTH_ERROR", `Supabase Auth không tạo được tài khoản: ${error?.message ?? "không rõ lý do"}`);
      codes.push({ user: data.user.id, member: memberLabel(no), code });
    } catch (e) {
      if (!codes.length) throw e;
      console.error(e);
      return json(200, { codes, error: `Chỉ tạo được ${codes.length}/${count} mã: ${e instanceof HttpError ? e.message : "lỗi máy chủ"}` });
    }
  }
  return json(200, { codes });
}
