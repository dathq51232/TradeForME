"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { forMembers } from "@/lib/member";
import {
  BriefcaseBusiness, CalendarDays, ChartCandlestick, ChartColumn, Copy, History, LayoutGrid, NotebookPen, Radar, ScrollText, Settings,
  ShieldCheck, Wallet, Zap, type LucideIcon,
} from "lucide-react";

// Design §3.1. Items without a page yet are listed, marked "sắp có", and not clickable.
// One SVG set (lucide), so the icons look the same on every system and stay recognisable when the menu is collapsed.
// Each item has its own colour (icon, and a tinted tile behind it) so it is found at a glance, also collapsed.
// Mid-tone shades: readable on the dark and the light theme alike.
const NAV: { href: string; label: string; icon: LucideIcon; tone: string; soon?: string; admin?: true }[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutGrid, tone: "text-sky-500 bg-sky-500/15" },
  { href: "/charts", label: "Biểu đồ", icon: ChartCandlestick, tone: "text-emerald-500 bg-emerald-500/15" },
  { href: "/backtest", label: "Backtest", icon: History, tone: "text-violet-500 bg-violet-500/15" },
  { href: "/stats", label: "Thống kê hằng ngày", icon: CalendarDays, tone: "text-amber-500 bg-amber-500/15" },
  { href: "/accounts", label: "Tài khoản MT5", icon: Wallet, tone: "text-teal-500 bg-teal-500/15" },
  { href: "/copy", label: "Copy Trading", icon: Copy, tone: "text-blue-500 bg-blue-500/15" },
  { href: "/radar", label: "Radar thị trường", icon: Radar, tone: "text-rose-500 bg-rose-500/15" },
  { href: "/bills", label: "Hóa đơn điện", icon: Zap, tone: "text-yellow-500 bg-yellow-500/15", admin: true },
  { href: "/positions", label: "Vị thế", icon: BriefcaseBusiness, tone: "text-orange-500 bg-orange-500/15", soon: "sắp có" },
  { href: "/history", label: "Lệnh & lịch sử", icon: ScrollText, tone: "text-cyan-500 bg-cyan-500/15", soon: "sắp có" },
  { href: "/risk", label: "Quản lý rủi ro", icon: ShieldCheck, tone: "text-red-500 bg-red-500/15", soon: "sắp có" },
  { href: "/analytics", label: "Phân tích", icon: ChartColumn, tone: "text-indigo-500 bg-indigo-500/15", soon: "sắp có" },
  { href: "/logs", label: "Nhật ký", icon: NotebookPen, tone: "text-lime-500 bg-lime-500/15", soon: "sắp có" },
  { href: "/settings", label: "Cài đặt", icon: Settings, tone: "text-slate-400 bg-slate-400/15", soon: "sắp có" },
];

/** The item's icon on its tinted tile. */
function NavIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: string }) {
  return (
    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tone}`}>
      <Icon aria-hidden className="h-5 w-5" strokeWidth={2} />
    </span>
  );
}

/** Active-link state needs the URL, so it renders inside Suspense; the fallback is the same nav unhighlighted. */
export function Sidebar({ member, admin }: { member: boolean; admin: boolean }) {
  return <SidebarNav path={usePathname()} member={member} admin={admin} />;
}

/** `member`: a member's menu has only the pages open to members; null while that is not known yet, which keeps their places empty.
 *  `admin`: the items only an admin can open are listed for an admin alone. */
export function SidebarNav({ path, member, admin = false }: { path: string; member: boolean | null; admin?: boolean }) {
  return (
    <nav className="flex gap-1 overflow-x-auto p-2 md:flex-col md:overflow-visible menu-top:md:flex-row menu-top:md:overflow-x-auto">
      {NAV.map((n) => {
        const closed = !forMembers(n.href) || n.soon != null;
        if ((closed && member) || (n.admin && !admin)) return null;
        const active = path === n.href || path.startsWith(n.href + "/");
        const base = "flex shrink-0 items-center gap-2.5 rounded-md px-1.5 py-1 text-sm";
        if (n.soon) {
          return (
            <span key={n.href} className={`${base} ${member == null ? "invisible" : ""} cursor-not-allowed text-muted/60`} title={`${n.label} · chưa có`}>
              <span className="opacity-50"><NavIcon icon={n.icon} tone={n.tone} /></span>
              <span className="hidden lg:inline nav-collapsed:lg:hidden">{n.label}</span>
              <span className="ml-auto hidden rounded bg-panel-2 px-1 text-[0.65rem] lg:inline nav-collapsed:lg:hidden menu-top:lg:hidden!">{n.soon}</span>
            </span>
          );
        }
        return (
          <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} title={n.label}
            className={`${base} ${closed && member == null ? "invisible" : ""} ${active ? "bg-accent/15 text-foreground" : "text-muted hover:bg-panel-2 hover:text-foreground"}`}>
            <NavIcon icon={n.icon} tone={n.tone} />
            <span className="md:hidden lg:inline nav-collapsed:lg:hidden">{n.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
