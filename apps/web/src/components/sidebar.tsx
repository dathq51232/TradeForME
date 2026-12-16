"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BriefcaseBusiness, CalendarDays, ChartCandlestick, ChartColumn, Copy, History, LayoutGrid, NotebookPen, Radar, ScrollText, Settings,
  ShieldCheck, Wallet, type LucideIcon,
} from "lucide-react";

// Design §3.1. Items without a page yet are listed, marked "sắp có", and not clickable.
// One SVG set (lucide), so the icons look the same on every system and stay recognisable when the menu is collapsed.
const NAV: { href: string; label: string; icon: LucideIcon; soon?: string }[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutGrid },
  { href: "/charts", label: "Biểu đồ", icon: ChartCandlestick },
  { href: "/backtest", label: "Backtest", icon: History },
  { href: "/stats", label: "Thống kê hằng ngày", icon: CalendarDays },
  { href: "/accounts", label: "Tài khoản MT5", icon: Wallet },
  { href: "/copy", label: "Copy Trading", icon: Copy },
  { href: "/radar", label: "Radar thị trường", icon: Radar },
  { href: "/positions", label: "Vị thế", icon: BriefcaseBusiness, soon: "sắp có" },
  { href: "/history", label: "Lệnh & lịch sử", icon: ScrollText, soon: "sắp có" },
  { href: "/risk", label: "Quản lý rủi ro", icon: ShieldCheck, soon: "sắp có" },
  { href: "/analytics", label: "Phân tích", icon: ChartColumn, soon: "sắp có" },
  { href: "/logs", label: "Nhật ký", icon: NotebookPen, soon: "sắp có" },
  { href: "/settings", label: "Cài đặt", icon: Settings, soon: "sắp có" },
];

/** Active-link state needs the URL, so it renders inside Suspense; the fallback is the same nav unhighlighted. */
export function Sidebar() {
  return <SidebarNav path={usePathname()} />;
}

export function SidebarNav({ path }: { path: string }) {
  return (
    <nav className="flex gap-1 overflow-x-auto p-2 md:flex-col md:overflow-visible menu-top:md:flex-row menu-top:md:overflow-x-auto">
      {NAV.map((n) => {
        const active = path === n.href || path.startsWith(n.href + "/");
        const base = "flex shrink-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm";
        if (n.soon) {
          return (
            <span key={n.href} className={`${base} cursor-not-allowed text-muted/60`} title={`${n.label} · chưa có`}>
              <n.icon aria-hidden className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span className="hidden lg:inline nav-collapsed:lg:hidden">{n.label}</span>
              <span className="ml-auto hidden rounded bg-panel-2 px-1 text-[0.65rem] lg:inline nav-collapsed:lg:hidden menu-top:lg:hidden!">{n.soon}</span>
            </span>
          );
        }
        return (
          <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} title={n.label}
            className={`${base} ${active ? "bg-accent/15 text-foreground" : "text-muted hover:bg-panel-2 hover:text-foreground"}`}>
            <n.icon aria-hidden className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="md:hidden lg:inline nav-collapsed:lg:hidden">{n.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
