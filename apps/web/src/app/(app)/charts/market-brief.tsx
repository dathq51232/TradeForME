"use client";
import { useEffect, useMemo, useState } from "react";
import { SYMBOLS } from "@qt/shared/market";
import { trendSummary, type TrendSummary } from "@qt/core/trend";
import { PHASE_DEFAULTS, eventText, phaseSummary, type PhaseSummary } from "@qt/core/phase";
import { ema, rsiOf } from "@qt/core/indicators";
import { closeLevels } from "@qt/core/patterns";
import type { ElliottCount } from "@qt/core/elliott";
import type { ConfluenceItem } from "@qt/core/patterns";
import { ALONE_NOTE, SIGNAL_STATS, VERDICT_LABEL, conclusion, signalStat, signalVerdict, statText, verdictOf, type ActiveSignal, type JudgedSignal } from "@qt/core/signal-stats";
import { REPAINT_NOTE } from "./measured";

/** The Upthrust / Spring confluence checklist shown under the reading (built in terminal.tsx). */
export type BriefChecklist = { title: string; bias: number; items: ConfluenceItem[]; count: number; trendSrc: string; symbol?: string };

// The right-hand panel under the watchlist: a live reading of the open chart and the long-term trend board of the
// main markets (daily closes, EMA50 / EMA200, same rules as the alerts).
// The conclusion at the top is not a vote: it counts only the signals that are live now and whose kind did better
// than a coin on its own timeframe when measured on real candles (@qt/core/signal-stats). With none, it says there is
// no measured edge. Trend, EMA and RSI lines below it are context and decide nothing.
export const TREND_MARKETS = ["XAUUSD", "XAGUSD", "WTI", "BRENT", "BTCUSD"];
type Row = TrendSummary | null | "error";
type Line = { icon: string; text: string; tone: "up" | "down" | "side" | "muted" };

