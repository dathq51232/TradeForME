"use client";
import { useEffect, useMemo, useState } from "react";
import { SYMBOLS, tfSeconds } from "@qt/shared/market";
import { trendSummary, type TrendSummary } from "@qt/core/trend";
import { PHASE_DEFAULTS, eventText, phaseSummary, type PhaseSummary } from "@qt/core/phase";
import { ema, rsiOf } from "@qt/core/indicators";
import { closeLevels } from "@qt/core/patterns";
import type { ElliottCount } from "@qt/core/elliott";
import type { ConfluenceItem } from "@qt/core/patterns";
import { ALONE_NOTE, SIGNAL_STATS, VERDICT_LABEL, conclusion, signalStat, signalVerdict, statText, verdictOf, type ActiveSignal, type JudgedSignal } from "@qt/core/signal-stats";
import { structureLive } from "@qt/core/structure";
import { fetchBars } from "./feed";
import { REPAINT_NOTE } from "./measured";
import { BigTrendCard, type BigTrendState } from "./big-trend";
import { RsiBreakCard } from "./rsi-break-card";
import type { BoardRead } from "./structure-board";

/** The Upthrust / Spring confluence checklist shown under the reading (built in terminal.tsx). */
export type BriefChecklist = { title: string; bias: number; items: ConfluenceItem[]; count: number; trendSrc: string; symbol?: string };

// The right-hand panel under the watchlist: a live reading of the open symbol, laid out in tiers, the larger frame
// around the smaller one:
//   the conclusion       which way the measured signals point (not a vote: it counts only the signals that are live
//                        now and whose kind did better than a coin on its own timeframe, @qt/core/signal-stats);
//   tier 1, big frames   1D, 4H and 1H whatever timeframe is open: structure, phase, a fresh break, the daily trend
//                        (with the multi-timeframe layer on, its table of every timeframe instead of the three rows);
//     tier 2, open frame the open timeframe, inside tier 1: its phase, moving averages, RSI and the checklist;
//       tier 3, details  the Elliott count and the nearest levels.
// Tiers 1 to 3 are context: they say where price is and decide nothing. A signal from 1H up is always shown first
// and stronger than one from a smaller timeframe.
// The daily trend of every watchlist market sits on its watchlist row (TrendChip); the main markets that are not in
// the watchlist are listed at the bottom.
export const TREND_MARKETS = ["XAUUSD", "XAGUSD", "WTI", "BRENT", "BTCUSD"];
export type TrendRow = TrendSummary | null | "error";
type Row = TrendRow;
/** The big timeframes of tier 1, largest first. */
const BIG_TFS = ["1D", "4h", "1h"];
const isBig = (tf: string) => tfSeconds(tf) >= 3600;
/** A structure break this many bars old or less is still shown as fresh (as on the board over the chart). */
const FRESH = 3;
type Line = { icon: string; text: string; tone: "up" | "down" | "side" | "muted" };

