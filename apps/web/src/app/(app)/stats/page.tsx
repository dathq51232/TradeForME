import { Suspense } from "react";
import { SYMBOLS } from "@qt/shared/market";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { DailyStatsView } from "./stats-view";
import { Scorecard } from "./scorecard";

// Daily statistics: the confluence checklist's history (2 conditions or more) and every hidden-divergence scalp trade,
// day by day, on every timeframe. Market data is public and all of it runs in the browser, like the backtest.
// Under it, the scorecard: what every signal scored when measured on real candles, and the live log of signals the
// server wrote down as they were emitted (signed-in users).
export default function StatsPage(props: PageProps<"/stats">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Đang tải…</p>}>
      <Stats searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Stats({ searchParams }: { searchParams: PageProps<"/stats">["searchParams"] }) {
  const sp = await searchParams;
  const want = typeof sp.symbol === "string" ? sp.symbol.toUpperCase() : "";
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  return (
    <>
      <PageHeader title="Thống kê hằng ngày"
        action={<a href="#thanh-tich" className="rounded-full border border-border px-4 py-1.5 text-sm hover:bg-panel-2">Bảng thành tích tín hiệu ↓</a>}
        sub="Lịch sử các lần hợp lưu từ 2 điều kiện trở lên và mọi lệnh scalp phân kỳ / hội tụ ẩn (Entry, SL, TP1–3, kết quả), theo từng ngày, trên tất cả các khung giờ. Đọc lại từng nến như lúc nó vừa đóng, không nhìn trước. Chỉ để tham khảo, không phải khuyến nghị." />
      <DailyStatsView initialSymbol={SYMBOLS[want] ? want : "XAUUSD"} />
      <div className="mt-6"><Scorecard signedIn={Boolean(claims?.claims?.sub)} /></div>
    </>
  );
}
