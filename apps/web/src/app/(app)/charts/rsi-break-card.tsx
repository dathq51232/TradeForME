"use client";
import { useEffect, useMemo, useState } from "react";
import { SYMBOLS, tfSeconds } from "@qt/shared/market";
import { RSI_BREAK_RULE, RSI_BREAK_STATS, RSI_BREAK_TFS, rsiBreakSignals, type RsiBreakSignal } from "@qt/core/rsi-break";
import type { BigTrendState } from "./big-trend";
import { fetchBars } from "./feed";

// "Phá trendline RSI thuận xu hướng" on 4H and 1D, whatever timeframe is open. On trial: it has a measured record,
// shown here for all markets and for the open one, but it was picked out of dozens of variants, so it is kept out of
// the conclusion above and sends no alert.

/** Enough history for the EMA200 to settle and for the trade before this one to have ended. */
const LIMIT = 1000;
/** A market with fewer measured trades than this says nothing about itself yet. */
const ENOUGH = 200;
const LABEL: Record<string, string> = { "4h": "4H", "1D": "1D" };

const fmt = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const rText = (v: number, d = 2) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d).replace(".", ",")}R`;
const when = (t: number, tf: string) => new Date(t * 1000).toLocaleString("vi-VN",
  tfSeconds(tf) >= 86400 ? { day: "2-digit", month: "2-digit" } : { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

type Got = Record<string, { closed: Bar[]; forming: Bar | null; source: string } | "error">;
/** The closed bars of `symbol` on the signal's timeframes and the bar forming on each, refreshed every minute. An open
 * trade is followed on these bars and not on the chart's live price: on 1D gold and oil come from another source
 * (COMEX / NYMEX futures) than on the open timeframe, and the gap between the two could pass for a touched stop. */
function useSignalBars(symbol: string): Got {
  const [got, setGot] = useState<{ symbol: string; bars: Got }>({ symbol: "", bars: {} });
  useEffect(() => {
    let alive = true;
    const run = () => RSI_BREAK_TFS.forEach((tf) => {
      fetchBars(symbol, tf, LIMIT).then((r) => {
        if (!alive) return;
        setGot((x) => {
          const cur = x.symbol === symbol ? x.bars : {}, prev = cur[tf];
          const last = r.bars[r.bars.length - 1], done = !last || last.time + tfSeconds(tf) <= Date.now() / 1000;
          // a failed refresh keeps the last good bars
          const next = r.error ? (prev ?? "error") : { closed: done ? r.bars : r.bars.slice(0, -1), forming: done ? null : last, source: r.source };
          return { symbol, bars: { ...cur, [tf]: next } };
        });
      });
    });
    run();
    const t = setInterval(run, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [symbol]);
  return got.symbol === symbol ? got.bars : {};
}

const ENDED = { tp: "chạm mục tiêu", sl: "chạm SL", time: "hết thời gian theo dõi" } as const;

function SignalRow({ tf, got, digits, open, onTf, trend }: { /** undefined: the filter is off */ trend: BigTrendState | undefined; tf: string; got: Got[string] | undefined; digits: number; open: boolean; onTf: (tf: string) => void }) {
  const read = useMemo(() => {
    if (!got || got === "error") return null;
    // only breaks on the side of the main trend; none while it is unknown
    const gate = trend === undefined ? undefined : trend && trend !== "error" ? trend.gate(tfSeconds(tf)) : () => 0;
    return { n: got.closed.length, last: rsiBreakSignals(got.closed, { gate }).at(-1) ?? null };
  }, [got, trend, tf]);
  let s: RsiBreakSignal | null = read?.last ?? null;
  const now = got && got !== "error" ? got.forming : null;
  if (s?.status === "open" && now) {
    // the bar forming now may already have reached a level; as in the measurement, the stop counts first
    if (s.dir > 0 ? now.low <= s.stop : now.high >= s.stop) s = { ...s, status: "sl", r: -1 };
    else if (s.dir > 0 ? now.high >= s.target : now.low <= s.target) s = { ...s, status: "tp", r: RSI_BREAK_RULE.tpR };
    else s = { ...s, r: (s.dir * (now.close - s.entry)) / Math.abs(s.entry - s.stop) };
  }
  const ago = s && read ? read.n - 1 - s.i : 0;
  const live = s?.status === "open";
  return (
    <button onClick={() => onTf(tf)} title={`Bấm để mở khung ${LABEL[tf]}`}
      className={`grid w-full grid-cols-[1.75rem_minmax(0,1fr)] gap-x-1 rounded px-1 py-1 text-left hover:bg-panel-2 ${live ? (s!.dir > 0 ? "bg-up/10" : "bg-down/10") : open ? "bg-accent/10" : ""}`}>
      <span className="font-semibold text-foreground">{LABEL[tf]}</span>
      {got === undefined ? <span className="text-muted">đang tải…</span>
        : !read ? <span className="text-muted">lỗi dữ liệu</span>
        : read.n <= RSI_BREAK_RULE.warmup ? <span className="text-muted">chưa đủ nến để đọc</span>
        : !s ? <span className="text-muted">Chưa có tín hiệu</span>
        : s.status === "open" ? (
          <span className="grid gap-0.5">
            <span className={`font-medium ${s.dir > 0 ? "text-up" : "text-down"}`}>
              {s.dir > 0 ? "▲ Mua" : "▼ Bán"} <span className="font-normal">· {ago === 0 ? "nến vừa đóng" : `${ago} nến trước`} · đang {rText(s.r, 1)}</span>
            </span>
            <span className="font-mono text-foreground/90">Vào {fmt(s.entry, digits)} · SL {fmt(s.stop, digits)} · TP {fmt(s.target, digits)}</span>
            <span className="text-muted">Trendline RSI {s.touches} lần chạm{ago > 1 ? " · đã qua lúc vào: vào bây giờ không còn là lệnh đã đo" : ""}</span>
          </span>
        ) : (
          <span className="text-muted">Chưa có tín hiệu mới · gần nhất: {s.dir > 0 ? "mua" : "bán"} {when(s.time, tf)}, {ENDED[s.status]} ({rText(s.r, 1)})</span>
        )}
    </button>
  );
}

export function RsiBreakCard({ symbol, tf, digits, onTf, trend }: { trend: BigTrendState | undefined; symbol: string; tf: string; digits: number; onTf: (tf: string) => void }) {
  const got = useSignalBars(symbol);
  const S = RSI_BREAK_STATS;
  // the record was measured on Binance prices
  const other = RSI_BREAK_TFS.filter((t) => { const g = got[t]; return g && g !== "error" && g.source.startsWith("Yahoo"); });
  return (
    <section aria-label="Phá trendline RSI" className="grid gap-1 rounded-md border border-dashed border-border bg-panel-2/40 p-2 text-[11px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-medium text-foreground">Phá trendline RSI thuận xu hướng</span>
        <span className="rounded border border-warn/60 px-1 text-[10px] text-warn" title="Có số đo tốt nhưng được chọn ra từ hàng chục cách thử, nên không tính vào kết luận và không gửi cảnh báo.">đang theo dõi</span>
      </div>
      {RSI_BREAK_TFS.map((t) => <SignalRow key={t} tf={t} got={got[t]} digits={digits} open={t === tf} onTf={onTf} trend={trend} />)}
      <details className="text-muted/80">
        <summary className="cursor-pointer select-none">
          Đo thật sau phí: {RSI_BREAK_TFS.map((t) => `${LABEL[t]} ${rText(S.byTf[t].r)}/lệnh`).join(" · ")}
        </summary>
        <div className="mt-1 grid gap-1">
          <p>Luật: RSI(14) đóng nến qua trendline của chính nó, giá cùng phía EMA200 (trên thì mua, dưới thì bán). Vào ở giá đóng nến đó, SL 1,5 ATR, mục tiêu 2R, mỗi lúc một lệnh.{trend !== undefined ? " Trên đây chỉ hiện lệnh thuận xu hướng chính H4 · D1 · W; số đo dưới đây là của mọi lệnh, kể cả lệnh đã bị lọc." : ""}</p>
          {RSI_BREAK_TFS.map((t) => {
            const x = S.byTf[t], m = x.markets[symbol];
            return (
              <p key={t}>
                <b className="font-medium text-foreground/90">{LABEL[t]}</b>: {x.n} lệnh, thắng {Math.round(x.win * 100)}%, trước 2024 {rText(x.before)}, từ 2024 {rText(x.after)}, lần sụt sâu nhất {x.drop}R.{" "}
                {!m?.n ? `Chưa đo được trên ${SYMBOLS[symbol]?.name ?? symbol}.` : `Riêng ${symbol}: ${m.n} lệnh${m.n >= 30 ? `, ${rText(m.r)}` : ""}${m.n < ENOUGH ? " (chưa đủ để kết luận)" : ""}.`}
              </p>
            );
          })}
          {other.length > 0 && <p className="text-warn">{other.map((t) => LABEL[t]).join(", ")} của mã này đọc từ giá Yahoo, khác nguồn đã đo (Binance): mức Vào / SL / TP có thể lệch với giá trên sàn của bạn.</p>}
          <p>Đo ngày {S.measured.split("-").reverse().join("/")}, dữ liệu từ {S.from.split("-").reverse().join("/")}, phần lớn là BTC và ETH; đã trừ spread và phí, chưa trừ phí qua đêm. Nhóm này được chọn ra sau khi thử hàng chục cách, nên thực tế có thể kém hơn số đo.</p>
        </div>
      </details>
    </section>
  );
}
