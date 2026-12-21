import type { ReactNode } from "react";
import { ago } from "@/lib/format";
import { Badge, Empty, Kpi, Notice, PageHeader, Panel, btn, td, th } from "@/components/ui";
import { memberLabel } from "@qt/shared/member-code";
import { deleteUser, setLocked, setRole } from "./actions";
import { MembersPanel, type MemberRow } from "./members-panel";

export type UserRow = {
  id: string; email: string; full_name: string | null; role: "admin" | "manager" | "user";
  created_at: string; last_sign_in_at: string | null; locked: boolean; telegram: boolean; mt5_accounts: number; radar_alerts: boolean;
};
export type AuditRow = { id: number; actor: string | null; action: string; target: string | null; detail: unknown; at: string };
const ROLE_LABEL = { admin: "Admin", manager: "Quản lý", user: "Người dùng" } as const;
const ROLE_TONE = { admin: "accent", manager: "warn", user: "muted" } as const;
const ACTION_LABEL: Record<string, string> = {
  "admin.set_role": "Đổi quyền", "admin.lock": "Khoá", "admin.unlock": "Mở khoá", "admin.delete_user": "Xoá tài khoản",
  "admin.member_create": "Tạo mã cho", "admin.member_reissue": "Cấp lại mã cho", "admin.member_extend": "Gia hạn", "admin.member_update": "Sửa thông tin",
};