const TONE = { up: "text-up", down: "text-down", side: "text-warn", muted: "text-muted" } as const;
const ARROW = { up: "▲", down: "▼", side: "◆" } as const;
const fmt = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`);
const day = (t: number) => new Date(t * 1000).toLocaleDateString("vi-VN");

/** Daily trend of the board's markets and of the open symbol, read on closed days; refreshed every 30 minutes. */
function useTrendBoard(symbol: string) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const list = useMemo(() => [...new Set([...TREND_MARKETS, symbol])], [symbol]);
  useEffect(() => {
    let alive = true;
    const run = () => list.forEach((m) => {
      fetch(`/api/bars?symbol=${m}&tf=1D&limit=750`).then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((j: { bars: Bar[] }) => {
          // the last daily bar is still forming: the trend is read on closed days, like the alerts
          const closed = j.bars.filter((b) => b.time + 86400 <= Date.now() / 1000);
          if (alive) setRows((x) => ({ ...x, [m]: trendSummary(closed) }));
        })
        .catch(() => { if (alive) setRows((x) => ({ ...x, [m]: x[m] && x[m] !== "error" ? x[m] : "error" })); });
    });
    run();
    const t = setInterval(run, 30 * 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [list]);
  return rows;
}

/** Context of the open chart, one short line each: the long-term trend, the moving averages, the RSI, the Elliott count, the nearest levels. */
function buildBrief(bars: Bar[], digits: number, tfLabel: string, daily: Row | undefined, elliott: ElliottCount | null): Line[] {
  const out: Line[] = [];
  if (daily && daily !== "error") {
    out.push({
      icon: ARROW[daily.state], tone: daily.state,
      text: `Dài hạn: ${daily.label.toLowerCase()} từ ${day(daily.since)} · đóng cửa ${pct(daily.distPct)} so với EMA200 ngày`,
    });
  }
  if (bars.length < 60) return out;
  const close = bars.map((b) => b.close);
  const price = close[close.length - 1];
  const e20 = ema(close, 20), e50 = ema(close, 50);
  const f = e20[e20.length - 1], s = e50[e50.length - 1], s10 = e50[e50.length - 11];
  const slope = s10 ? ((s - s10) / s10) * 100 : 0;
  if (Number.isFinite(f) && Number.isFinite(s)) {
    const st = price > f && f > s ? "up" : price < f && f < s ? "down" : "side";
    out.push({
      icon: ARROW[st], tone: st,
      text: `Ngắn hạn ${tfLabel}: ${st === "up" ? "tăng, giá trên EMA20 > EMA50" : st === "down" ? "giảm, giá dưới EMA20 < EMA50" : "giằng co quanh EMA20/EMA50"} · EMA50 ${slope >= 0 ? "dốc lên" : "dốc xuống"} ${Math.abs(slope).toFixed(2)}%`,
    });
  }
  const r = rsiOf(close, 14);
  const rv = r[r.length - 1];
  if (Number.isFinite(rv)) {
    // a plain description, no "dễ hồi lên / dễ chững lại": that was never measured, and at structure breaks an RSI
    // past 30 / 70 went with the move more often than against it
    const [txt, tone] = rv >= 70 ? ["trên 70", "up"] as const
      : rv <= 30 ? ["dưới 30", "down"] as const
      : rv >= 55 ? ["trên 55", "up"] as const
      : rv <= 45 ? ["dưới 45", "down"] as const
      : ["quanh 50", "muted"] as const;
    out.push({ icon: "◎", tone, text: `RSI ${tfLabel} ${rv.toFixed(0)}: ${txt}` });
  }
  if (elliott) {
    const lean = elliott.stage === "w3" || elliott.stage === "w5" ? elliott.dir : elliott.stage === "A" || elliott.stage === "C" ? -elliott.dir : 0;
    out.push({
      icon: "〰", tone: lean > 0 ? "up" : lean < 0 ? "down" : "side",
      text: `Elliott: ${elliott.text}${elliott.target ? ` · ${elliott.target.label} ≈ ${fmt(elliott.target.price, digits)}` : ""}`,
    });
  }
  // nearest close-based key levels above and below the live price
  const lv = closeLevels(bars, { max: 10 });
  const above = lv.filter((l) => l.price > price).sort((a, b) => a.price - b.price)[0];
  const below = lv.filter((l) => l.price < price).sort((a, b) => b.price - a.price)[0];
  if (above || below) {
    const part = (l: typeof above, name: string) => (l ? `${name} ${fmt(l.price, digits)} (${pct(((l.price - price) / price) * 100)})` : "");
    out.push({ icon: "≡", tone: "muted", text: [part(above, "Kháng cự"), part(below, "Hỗ trợ")].filter(Boolean).join(" · ") });
  }
  return out;
}

export function MarketBrief({ symbol, tf, tfLabel, bars, digits, elliott, quotes, checklist, measured, onPick }: {
  symbol: string; tf: string; tfLabel: string; bars: Bar[]; digits: number; elliott: ElliottCount | null; checklist?: BriefChecklist | null;
  /** the signals live now (terminal.tsx: activeSignals), judged here by their measured track record */
  measured: ActiveSignal[];
  quotes: Record<string, { price: number; changePct: number } | null | undefined>; onPick: (symbol: string) => void;
}) {
  const rows = useTrendBoard(symbol);
  const lines = useMemo(() => buildBrief(bars, digits, tfLabel, rows[symbol], elliott), [bars, digits, tfLabel, rows, symbol, elliott]);
  const verdict = useMemo(() => conclusion(measured), [measured]);
  const last = bars[bars.length - 1];

  return (
    <div className="grid gap-3 border-t border-border px-3 py-2 text-xs wl-collapsed:hidden">
      <section className="grid gap-1.5">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-up opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-up" /></span>
          <span className="font-medium text-foreground">Nhận định realtime · {symbol} {tfLabel}</span>
        </div>
        <ConclusionCard c={verdict} price={last ? fmt(last.close, digits) : ""} />
        {lines.length ? (
          <>
            <div className="text-muted" title="Xu hướng dài hạn, đường trung bình, RSI, số đếm Elliott và mức giá gần nhất: để biết giá đang ở đâu. Đây là mô tả, không phải tín hiệu đã đo, nên không quyết định kết luận.">
              Bối cảnh <span className="text-muted/70">(không tính vào kết luận)</span>
            </div>
            <ul className="grid gap-1">
              {lines.map((l) => (
                <li key={l.text.slice(0, 12)} className="flex gap-1.5 leading-snug">
                  <span className={`w-3 shrink-0 text-center ${TONE[l.tone]}`}>{l.icon}</span>
                  <span className="text-foreground/90">{l.text}</span>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="text-muted">Đang đọc dữ liệu…</p>}
        <p className="text-muted/70">Tự động theo quy tắc, cập nhật theo từng giá. Chỉ để tham khảo, không phải khuyến nghị.</p>
      </section>

      <PhaseCard bars={bars} digits={digits} tf={tf} tfLabel={tfLabel} />

      {checklist && <ChecklistCard c={checklist} />}

      <section className="grid gap-1">
        <div className="flex items-baseline justify-between">
          <span className="font-medium text-foreground">Trend dài hạn</span>
          <span className="text-muted/70" title="Nến ngày đã đóng, EMA50 / EMA200">D1 · EMA50/200</span>
        </div>
        <ul className="grid">
          {TREND_MARKETS.map((m) => {
            const r = rows[m];
            const q = quotes[m];
            return (
              <li key={m}>
                <button onClick={() => onPick(m)}
                  title={r && r !== "error" ? `${r.label} từ ${day(r.since)} (${r.bars} phiên). Đóng cửa ${fmt(r.close, SYMBOLS[m].digits)}, EMA50 ${fmt(r.emaFast, SYMBOLS[m].digits)}, EMA200 ${fmt(r.emaSlow, SYMBOLS[m].digits)}, độ dốc EMA200 20 phiên ${pct(r.slopePct)}. 52 tuần: ${fmt(r.low52, SYMBOLS[m].digits)} – ${fmt(r.high52, SYMBOLS[m].digits)}` : undefined}
                  className={`flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-panel-2 ${m === symbol ? "bg-accent/10" : ""}`}>
                  <span className="w-14 font-medium">{m}</span>
                  {r === undefined ? <span className="text-muted">…</span>
                    : r === "error" || r === null ? <span className="text-muted">—</span>
                    : (
                      <span className={`flex-1 ${TONE[r.state]}`}>
                        {ARROW[r.state]} {r.state === "up" ? "Tăng" : r.state === "down" ? "Giảm" : "Ngang"}
                        <span className="ml-1 font-mono text-muted">{pct(r.distPct)}</span>
                      </span>
                    )}
                  {q && <span className={`font-mono ${q.changePct >= 0 ? "text-up" : "text-down"}`}>{q.changePct >= 0 ? "+" : ""}{q.changePct.toFixed(1)}%</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-muted/70">% cạnh trend: đóng cửa so với EMA200 ngày. Bấm một mã để mở biểu đồ.</p>
      </section>
    </div>
  );
}

const VERDICT_BOX = {
  up: "border-up/40 bg-up/10 text-up", down: "border-down/40 bg-down/10 text-down",
  mixed: "border-warn/40 bg-warn/10 text-warn", none: "border-border bg-panel-2 text-muted",
} as const;
const VERDICT_HEAD = { up: "▲ Nghiêng tăng · lợi thế nhỏ", down: "▼ Nghiêng giảm · lợi thế nhỏ", mixed: "◆ Trái chiều · chưa có lợi thế", none: "◆ Chưa có lợi thế đo được" } as const;

/**
 * The one conclusion: which way the live signals with a measured edge point, each with its own measured figures; the
 * other live signals, those whose edge stands alone among the neighbouring timeframes included, are listed under it
 * with what they scored. No measured edge is the normal state.
 */
function ConclusionCard({ c, price }: { c: ReturnType<typeof conclusion>; price: string }) {
  const item = (r: JudgedSignal) => (
    <li key={`${r.id}${r.tf}${r.text}`} className="flex gap-1.5 leading-snug">
      <span className={`w-3 shrink-0 text-center ${r.dir > 0 ? "text-up" : "text-down"}`}>{r.dir > 0 ? "▲" : "▼"}</span>
      <span><span className="text-foreground/90">{r.text}</span><span className="block text-muted">{r.stat}{r.repaints ? " · hay vẽ lại" : ""} → {VERDICT_LABEL[r.verdict]}</span></span>
    </li>
  );
  return (
    <div className="grid gap-1" aria-label="Kết luận theo số đo">
      <div className={`rounded border px-2 py-1 font-medium ${VERDICT_BOX[c.state]}`}
        title={`Chỉ tính những tín hiệu đang bật mà loại của nó, ở đúng khung của nó, từng hơn tung đồng xu khi đo trên ${SIGNAL_STATS.candles.toLocaleString("vi-VN")} nến thật (đo ngày ${SIGNAL_STATS.measured.split("-").reverse().join("/")}), và lợi thế đó không đứng lẻ: ít nhất một khung bên cạnh cũng có. Lợi thế đo được chỉ vài điểm phần trăm, chưa tính phí và spread.`}>
        {VERDICT_HEAD[c.state]}
        {price && <span className="float-right font-mono font-normal">{price}</span>}
      </div>
      {c.counted.length > 0 ? <ul className="grid gap-1">{c.counted.map(item)}</ul>
        : <p className="text-muted">Không tín hiệu nào đang bật có lợi thế đo được đủ tin ở khung của nó. Đây là trạng thái thường gặp nhất.</p>}
      {c.ignored.length > 0 && (
        <details className="text-muted">
          <summary className="cursor-pointer hover:text-foreground">{c.ignored.length} tín hiệu khác đang bật, không tính</summary>
          <ul className="mt-1 grid gap-1">{c.ignored.map(item)}</ul>
          {c.ignored.some((r) => r.repaints) && REPAINT_NOTE && <p className="mt-1 text-muted/70">{REPAINT_NOTE}</p>}
          {c.ignored.some((r) => r.verdict === "alone") && <p className="mt-1 text-muted/70">{ALONE_NOTE}</p>}
        </details>
      )}
      <a href="/stats#thanh-tich" className="text-[11px] text-accent hover:underline">Bảng thành tích đo thật của từng tín hiệu ›</a>
    </div>
  );
}

const when = (t: number) => new Date(t * 1000).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * The market phase of the open chart (the "Giai đoạn thị trường" indicator with its default settings): up, down or
 * sideways, since when, the level that would change it, and the last signal.
 */
function PhaseCard({ bars, digits, tf, tfLabel }: { bars: Bar[]; digits: number; tf: string; tfLabel: string }) {
  const p: PhaseSummary | null = useMemo(() => phaseSummary(bars), [bars]);
  if (!p) return null;
  const cell = signalStat("phase", tf), v = signalVerdict("phase", tf);
  const tone = p.state === 1 ? "up" : p.state === -1 ? "down" : "side";
  const buf = PHASE_DEFAULTS.breakAtr * p.atr;
  return (
    <section className="grid gap-1" aria-label="Giai đoạn thị trường">
      <div className="flex items-baseline justify-between">
        <span className="font-medium text-foreground">Giai đoạn thị trường</span>
        <span className="text-muted/70" title="Indicator Giai đoạn thị trường, thông số mặc định, gồm cả nến đang chạy">{tfLabel}</span>
      </div>
      <div className={`rounded border px-2 py-1 font-medium ${tone === "up" ? "border-up/40 bg-up/10 text-up" : tone === "down" ? "border-down/40 bg-down/10 text-down" : "border-warn/40 bg-warn/10 text-warn"}`}>
        {ARROW[tone]} {p.label} · {p.bars} nến <span className="font-normal text-muted">từ {when(p.since)}</span>
      </div>
      <ul className="grid gap-0.5 text-foreground/90">
        {p.state === 0 && p.boxHi != null && p.boxLo != null ? (
          <>
            <li>Hộp sideway {fmt(p.boxLo, digits)} – {fmt(p.boxHi, digits)}</li>
            <li><span className="text-up">Phá vỡ tăng</span> khi đóng cửa trên {fmt(p.boxHi + buf, digits)}, <span className="text-down">giảm</span> khi dưới {fmt(p.boxLo - buf, digits)}</li>
          </>
        ) : p.stop != null ? (
          <li>Hết sóng khi đóng cửa {p.state === 1 ? "dưới" : "trên"} <span className="font-mono">{fmt(p.stop, digits)}</span>
            <span className="text-muted"> ({(Math.abs(p.close - p.stop) / p.atr).toFixed(1)} ATR)</span></li>
        ) : null}
        {p.last && <li className="text-muted">Tín hiệu gần nhất: {eventText(p.last)} · {when(p.last.time)}</li>}
      </ul>
      <p className={v === "edge" ? "text-foreground/80" : "text-muted/70"} title={`Sau nến phá vỡ hộp, giá đi tiếp 1,5 ATR theo hướng phá trước khi quay lại 1,5 ATR: bao nhiêu lần, so với một lần vào ngẫu nhiên trên cùng dữ liệu${v === "alone" ? `\n${ALONE_NOTE}` : ""}`}>
        Đo thực tế phá vỡ hộp ở {tfLabel}: {statText(cell)} → {VERDICT_LABEL[v]}
      </p>
    </section>
  );
}

/** Confluence checklist, one condition per row: a tick or a cross, the condition, and what was read under it. */
function ChecklistCard({ c }: { c: BriefChecklist }) {
  const total = c.items.length, full = c.count === total;
  const side = c.bias < 0 ? "down" : "up";
  // what this many conditions were worth on this side, measured on real candles
  const cell = SIGNAL_STATS.confluence[c.bias < 0 ? "upthrust" : "spring"][String(c.count)] ?? null, v = verdictOf(cell);
  return (
    <section className="grid gap-1.5" aria-label="Checklist hợp lưu">
      <div className="flex items-baseline justify-between">
        <span className="font-medium text-foreground">☑ Checklist hợp lưu
          <a href={`/stats${c.symbol ? `?symbol=${c.symbol}` : ""}`} className="ml-2 text-[11px] font-normal text-accent hover:underline" title="Lịch sử hợp lưu và lệnh scalp theo từng ngày, mọi khung giờ">Lịch sử ›</a></span>
        <span className={`font-mono font-semibold ${full ? TONE[side] : c.count >= total - 1 ? "text-warn" : "text-muted"}`}>{c.count}/{total}</span>
      </div>
      <div className="flex gap-0.5" aria-hidden>
        {c.items.map((x) => <span key={x.id} className={`h-1 flex-1 rounded-full ${x.ok ? (side === "down" ? "bg-down" : "bg-up") : "bg-panel-2"}`} />)}
      </div>
      <span className="text-muted">{c.title}</span>
      <ul className="grid gap-1">
        {c.items.map((x) => (
          <li key={x.id} className="flex gap-1.5 leading-snug">
            <span className={`w-3 shrink-0 text-center font-semibold ${x.ok ? "text-up" : "text-muted/60"}`} aria-label={x.ok ? "đạt" : "chưa đạt"}>{x.ok ? "✓" : "✗"}</span>
            <span>
              <span className={x.ok ? "text-foreground" : "text-foreground/70"}>{x.id === "trend" ? `${x.label} (${c.trendSrc})` : x.label}</span>
              <span className="block text-muted">{x.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className={v === "edge" ? "text-foreground/80" : "text-muted/70"} title="Nến đảo chiều tại EMA chạm mục tiêu 2R trước điểm dừng: bao nhiêu lần, so với một lần vào ngẫu nhiên với cùng mục tiêu và điểm dừng">
        Đo thực tế phía {c.bias < 0 ? "bán" : "mua"} với {c.count}/{total} điều kiện: {statText(cell)} → {VERDICT_LABEL[v]}
      </p>
      <p className="text-muted/70">Chỉ để tham khảo, không phải khuyến nghị.</p>
    </section>
  );
}
