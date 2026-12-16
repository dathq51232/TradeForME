import { Suspense } from "react";
import { SYMBOLS } from "@qt/shared/market";
import { PageHeader } from "@/components/ui";
import { DailyStatsView } from "./stats-view";

// Daily statistics: the confluence checklist's history (2 conditions or more) and every hidden-divergence scalp trade,
// day by day, on every timeframe. Market data is public and all of it runs in the browser, like the backtest.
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
  return (
    <>
      <PageHeader title="Thống kê hằng ngày"
        sub="Lịch sử các lần hợp lưu từ 2 điều kiện trở lên và mọi lệnh scalp phân kỳ / hội tụ ẩn (Entry, SL, TP1–3, kết quả), theo từng ngày, trên tất cả các khung giờ. Đọc lại từng nến như lúc nó vừa đóng, không nhìn trước. Chỉ để tham khảo, không phải khuyến nghị." />
      <DailyStatsView initialSymbol={SYMBOLS[want] ? want : "XAUUSD"} />
    </>
  );
}
