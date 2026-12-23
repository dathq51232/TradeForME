"use client";
// The main trend of a symbol (H4 and D1 together, W not against: @qt/core/big-trend), which every signal in the
// terminal has to follow, and the line that says what it is.
import { useEffect, useMemo, useState } from "react";
import { BIG_FRAMES, BIG_TREND_STATS, bigTrend, type BigTrend, type BigTrendRead } from "@qt/core/big-trend";
import { tfSeconds } from "@qt/shared/market";
import { fetchBars } from "./feed";

/** null while loading; "error": a timeframe could not be read, so no signal can be judged. */
export type BigTrendState = BigTrend | "error" | null;

/** Read when a symbol opens and every minute after; a failed refresh keeps the last good reading. */
export function useBigTrend(symbol: string, on: boolean): BigTrendState {
  const [got, setGot] = useState<{ symbol: string; trend: BigTrend | "error" } | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const run = async () => {
      const at = Date.now() / 1000;   // a candle still forming when the bars were asked for is not a closed one
      const [h4, d1, w] = await Promise.all(BIG_FRAMES.map((f) => fetchBars(symbol, f.tf, f.bars)));
      if (!alive) return;
      const bad = h4.error || d1.error || w.error;
      setGot((x) => (bad ? (x?.symbol === symbol ? x : { symbol, trend: "error" })
        : { symbol, trend: bigTrend({ h4: h4.bars, d1: d1.bars, w: w.bars }, at) }));
    };
    run();
    const t = setInterval(run, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [symbol, on]);
  return on && got?.symbol === symbol ? got.trend : null;
}

/** The main trend at a bar of a `tf` chart. Off: undefined, nothing is filtered. Not read (yet): 0, no signal passes. */
export type Gate = ((time: number) => number) | undefined;
const NO_TREND = () => 0;
export function useGate(trend: BigTrendState, tf: string, on: boolean): Gate {
  return useMemo(() => (!on ? undefined : !trend || trend === "error" ? NO_TREND : trend.gate(tfSeconds(tf))), [trend, tf, on]);
}

const ARROW = (v: number) => (v > 0 ? "▲" : v < 0 ? "▼" : "◆");
const TONE = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-warn");
const r = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(3).replace(".", ",")}R`;

/** Why there is no main trend to follow. */
function whyNone({ h4, d1, w }: BigTrendRead) {
  if (!d1 || !h4) return `${[!h4 && "H4", !d1 && "D1"].filter(Boolean).join(" và ")} chưa rõ hướng`;
  if (h4 !== d1) return "H4 và D1 ngược nhau";
  return w === -d1 ? "W đang ngược H4 và D1" : "";
}

/** The main trend of the open symbol, what it lets through, and how many live signals it turned away. */
export function BigTrendCard({ on, trend, dropped }: { on: boolean; trend: BigTrendState; /** live signals left out */ dropped: string[] }) {
  const S = BIG_TREND_STATS;
  if (!on) return <p className="rounded border border-warn/40 bg-warn/10 px-2 py-1 text-warn">Bộ lọc xu hướng chính đang tắt: có cả tín hiệu ngược H4 / D1 / W.</p>;
  if (trend === null) return <p className="px-2 py-1 text-muted">Đang đọc xu hướng H4 · D1 · W…</p>;
  if (trend === "error") return <p className="rounded border border-warn/40 bg-warn/10 px-2 py-1 text-warn">Chưa đọc được xu hướng H4 · D1 · W, nên tạm ẩn mọi tín hiệu. Tự thử lại mỗi phút.</p>;
  const now = trend.now(60);
  return (
    <div aria-label="Xu hướng chính" className={`grid gap-1 rounded border px-2 py-1.5 ${now.dir > 0 ? "border-up/50 bg-up/10" : now.dir < 0 ? "border-down/50 bg-down/10" : "border-warn/50 bg-warn/10"}`}
      title={`H4 và D1: EMA50 so với EMA200 và giá so với EMA200. W: giá đóng cửa so với EMA50 tuần. Chỉ tính nến đã đóng.\nĐo trên ${S.all.n.toLocaleString("vi-VN")} tín hiệu: thuận ${r(S.with.r)}, ngược ${r(S.against.r)}, không rõ ${r(S.aside.r)} mỗi lệnh (chưa tính phí và spread).`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className={`text-[13px] font-semibold ${TONE(now.dir)}`}>
          {now.dir > 0 ? "▲ Xu hướng chính: TĂNG" : now.dir < 0 ? "▼ Xu hướng chính: GIẢM" : "◆ Xu hướng chính: chưa rõ"}
        </span>
        <span className="flex gap-1.5 font-medium">
          {BIG_FRAMES.map((f) => <span key={f.key} className={TONE(now[f.key])}>{f.label} {ARROW(now[f.key])}</span>)}
        </span>
      </div>
      <p className="text-foreground/90">{now.dir > 0 ? "Chỉ nhận tín hiệu mua." : now.dir < 0 ? "Chỉ nhận tín hiệu bán." : `Đứng ngoài, không nhận tín hiệu nào: ${whyNone(now)}.`}</p>
      {dropped.length > 0 && (
        <details className="text-muted">
          <summary className="cursor-pointer hover:text-foreground">Đã bỏ {dropped.length} tín hiệu {now.dir ? "ngược xu hướng" : "vì chưa rõ xu hướng"}</summary>
          <ul className="mt-0.5 grid gap-0.5">{dropped.map((t, k) => <li key={`${k}${t}`}>· {t}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
