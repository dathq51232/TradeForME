import { memberLabel } from "@qt/shared/member-code";
import { ago } from "@/lib/format";
import { daysLeft } from "@/lib/member";
import { Badge, Empty, Panel, btn, td, th } from "@/components/ui";
import { deleteUser, extendMember, setLocked, updateMember } from "./actions";
import { CreateCodes, ReissueCode } from "./member-codes";

export type MemberRow = {
  id: string; no: number; note: string; created_at: string; code_at: string; expires_at: string | null; max_devices: number;
  devices: number; last_used_at: string | null; locked: boolean; telegram: boolean; radar_alerts: boolean;
};

const day = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
const field = "rounded border border-border bg-background px-1.5 py-0.5 text-xs";
const small = "whitespace-nowrap px-2 py-0.5 text-xs";

function State({ m, now }: { m: MemberRow; now: number }) {
  if (m.locked) return <Badge tone="down">Đã khoá</Badge>;
  if (m.expires_at && Date.parse(m.expires_at) <= now) return <Badge tone="down">Hết hạn</Badge>;
  if (!m.last_used_at) return <Badge tone="muted">Chưa dùng</Badge>;
  return <Badge tone="up">Hoạt động</Badge>;
}

/** Members who sign in with a code: making codes, and each member's note, end, devices and code. */
export function MembersPanel({ all, q, now }: { all: MemberRow[]; q: string; now: number }) {
  const members = q ? all.filter((m) => `${memberLabel(m.no)} ${m.note}`.toLowerCase().includes(q)) : all;
  return (
    <Panel title={`Thành viên dùng mã (${members.length}${q ? ` / ${all.length}` : ""})`} action={
      <form className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Tìm số, ghi chú hoặc email…" className="w-56 rounded border border-border bg-background px-2 py-1 text-sm" />
        <button className={btn.ghost}>Tìm</button>
      </form>
    }>
      <CreateCodes />
      {members.length ? (
        <div className="-mx-4 mt-4 overflow-x-auto border-t border-border">
          <table className="w-full min-w-[1040px] text-sm">
            <thead className="border-b border-border">
              <tr>
                <th className={th}>Thành viên</th><th className={th}>Trạng thái</th><th className={th}>Hạn dùng</th>
                <th className={th}>Dùng gần nhất</th><th className={th}>Ghi chú của bạn · số thiết bị</th><th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const left = daysLeft(m.expires_at ? Date.parse(m.expires_at) / 1000 : null, now);
                const hidden = <><input type="hidden" name="user" value={m.id} /><input type="hidden" name="q" value={q} /></>;
                return (
                  <tr key={m.id} className="border-b border-border/60 align-top">
                    <td className={td}>
                      <div className="font-mono font-medium">{memberLabel(m.no)}</div>
                      <div className="whitespace-nowrap text-xs text-muted">từ {day(m.created_at)}</div>
                    </td>
                    <td className={td}><State m={m} now={now} /></td>
                    <td className={td}>
                      <div className={left != null && left <= 7 ? "text-warn" : ""}>
                        {m.expires_at ? <>{day(m.expires_at)} <span className="text-xs text-muted">({left ? `còn ${left} ngày` : "đã hết"})</span></> : "Không giới hạn"}
                      </div>
                      <form action={extendMember} className="mt-1 flex items-center gap-1">
                        {hidden}
                        <select name="days" defaultValue="30" aria-label={`Gia hạn ${memberLabel(m.no)}`} className={field}>
                          <option value="7">+7 ngày</option><option value="30">+30 ngày</option><option value="90">+90 ngày</option>
                          <option value="180">+180 ngày</option><option value="365">+365 ngày</option><option value="0">Không giới hạn</option>
                        </select>
                        <button className={`${btn.ghost} ${small}`}>Gia hạn</button>
                      </form>
                    </td>
                    <td className={td}>
                      <div className="text-muted">{m.last_used_at ? ago(m.last_used_at, now) : "chưa dùng"}</div>
                      <div className="whitespace-nowrap text-xs text-muted">{m.devices}/{m.max_devices} thiết bị đang vào</div>
                      {(m.telegram || m.radar_alerts) && <div className="text-xs text-muted">{[m.telegram && "Telegram", m.radar_alerts && "Radar"].filter(Boolean).join(" · ")}</div>}
                    </td>
                    <td className={td}>
                      <form action={updateMember} className="flex items-center gap-1">
                        {hidden}
                        <input name="note" defaultValue={m.note} maxLength={120} placeholder="VD: nhóm Telegram A" aria-label={`Ghi chú ${memberLabel(m.no)}`} className={`${field} w-52`} />
                        <input name="maxDevices" type="number" min={1} max={20} required defaultValue={m.max_devices} aria-label={`Số thiết bị ${memberLabel(m.no)}`} className={`${field} w-14`} />
                        <button className={`${btn.ghost} ${small}`}>Lưu</button>
                      </form>
                    </td>
                    <td className={td}>
                      <div className="flex flex-col items-end gap-1.5">
                        <form action={setLocked}>
                          {hidden}
                          <input type="hidden" name="locked" value={m.locked ? "0" : "1"} />
                          <button className={`${m.locked ? btn.ghost : btn.warn} ${small}`}
                            title={m.locked ? "Mã dùng lại được" : "Mã không vào được nữa (phiên đang mở hết hạn trong tối đa 1 giờ)"}>
                            {m.locked ? "Mở khoá" : "Khoá"}
                          </button>
                        </form>
                        <ReissueCode user={m.id} label={memberLabel(m.no)} />
                        <details className="text-xs">
                          <summary className="cursor-pointer text-right text-muted hover:text-down">Xoá…</summary>
                          <form action={deleteUser} className="mt-1 grid gap-1">
                            {hidden}
                            <span className="text-muted">Gõ lại {memberLabel(m.no)} để xoá vĩnh viễn<br />(cả layout, hình vẽ, cảnh báo):</span>
                            <input name="confirm" autoComplete="off" placeholder={memberLabel(m.no)} className="w-44 rounded border border-down/50 bg-background px-1.5 py-0.5" />
                            <button className={`${btn.danger} ${small}`}>Xoá vĩnh viễn</button>
                          </form>
                        </details>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <div className="mt-4"><Empty>{q ? `Không có thành viên khớp “${q}”.` : "Chưa có thành viên nào. Tạo mã đầu tiên ở trên."}</Empty></div>}
      <p className="mt-3 text-xs text-muted">
        Thành viên chỉ nhập mã, không cho biết tên, email hay số điện thoại; ghi chú là của riêng bạn, họ không thấy. Quá số thiết bị thì
        thiết bị lâu không dùng nhất bị đăng xuất, trong tối đa khoảng 1 giờ. Thành viên không có Dashboard, Tài khoản MT5 và Copy Trading.
      </p>
    </Panel>
  );
}
