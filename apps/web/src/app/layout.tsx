import type { Metadata } from "next";
import { Geist, Geist_Mono, Newsreader } from "next/font/google";
import "./globals.css";
import { PANEL_RESTORE_SCRIPT, SCREEN_RESTORE_SCRIPT } from "@/lib/panels";
import { THEME_RESTORE_SCRIPT } from "@/lib/theme";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin", "latin-ext"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// page titles and headline figures: an editorial serif at regular weight (Steep reference), with Vietnamese glyphs
const newsreader = Newsreader({ variable: "--font-newsreader", subsets: ["latin", "vietnamese"], weight: ["400"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "Quant Terminal Cloud",
  description: "Biểu đồ, tin tức tác động Vàng / BTC / Dầu và quản lý copy trade MT5.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the restore script below may add data-nav / data-wl / data-menu / data-wlpos / data-theme before React hydrates
    <html lang="vi" className={`${geistSans.variable} ${geistMono.variable} ${newsreader.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PANEL_RESTORE_SCRIPT + SCREEN_RESTORE_SCRIPT + THEME_RESTORE_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