const TONE = { up: "text-up", down: "text-down", side: "text-warn", muted: "text-muted" } as const;
const ARROW = { up: "▲", down: "▼", side: "◆" } as const;
const fmt = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`);
const day = (t: number) => new Date(t * 1000).toLocaleDateString("vi-VN");

/** Daily trend of `markets`, read on closed days; refreshed every 30 minutes. */
export function useTrendBoard(markets: string[]) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const key = markets.join(",");
  useEffect(() => {
    let alive = true;
    const list = key ? key.split(",") : [];
    const run = () => list.forEach((m) => {
      fetchBars(m, "1D", 750).then((r) => (r.error ? Promise.reject(new Error(r.error)) : r))
        .then((j) => {
          // the last daily bar is still forming: the trend is read on closed days, like the alerts
          const closed = j.bars.filter((b) => b.time + 86400 <= Date.now() / 1000);
          if (alive) setRows((x) => ({ ...x, [m]: trendSummary(closed) }));
        })
        .catch(() => { if (alive) setRows((x) => ({ ...x, [m]: x[m] && x[m] !== "error" ? x[m] : "error" })); });
    });
    run();
    const t = setInterval(run, 30 * 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [key]);
  return rows;
}

const trendTitle = (r: TrendSummary, d: number) =>
  `${r.label} từ ${day(r.since)} (${r.bars} phiên). Đóng cửa ${fmt(r.close, d)}, EMA50 ${fmt(r.emaFast, d)}, EMA200 ${fmt(r.emaSlow, d)} (${pct(r.distPct)} so với EMA200), độ dốc EMA200 20 phiên ${pct(r.slopePct)}. 52 tuần: ${fmt(r.low52, d)} – ${fmt(r.high52, d)}`;

/** A market's daily trend as a small tag on its watchlist row: ▼ D1, the figures on hover. */
export function TrendChip({ row, digits }: { row: TrendRow | undefined; digits: number }) {
  if (!row || row === "error") return null;
  return (
    <span title={`Trend dài hạn (nến ngày đã đóng, EMA50 / EMA200): ${trendTitle(row, digits)}`}
      className={`ml-1.5 rounded px-1 align-middle text-[10px] font-normal ${row.state === "up" ? "bg-up/15 text-up" : row.state === "down" ? "bg-down/15 text-down" : "bg-warn/15 text-warn"}`}>
      {ARROW[row.state]} D1
    </span>
  );
}

type Context = { /** tier 1: the daily EMA trend */ daily: Line | null; /** tier 2: the open timeframe */ open: Line[]; /** tier 3 */ detail: Line[] };
/** Context of the open chart by tier, one short line each: the daily trend; the moving averages and RSI of the open timeframe; the Elliott count and the nearest levels. */
function buildContext(bars: Bar[], digits: number, tfLabel: string, daily: Row | undefined, elliott: ElliottCount | null): Context {
  const out: Context = { daily: null, open: [], detail: [] };
  if (daily && daily !== "error") {
    out.daily = {
      icon: ARROW[daily.state], tone: daily.state,
      text: `EMA ngày: ${daily.label.toLowerCase()} từ ${day(daily.since)} · đóng cửa ${pct(daily.distPct)} so với EMA200`,
    };
  }
  if (bars.length < 60) return out;
  const close = bars.map((b) => b.close);
  const price = close[close.length - 1];
  const e20 = ema(close, 20), e50 = ema(close, 50);
  const f = e20[e20.length - 1], s = e50[e50.length - 1], s10 = e50[e50.length - 11];
  const slope = s10 ? ((s - s10) / s10) * 100 : 0;
  if (Number.isFinite(f) && Number.isFinite(s)) {
    const st = price > f && f > s ? "up" : price < f && f < s ? "down" : "side";
    out.open.push({
      icon: ARROW[st], tone: st,
      text: `EMA ${tfLabel}: ${st === "up" ? "tăng, giá trên EMA20 > EMA50" : st === "down" ? "giảm, giá dưới EMA20 < EMA50" : "giằng co quanh EMA20/EMA50"} · EMA50 ${slope >= 0 ? "dốc lên" : "dốc xuống"} ${Math.abs(slope).toFixed(2)}%`,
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
    out.open.push({ icon: "◎", tone, text: `RSI ${tfLabel} ${rv.toFixed(0)}: ${txt}` });
  }
  if (elliott) {
    const lean = elliott.stage === "w3" || elliott.stage === "w5" ? elliott.dir : elliott.stage === "A" || elliott.stage === "C" ? -elliott.dir : 0;
    out.detail.push({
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
    out.detail.push({ icon: "≡", tone: "muted", text: [part(above, "Kháng cự"), part(below, "Hỗ trợ")].filter(Boolean).join(" · ") });
  }
  return out;
}

const LineList = ({ lines, className = "" }: { lines: Line[]; className?: string }) => (
  <ul className={`grid gap-1 ${className}`}>
    {lines.map((l) => (
      <li key={l.text.slice(0, 12)} className="flex gap-1.5 leading-snug">
        <span className={`w-3 shrink-0 text-center ${TONE[l.tone]}`}>{l.icon}</span>
        <span>{l.text}</span>
      </li>
    ))}
  </ul>
);

type BigRow = BoardRead & { brk: { dir: 1 | -1; level: number; now: boolean; ago: number; strong: boolean } | null };
/** The big timeframes, largest first, each with a break of its structure that is fresh or happening at `price`. */
function bigRows(read: BoardRead[], price: number | null): BigRow[] {
  return BIG_TFS.flatMap((tf) => {
    const r = read.find((x) => x.tf === tf);
    if (!r) return [];
    const hit = price != null ? structureLive(r.st, price) : null;
    const last = r.st?.last;
    const brk = hit ? { dir: hit.dir, level: hit.level, now: true, ago: 0, strong: hit.strong }
      : last && last.ago <= FRESH ? { dir: last.dir, level: last.level, now: last.ago === 0, ago: last.ago, strong: last.rsi.strong } : null;
    return [{ ...r, brk }];
  });
}
/** Which way the structure of the big timeframes points together: a side needs two of them. */
function bigBias(rows: BigRow[]): { dir: 1 | -1 | 0; agree: number; known: number } {
  const t = rows.flatMap((r) => (r.state === "ok" && r.st ? [r.st.trend] : []));
  const up = t.filter((x) => x === 1).length, down = t.filter((x) => x === -1).length;
  return { dir: up >= 2 && up > down ? 1 : down >= 2 && down > up ? -1 : 0, agree: Math.max(up, down), known: t.length };
}

const FRAME = { "1": "border-up/50", "-1": "border-down/50", "0": "border-warn/50" } as const;
const DIR_TONE = { "1": "text-up", "-1": "text-down", "0": "text-warn" } as const;
const DIR_ARROW = { "1": "▲", "-1": "▼", "0": "◆" } as const;
const dirKey = (v: number) => String(v) as keyof typeof DIR_TONE;

/**
 * Tier 1: the big timeframes of the open symbol, whatever timeframe is open. One line says which way their structure
 * points together; each row gives a timeframe's structure, its phase, and a break of its structure that is fresh, in
 * the strongest type of the panel. What is read on the open timeframe (`children`) sits inside this frame.
 */
function BigFrame({ rows, bias, tf, digits, daily, onTf, board, children }: {
  rows: BigRow[]; bias: ReturnType<typeof bigBias>; tf: string; digits: number; daily: Line | null; onTf: (tf: string) => void;
  /** the table of every timeframe, in place of the rows of the big ones */ board?: React.ReactNode; children: React.ReactNode;
}) {
  const names = rows.map((r) => r.label).join(" · ");
  const side = bias.dir > 0 ? "tăng" : "giảm";
  const head = !bias.known ? "Đang đọc khung lớn…"
    : bias.dir === 0 ? "◆ Khung lớn trái chiều"
    : bias.agree === rows.length ? `${DIR_ARROW[dirKey(bias.dir)]} ${names} cùng ${side}`
    : `${DIR_ARROW[dirKey(bias.dir)]} Khung lớn nghiêng ${side} (${bias.agree}/${bias.known})`;
  return (
    <section aria-label="Khung lớn" className={`grid gap-1.5 rounded-md border bg-panel-2/40 p-2 ${bias.known ? FRAME[dirKey(bias.dir)] : "border-border"}`}>
      <div title="Hướng cấu trúc (theo đỉnh / đáy bị phá gần nhất) và giai đoạn của các khung lớn: bối cảnh, không tính vào kết luận. Chỉ cú gãy / phá mới ở khung này mới là tín hiệu đã đo, và khi đó nó hiện ở phần kết luận.">
        <div className="text-[10px] uppercase tracking-wide text-muted">Cấu trúc khung lớn · bối cảnh</div>
        <div className={`text-[13px] font-semibold leading-snug ${bias.known ? DIR_TONE[dirKey(bias.dir)] : "text-muted"}`}>{head}</div>
      </div>
      {board || <ul className="grid gap-0.5">
        {rows.map((r) => {
          const sk = dirKey(r.st?.trend ?? 0), p = r.phase, pk = p ? dirKey(p.state) : null;
          return (
            <li key={r.tf}>
              <button onClick={() => onTf(r.tf)} title={`Bấm để mở khung ${r.label}`}
                className={`grid w-full grid-cols-[1.75rem_minmax(0,1fr)_auto] items-baseline gap-x-1 rounded px-1 py-0.5 text-left hover:bg-panel-2 ${r.tf === tf ? "bg-accent/15" : ""}`}>
                <span className="font-semibold text-foreground">{r.label}</span>
                {r.state !== "ok" ? <span className="col-span-2 text-muted">{r.state === "loading" ? "đang tải…" : r.state === "error" ? "lỗi dữ liệu" : "chưa đủ nến"}</span> : (
                  <>
                    <span className={`font-medium ${DIR_TONE[sk]}`}>{DIR_ARROW[sk]} {r.st?.label ?? "Chưa rõ"}</span>
                    <span className={pk ? DIR_TONE[pk] : "text-muted"}>{p && pk ? <>{p.label} <span className="font-mono text-muted">{p.bars}n</span></> : "—"}</span>
                    {r.brk && (
                      <span className={`col-span-3 mt-0.5 rounded px-1 py-0.5 font-medium ${r.brk.dir < 0 ? "bg-down/15 text-down" : "bg-up/15 text-up"} ${r.brk.now ? "animate-pulse" : ""}`}>
                        {r.brk.dir < 0 ? "▼ Gãy đáy" : "▲ Phá đỉnh"} <span className="font-mono">{fmt(r.brk.level, digits)}</span>
                        <span className="font-normal"> · {r.brk.now ? "lúc này" : `${r.brk.ago} nến trước`}{r.brk.strong ? " · RSI mạnh" : ""}</span>
                      </span>
                    )}
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>}
      {daily && <LineList lines={[daily]} className="text-foreground/90" />}
      {children}
    </section>
  );
}

export function MarketBrief({ symbol, tf, tfLabel, bars, digits, elliott, quotes, checklist, measured, bigOn, big, dropped, read, trend, watchlist, board, onPick, onTf }: {
  symbol: string; tf: string; tfLabel: string; bars: Bar[]; digits: number; elliott: ElliottCount | null; checklist?: BriefChecklist | null;
  /** the signals live now (terminal.tsx: activeSignals), judged here by their measured track record */
  measured: ActiveSignal[];
  /** the main-trend filter, its reading, and the live signals it left out of `measured` */ bigOn: boolean; big: BigTrendState; dropped: string[];
  /** structure and phase of the open symbol on every timeframe (terminal.tsx: useStructureRead) */
  read: BoardRead[];
  /** that reading as a table (StructureBoard), when the layer is on */ board?: React.ReactNode;
  /** daily trend by market (terminal.tsx: useTrendBoard), also shown on the watchlist rows */
  trend: Record<string, TrendRow>; watchlist: string[];
  quotes: Record<string, { price: number; changePct: number } | null | undefined>; onPick: (symbol: string) => void; onTf: (tf: string) => void;
}) {
  const ctx = useMemo(() => buildContext(bars, digits, tfLabel, trend[symbol], elliott), [bars, digits, tfLabel, trend, symbol, elliott]);
  const verdict = useMemo(() => conclusion(measured), [measured]);
  const last = bars[bars.length - 1];
  const rows = useMemo(() => bigRows(read, last ? last.close : null), [read, last]);
  const bias = bigBias(rows);
  // the open timeframe against the big ones: a description, never measured on its own
  const own = read.find((r) => r.tf === tf)?.st?.trend ?? 0;
  const rel = isBig(tf) ? "big" : bias.dir === 0 || own === 0 ? null : own === bias.dir ? "with" : "against";
  const others = TREND_MARKETS.filter((m) => !watchlist.includes(m));

  return (
    <div className="grid gap-3 border-t border-border px-3 py-2 text-xs wl-collapsed:hidden">
      <section className="grid gap-1.5">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-up opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-up" /></span>
          <span className="font-medium text-foreground">Nhận định realtime · {symbol}</span>
        </div>
        <BigTrendCard on={bigOn} trend={big} dropped={dropped} />
        <ConclusionCard c={verdict} price={last ? fmt(last.close, digits) : ""} />
      </section>

      <BigFrame rows={rows} bias={bias} tf={tf} digits={digits} daily={ctx.daily} onTf={onTf} board={board}>
        {/* tier 2, inside the big frame: the open timeframe */}
        <section aria-label="Khung đang mở" className="mt-1 grid gap-2 border-l-2 border-accent/50 pl-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="font-medium text-foreground">Khung đang mở · {tfLabel}</span>
            {rel === "big" ? <span className="rounded bg-accent/15 px-1 text-[10px] text-accent">khung lớn</span>
              : rel && (
                <span title={`Cấu trúc ${tfLabel} đang ${own > 0 ? "tăng" : "giảm"}, ${rel === "with" ? "cùng hướng" : "ngược hướng"} với các khung lớn. Đây là mô tả, chưa được đo riêng.`}
                  className={`rounded border px-1 text-[10px] ${rel === "with" ? "border-up/50 text-up" : "border-warn/60 text-warn"}`}>{rel === "with" ? "thuận khung lớn" : "ngược khung lớn"}</span>
              )}
          </div>
          <PhaseCard bars={bars} digits={digits} tf={tf} tfLabel={tfLabel} quiet={!isBig(tf)} />
          {ctx.open.length > 0 ? <LineList lines={ctx.open} className="text-foreground/90" /> : <p className="text-muted">Đang đọc dữ liệu…</p>}
          {checklist && <ChecklistCard c={checklist} />}
          {/* tier 3, inside the open frame: details */}
          {ctx.detail.length > 0 && (
            <section aria-label="Chi tiết" className="grid gap-1 border-l border-border pl-2 text-[11px]">
              <span className="text-muted/80">Chi tiết</span>
              <LineList lines={ctx.detail} className="text-muted" />
            </section>
          )}
        </section>
      </BigFrame>

      {/* on trial: shown with its record, kept out of the conclusion */}
      <RsiBreakCard symbol={symbol} tf={tf} digits={digits} onTf={onTf} trend={bigOn ? big : undefined} />

      {others.length > 0 && (
        <section className="grid gap-1">
          <div className="flex items-baseline justify-between">
            <span className="font-medium text-foreground">Trend dài hạn · ngoài watchlist</span>
            <span className="text-muted/70" title="Nến ngày đã đóng, EMA50 / EMA200">D1 · EMA50/200</span>
          </div>
          <ul className="grid">
            {others.map((m) => {
              const r = trend[m];
              const q = quotes[m];
              return (
                <li key={m}>
                  <button onClick={() => onPick(m)} title={r && r !== "error" ? trendTitle(r, SYMBOLS[m].digits) : undefined}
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
          <p className="text-muted/70">% cạnh trend: đóng cửa so với EMA200 ngày. Bấm một mã để mở biểu đồ. Trend của mã trong watchlist nằm ngay trên dòng của mã đó (nhãn D1).</p>
        </section>
      )}
      <p className="text-muted/70">Tự động theo quy tắc, cập nhật theo từng giá. Khung lớn, khung đang mở và chi tiết là bối cảnh, không tính vào kết luận. Chỉ để tham khảo, không phải khuyến nghị.</p>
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
  // a signal from 1H up comes first and in stronger type than one from a smaller timeframe
  const byTf = (a: JudgedSignal, b: JudgedSignal) => tfSeconds(b.tf) - tfSeconds(a.tf);
  const item = (r: JudgedSignal, k: number) => {
    const big = isBig(r.tf);
    return (
      // two signals of one kind on one timeframe (two wedges broken on 1H) read the same: the place tells them apart
      <li key={`${k}${r.id}${r.tf}`} className={`flex gap-1.5 leading-snug ${big ? "" : "text-[11px]"}`}>
        <span className={`w-3 shrink-0 text-center ${r.dir > 0 ? "text-up" : "text-down"}`}>{r.dir > 0 ? "▲" : "▼"}</span>
        <span>
          <span className={big ? "font-semibold text-foreground" : "text-foreground/75"}>{r.text}</span>
          {big && <span className="ml-1 rounded bg-accent/15 px-1 text-[10px] text-accent">khung lớn</span>}
          <span className="block text-muted">{r.stat}{r.repaints ? " · hay vẽ lại" : ""} → {VERDICT_LABEL[r.verdict]}</span>
        </span>
      </li>
    );
  };
  return (
    <div className="grid gap-1" aria-label="Kết luận theo số đo">
      <div className={`rounded border px-2 py-1 font-medium ${VERDICT_BOX[c.state]}`}
        title={`Chỉ tính những tín hiệu đang bật mà loại của nó, ở đúng khung của nó, từng hơn tung đồng xu khi đo trên ${SIGNAL_STATS.candles.toLocaleString("vi-VN")} nến thật (đo ngày ${SIGNAL_STATS.measured.split("-").reverse().join("/")}), và lợi thế đó không đứng lẻ: ít nhất một khung bên cạnh cũng có. Lợi thế đo được chỉ vài điểm phần trăm, chưa tính phí và spread.`}>
        {VERDICT_HEAD[c.state]}
        {price && <span className="float-right font-mono font-normal">{price}</span>}
      </div>
      {c.counted.length > 0 ? <ul className="grid gap-1">{c.counted.slice().sort(byTf).map(item)}</ul>
        : <p className="text-muted">Không tín hiệu nào đang bật có lợi thế đo được đủ tin ở khung của nó. Đây là trạng thái thường gặp nhất.</p>}
      {c.ignored.length > 0 && (
        <details className="text-muted">
          <summary className="cursor-pointer hover:text-foreground">{c.ignored.length} tín hiệu khác đang bật, không tính</summary>
          <ul className="mt-1 grid gap-1">{c.ignored.slice().sort(byTf).map(item)}</ul>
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
function PhaseCard({ bars, digits, tf, tfLabel, quiet }: { bars: Bar[]; digits: number; tf: string; tfLabel: string; /** a small timeframe: no filled band */ quiet: boolean }) {
  const p: PhaseSummary | null = useMemo(() => phaseSummary(bars), [bars]);
  if (!p) return null;
  const cell = signalStat("phase", tf), v = signalVerdict("phase", tf);
  const tone = p.state === 1 ? "up" : p.state === -1 ? "down" : "side";
  const buf = PHASE_DEFAULTS.breakAtr * p.atr;
  return (
    <section className="grid gap-1" aria-label="Giai đoạn thị trường">
      <span className="text-muted" title="Indicator Giai đoạn thị trường, thông số mặc định, gồm cả nến đang chạy">Giai đoạn thị trường {tfLabel}</span>
      <div className={`rounded border px-2 py-1 font-medium ${tone === "up" ? "border-up/40 text-up" : tone === "down" ? "border-down/40 text-down" : "border-warn/40 text-warn"} ${quiet ? "" : tone === "up" ? "bg-up/10" : tone === "down" ? "bg-down/10" : "bg-warn/10"}`}>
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