/** The admin page's content: members with their codes, the email accounts with role / lock / delete forms, and the audit log. */
export function AdminView({ all: everyone, members, q, userId, log, now, msg, error }: {
  all: UserRow[]; members: MemberRow[]; q: string; userId: string; log: AuditRow[]; now: number; msg?: ReactNode; error?: ReactNode;
}) {
  // the RPC lists every account; members have their own table
  const memberIds = new Set(members.map((m) => m.id));
  const all = everyone.filter((u) => !memberIds.has(u.id));
  const users = q ? all.filter((u) => `${u.email} ${u.full_name ?? ""}`.toLowerCase().includes(q)) : all;
  const nameOf = new Map([...all.map((u) => [u.id, u.email] as const), ...members.map((m) => [m.id, memberLabel(m.no)] as const)]);
  const detailOf = (l: AuditRow) => l.detail as { email?: string; member?: string; from?: string; to?: string } | null;
  const soon = members.filter((m) => { const left = m.expires_at ? Date.parse(m.expires_at) - now : -1; return left > 0 && left < 7 * 86_400_000; }).length;
  return (
    <>
      <PageHeader title="Quản lý người dùng"
        sub="Cấp mã cho thành viên, gia hạn, khoá, cấp lại mã; đổi quyền và khoá các tài khoản email. Mọi thao tác được ghi vào nhật ký bên dưới." />
      {msg && <Notice tone="up">{msg}</Notice>}
      {error && <Notice tone="down">{error}</Notice>}

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Kpi label="Thành viên dùng mã" value={members.length} sub={`${members.filter((m) => m.devices > 0).length} đang đăng nhập`} />
        <Kpi label="Hết hạn trong 7 ngày tới" value={soon} tone={soon ? "warn" : undefined} />
        <Kpi label="Đang bị khoá" value={everyone.filter((u) => u.locked).length} tone={everyone.some((u) => u.locked) ? "warn" : undefined} />
        <Kpi label="Tài khoản email" value={all.length}
          sub={`${all.filter((u) => u.role === "admin").length} admin · ${all.filter((u) => u.role === "manager").length} quản lý · ${all.filter((u) => u.mt5_accounts > 0).length} có MT5`} />
      </div>

      <MembersPanel all={members} q={q} now={now} />

      <Panel title={`Tài khoản email (${users.length}${q ? ` / ${all.length}` : ""})`} className="mt-4">
        {users.length ? (
          <div className="-m-4 overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>Người dùng</th><th className={th}>Quyền</th><th className={th}>Trạng thái</th>
                  <th className={th}>Tham gia</th><th className={th}>Đăng nhập gần nhất</th><th className={`${th} text-right`}>MT5</th>
                  <th className={th}>Telegram / Radar</th><th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const self = u.id === userId;
                  return (
                    <tr key={u.id} className="border-b border-border/60 align-top">
                      <td className={td}>
                        <div>{u.email}{self && <span className="ml-1.5"><Badge tone="accent">bạn</Badge></span>}</div>
                        <div className="text-xs text-muted">{u.full_name ?? "—"}</div>
                      </td>
                      <td className={td}>
                        {self ? <Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge> : (
                          <form action={setRole} className="flex items-center gap-1">
                            <input type="hidden" name="user" value={u.id} /><input type="hidden" name="q" value={q} />
                            <select name="role" defaultValue={u.role} className="rounded border border-border bg-background px-1.5 py-0.5 text-xs">
                              {(["user", "manager", "admin"] as const).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                            </select>
                            <button className={`${btn.ghost} px-2 py-0.5 text-xs`}>Lưu</button>
                          </form>
                        )}
                      </td>
                      <td className={td}>{u.locked ? <Badge tone="down">Đã khoá</Badge> : <Badge tone="up">Hoạt động</Badge>}</td>
                      <td className={`${td} text-muted`}>{new Date(u.created_at).toLocaleDateString("vi-VN")}</td>
                      <td className={`${td} text-muted`}>{u.last_sign_in_at ? ago(u.last_sign_in_at, now) : "chưa đăng nhập"}</td>
                      <td className={`${td} text-right font-mono`}>{u.mt5_accounts}</td>
                      <td className={`${td} text-xs text-muted`}>{u.telegram ? "Telegram ✓" : "—"} · {u.radar_alerts ? "Radar ✓" : "—"}</td>
                      <td className={`${td} whitespace-nowrap`}>
                        {!self && (
                          <div className="flex flex-col items-end gap-1.5">
                            <form action={setLocked}>
                              <input type="hidden" name="user" value={u.id} /><input type="hidden" name="q" value={q} />
                              <input type="hidden" name="locked" value={u.locked ? "0" : "1"} />
                              <button className={`${u.locked ? btn.ghost : btn.warn} px-2 py-0.5 text-xs`}
                                title={u.locked ? "Cho phép đăng nhập lại" : "Chặn đăng nhập (phiên đang mở hết hạn trong tối đa 1 giờ)"}>
                                {u.locked ? "Mở khoá" : "Khoá"}
                              </button>
                            </form>
                            <details className="text-xs">
                              <summary className="cursor-pointer text-muted hover:text-down">Xoá…</summary>
                              <form action={deleteUser} className="mt-1 grid gap-1">
                                <input type="hidden" name="user" value={u.id} /><input type="hidden" name="q" value={q} />
                                <span className="text-muted">Gõ lại email để xoá vĩnh viễn<br />(cả tài khoản MT5, layout, cảnh báo):</span>
                                <input name="confirm" autoComplete="off" placeholder={u.email} className="w-56 rounded border border-down/50 bg-background px-1.5 py-0.5" />
                                <button className={`${btn.danger} px-2 py-0.5 text-xs`}>Xoá vĩnh viễn</button>
                              </form>
                            </details>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>{q ? `Không có ai khớp “${q}”.` : "Chưa có người dùng nào."}</Empty>}
        <p className="mt-3 text-xs text-muted">
          Bạn không thể tự hạ quyền, tự khoá hay tự xoá mình, nên luôn còn ít nhất một admin. Muốn khoá hoặc xoá một admin khác,
          hạ quyền người đó trước. Đăng ký tự do đã đóng: tài khoản email mới chỉ tạo được cho email có trong danh sách admin. Quản lý (manager) xem được dữ liệu copy trade của mọi người nhưng không vào được trang này.
        </p>
      </Panel>

      <Panel title="Nhật ký quản trị" className="mt-4">
        {log && log.length ? (
          <ul className="space-y-1 text-sm">
            {log.map((l) => (
              <li key={l.id} className="flex flex-wrap gap-x-2">
                <span className="text-muted">{ago(l.at, now)}</span>
                <span>{nameOf.get(String(l.actor)) ?? "admin"}</span>
                <span className="text-muted">{ACTION_LABEL[l.action] ?? l.action}</span>
                <span>{nameOf.get(String(l.target)) ?? detailOf(l)?.member ?? detailOf(l)?.email ?? l.target}</span>
                {l.action === "admin.set_role" && <span className="text-muted">({String(detailOf(l)?.from)} → {String(detailOf(l)?.to)})</span>}
              </li>
            ))}
          </ul>
        ) : <Empty>Chưa có thao tác nào.</Empty>}
      </Panel>
    </>
  );
}
