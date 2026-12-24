// Members: accounts that signed in with a code from an admin (supabase/migrations/*_member_codes.sql).
import { memberLabel } from "@qt/shared/member-code";

/** Pages built on MT5 accounts and copy trading, and the admin's (users, electricity bills): not for members. */
const NOT_FOR_MEMBERS = ["/dashboard", "/accounts", "/copy", "/admin", "/bills"];
export const MEMBER_HOME = "/charts";
/** Where the link of a "forgot password" email ends up. */
export const NEW_PASSWORD = "/login/new-password";
export const forMembers = (path: string) => !NOT_FOR_MEMBERS.some((p) => path === p || path.startsWith(p + "/"));

export type Member = { no: number; label: string; /** unix seconds, null: no end */ exp: number | null };

/** The member a verified token belongs to, or null for an email account. app_metadata is written by the server only. */
export function memberOf(claims: Record<string, unknown> | null | undefined): Member | null {
  const m = claims?.app_metadata as { member_no?: unknown; member_exp?: unknown } | undefined;
  const no = Number(m?.member_no);
  if (!m || !Number.isInteger(no) || no <= 0) return null;
  return { no, label: memberLabel(no), exp: typeof m.member_exp === "number" ? m.member_exp : null };
}

/** Whole days left, rounded up (0: over), or null when there is no end. `exp` in unix seconds, `now` in milliseconds. */
export const daysLeft = (exp: number | null, now: number) => (exp == null ? null : Math.max(0, Math.ceil((exp * 1000 - now) / 86_400_000)));

/** Where to go after signing in: a path of this site, never another host ("//x" and "/\x" both leave it). */
export const safeNext = (v: unknown, fallback: string) =>
  typeof v === "string" && /^\/(?![/\\])/.test(v) ? v : fallback;
