"use client";
import { THEME_KEY } from "@/lib/theme";

/**
 * Switches between the dark terminal theme and "Paper". The state lives on <html data-theme> (not in React), like the
 * folding panels, so server and client markup match; the labels show and hide with the paper: variant.
 */
export function ThemeToggle() {
  const toggle = () => {
    const html = document.documentElement, paper = html.getAttribute("data-theme") !== "paper";
    if (paper) html.setAttribute("data-theme", "paper"); else html.removeAttribute("data-theme");
    try { window.localStorage.setItem(THEME_KEY, paper ? "paper" : "dark"); } catch { /* storage blocked: this visit only */ }
  };
  return (
    <button type="button" onClick={toggle} title="Đổi giao diện: tối (terminal) / sáng (Paper). Màu nền biểu đồ chỉnh riêng trong 🎨 của biểu đồ."
      className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted hover:bg-panel-2 hover:text-foreground">
      <span className="paper:hidden">☀ Sáng</span><span className="hidden paper:inline">☾ Tối</span>
    </button>
  );
}
