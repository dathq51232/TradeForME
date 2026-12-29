"use client";
import { useEffect, useMemo, useState } from "react";
import { TIMEFRAMES, tfSeconds } from "@qt/shared/market";
import { phaseStrip, phaseSummary, type PhaseSegment, type PhaseSummary } from "@qt/core/phase";
import { STRUCTURE_STATS, structureLive, structureReliable, structureSummary, type StructureSummary } from "@qt/core/structure";
import { fetchBars } from "./feed";
import type { LiveBarStore } from "./live-bar";
import type { Bar } from "./price-chart";

// Structure and phase of the open symbol on every timeframe at once, in the reading under the watchlist:
//   - structure: the last swing low and high; a price under that low (a lower low) breaks the structure down, and is
//     shown the moment the live price crosses it, on every timeframe;
//   - the RSI's own structure beside it (its swing highs and lows, and their breaks), and whether a break came with
//     momentum (RSI past 70 / 30 its way);
//   - phase (the "Giai đoạn thị trường" indicator): up, down or sideways, for how long, and the level that ends it.
// The open timeframe reads the chart's own bars; the others are fetched and refreshed every minute, and all of them
// are checked against the live price each second.
// How much a break is worth is not guessed: the figures shown are STRUCTURE_STATS, measured on real candles. Breaks on
// timeframes that did no better than a coin there (1m-15m) are listed apart, without the blinking alert.

const BOARD_TFS = TIMEFRAMES.filter((t) => t.tf !== "1W");
const HIGHER = new Set(["1h", "4h", "1D"]);
const LIMIT = 400;
const ARROW = { "1": "▲", "-1": "▼", "0": "◆" } as const;
const TONE = { "1": "text-up", "-1": "text-down", "0": "text-warn" } as const;
/** A break this many bars old or less is still an alert. */
const FRESH = 3;

const fmt = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const when = (t: number, tf: string) => new Date(t * 1000).toLocaleString("vi-VN",
  tfSeconds(tf) >= 86400 ? { day: "2-digit", month: "2-digit" } : { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Bars of `symbol` on every board timeframe except `skip` (the chart's own), refreshed every minute. */
function useBoardBars(symbol: string, skip: string) {
  const [got, setGot] = useState<{ key: string; bars: Record<string, Bar[] | "error"> }>({ key: "", bars: {} });
  const key = `${symbol}:${skip}`;
  useEffect(() => {
    let alive = true;
    const run = () => BOARD_TFS.forEach(({ tf }) => {
      if (tf === skip) return;
      fetchBars(symbol, tf, LIMIT).then((r) => {
        if (!alive) return;
        // a failed refresh keeps the last good bars of that timeframe
        setGot((x) => {
          const cur = x.key === `${symbol}:${skip}` ? x.bars : {};
          const prev = cur[tf];
          return { key: `${symbol}:${skip}`, bars: { ...cur, [tf]: r.error ? (prev && prev !== "error" ? prev : "error") : r.bars } };
        });
      });
    });
    run();
    const t = setInterval(run, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [symbol, skip]);
  return got.key === key ? got.bars : {};
}

/** The live price of the open stream, read at most once a second (null before the first tick). */
function useLivePrice(live: LiveBarStore, key: string) {
  const [price, setPrice] = useState<{ key: string; v: number } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => { const s = live.get(); if (s.bar && s.key === key) setPrice({ key, v: s.bar.close }); };
    read();
    const off = live.subscribe(() => { if (!timer) timer = setTimeout(() => { timer = null; read(); }, 1000); });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [live, key]);
  return price && price.key === key ? price.v : null;
}

type Row = { tf: string; label: string; state: "loading" | "error" | "short" | "ok"; phase: PhaseSummary | null; st: StructureSummary | null;
  /** the break in force: made by the live price right now, or by a recent bar; strong: the RSI is past 70 / 30 its way */
  brk: { dir: 1 | -1; kind: "bos" | "choch"; level: number; now: boolean; ago: number; strong: boolean } | null;
  /** breaks on this timeframe followed through more often than a coin in the measurement */
  reliable: boolean };

const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;
const count = (n: number) => n.toLocaleString("vi-VN");
/** Measured follow-through of several timeframes together. */
function groupRate(tfs: string[]) {
  let hit = 0, n = 0;
  for (const t of tfs) { const x = STRUCTURE_STATS.byTf[t]; if (x) { hit += x.follow * x.n; n += x.n; } }
  return n ? hit / n : NaN;
}

export type BoardRead = {
  tf: string; label: string; state: "loading" | "error" | "ok" | "short"; phase: PhaseSummary | null; st: StructureSummary | null;
  /** its phases as they were known at the time, for the strip under a smaller chart */
  strip: PhaseSegment[];
  /** open time of the newest bar read (the forming candle), 0 before any */
  lastTime: number;
};
/**
 * Structure and phase of `symbol` on every board timeframe: the open timeframe from the chart's own bars, the others
 * fetched and refreshed every minute. Read once in the terminal, shown by the board and judged by the brief.
 */
export function useStructureRead(symbol: string, tf: string, bars: Bar[], depth: number): BoardRead[] {
  const fetched = useBoardBars(symbol, tf);
  return useMemo(() => BOARD_TFS.map(({ tf: t, label }): BoardRead => {
    const src = t === tf ? bars : fetched[t];
    if (src === undefined) return { tf: t, label, state: "loading", phase: null, st: null, strip: [], lastTime: 0 };
    if (src === "error") return { tf: t, label, state: "error", phase: null, st: null, strip: [], lastTime: 0 };
    const phase = phaseSummary(src), st = structureSummary(src, { depth });
    return { tf: t, label, state: phase || st?.breaks ? "ok" : "short", phase, st, strip: phaseStrip(src, tfSeconds(t)), lastTime: src.length ? src[src.length - 1].time : 0 };
  }), [bars, fetched, tf, depth]);
}

export function StructureBoard({ tf, read, live, liveKey, digits, onPick }: {
  tf: string; read: BoardRead[]; live: LiveBarStore; liveKey: string; digits: number; onPick: (tf: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const price = useLivePrice(live, liveKey);
  const rows: Row[] = useMemo(() => read.map((r) => {
    const hit = price != null ? structureLive(r.st, price) : null;
    const last = r.st?.last;
    const brk = hit ? { dir: hit.dir, kind: hit.kind, level: hit.level, strong: hit.strong, now: true, ago: 0 }
      : last && last.ago <= FRESH ? { dir: last.dir, kind: last.kind, level: last.level, strong: last.rsi.strong, now: last.ago === 0, ago: last.ago } : null;
    return { ...r, brk, reliable: structureReliable(r.tf) };
  }), [read, price]);

  const ok = rows.filter((r) => r.state === "ok");
  const trendCount = (s: number) => ok.filter((r) => (r.st?.trend ?? 0) === s).length;
  const big = ok.filter((r) => HIGHER.has(r.tf) && r.phase);
  const bigState = big.length === HIGHER.size && big.every((r) => r.phase!.state === big[0].phase!.state) ? big[0].phase!.state : null;
  const alerts = rows.filter((r) => r.brk);
  const down = alerts.filter((r) => r.brk!.dir < 0), up = alerts.filter((r) => r.brk!.dir > 0);

  const S = STRUCTURE_STATS;
  const smallTfs = BOARD_TFS.filter((t) => !structureReliable(t.tf)), bigTfs = BOARD_TFS.filter((t) => structureReliable(t.tf) && !S.byTf[t.tf]?.few);
  const smallRate = groupRate(smallTfs.map((t) => t.tf)), bigRate = groupRate(bigTfs.map((t) => t.tf));
  const span = (l: typeof BOARD_TFS) => (l.length > 1 ? `${l[0].label}–${l[l.length - 1].label}` : l[0]?.label ?? "");
  const names = (l: Row[]) => l.map((r) => `${r.label}${r.brk!.strong ? " (RSI mạnh)" : ""}`).join(" · ");
  // breaks on the timeframes that beat a coin in the measurement are the alert; those on the small ones are listed
  // apart, dashed and still, as they failed as often as they held
  const alertLines = (list: Row[], dir: -1 | 1) => {
    const main = list.filter((r) => r.reliable), minor = list.filter((r) => !r.reliable);
    return (
      <>
        {main.length > 0 && (
          <p className={`rounded border px-1.5 py-0.5 font-medium ${dir < 0 ? "border-down/60 bg-down/15 text-down" : "border-up/60 bg-up/15 text-up"} ${main.some((r) => r.brk!.now) ? "animate-pulse" : ""}`}>
            {dir < 0 ? "▼ Gãy cấu trúc (đáy sau thấp hơn đáy trước)" : "▲ Phá cấu trúc lên (đỉnh sau cao hơn đỉnh trước)"}: {names(main)}
          </p>
        )}
        {minor.length > 0 && (
          <p className={`rounded border border-dashed px-1.5 py-0.5 ${dir < 0 ? "border-down/40 text-down" : "border-up/40 text-up"}`}
            title={`Đo thực tế: gãy/phá ở khung ${span(smallTfs)} chỉ đi tiếp ${pct(smallRate, 1)} số lần, không hơn tung đồng xu (${pct(S.coin, 1)}).`}>
            {dir < 0 ? "▽ Gãy ở khung nhỏ" : "△ Phá ở khung nhỏ"} <span className="text-muted">(hay gãy giả)</span>: {names(minor)}
          </p>
        )}
      </>
    );
  };

  return (
    // the watchlist column can be narrow: the words beside the arrows show only where there is room (hover for all)
    <div className="@container -mx-1 min-w-0 text-[11px]">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-2 rounded px-1 py-1 text-left hover:bg-panel-2"
        title="Cấu trúc của nến, cấu trúc của RSI và giai đoạn của mã đang mở trên mọi khung.">
        <span className="font-medium">Cấu trúc đa khung</span>
        <span className="text-muted">
          <span className="text-up">▲{trendCount(1)}</span> <span className="text-down">▼{trendCount(-1)}</span> <span className="text-warn">◆{trendCount(0)}</span> {open ? "▾" : "▸"}
        </span>
      </button>
      {(down.length > 0 || up.length > 0) && <div className="grid gap-1 px-1 pb-1">{alertLines(down, -1)}{alertLines(up, 1)}</div>}
      {open && (
        <div className="grid gap-1 px-1 pb-1">
          {bigState != null && (
            <p className={TONE[String(bigState) as keyof typeof TONE]}>Giai đoạn khung lớn (1H · 4H · 1D) cùng {bigState === 1 ? "Tăng" : bigState === -1 ? "Giảm" : "Sideway"}</p>
          )}
          <table className="w-full whitespace-nowrap">
            <thead>
              <tr className="text-left text-[10px] text-muted/80">
                <th className="font-normal">Khung</th><th className="font-normal" title="Cấu trúc của nến: hướng theo đỉnh/đáy bị phá gần nhất"><span className="hidden @xs:inline">Nến</span></th><th className="font-normal" title="Mức vừa gãy / phá, hoặc đáy (đỉnh) đang giữ">Mức</th>
                <th className="font-normal" title="RSI(14) và hướng cấu trúc của chính RSI (đỉnh/đáy RSI bị phá). “lệch”: ngược hướng cấu trúc nến. “mạnh”: RSI ≤ 30 khi gãy / ≥ 70 khi phá.">RSI</th>
                <th className="text-right font-normal">Giai đoạn</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const { st, phase: p, brk } = r;
                const sk = String(st?.trend ?? 0) as keyof typeof TONE;
                const pk = p ? (String(p.state) as keyof typeof TONE) : null;
                const rs = st?.rsi, rk = String(rs?.trend ?? 0) as keyof typeof TONE;
                const stat = S.byTf[r.tf];
                const tip = [
                  st?.low ? `Đáy đang giữ ${fmt(st.low.price, digits)} (${when(st.low.time, r.tf)}): giá xuống dưới là gãy cấu trúc` : null,
                  st?.high ? `Đỉnh đang giữ ${fmt(st.high.price, digits)} (${when(st.high.time, r.tf)}): giá lên trên là phá đỉnh` : null,
                  st?.last ? `Lần phá gần nhất: ${st.last.dir < 0 ? "gãy đáy" : "phá đỉnh"} ${fmt(st.last.level, digits)} lúc ${when(st.last.time, r.tf)}${st.last.kind === "choch" ? " (đổi chiều cấu trúc)" : ""}${Number.isFinite(st.last.rsi.value) ? `, RSI lúc đó ${st.last.rsi.value.toFixed(1)}${st.last.rsi.strong ? " (mạnh)" : ""}` : ""}` : null,
                  rs && Number.isFinite(rs.value) ? `RSI ${rs.value.toFixed(1)}, cấu trúc RSI: ${rs.label}${rs.last ? ` (${rs.last.dir < 0 ? "gãy đáy RSI" : "phá đỉnh RSI"} ${rs.last.level.toFixed(1)}, ${rs.last.ago} nến trước)` : ""}${rs.agree === false ? ": lệch với cấu trúc nến" : ""}` : null,
                  p ? `Giai đoạn: ${p.label} ${p.bars} nến, từ ${when(p.since, r.tf)}${p.stop != null ? `, dừng ${fmt(p.stop, digits)}` : p.boxLo != null && p.boxHi != null ? `, hộp ${fmt(p.boxLo, digits)}–${fmt(p.boxHi, digits)}` : ""}` : null,
                  stat ? `Đo thực tế khung ${r.label}: sau gãy/phá, giá đi tiếp ${pct(stat.follow, 1)} số lần (${count(stat.n)} lần đo${stat.few ? ", ít mẫu: đọc dè dặt" : ""}; tung đồng xu ${pct(S.coin, 1)})` : null,
                  `Bấm để mở khung ${r.label}`,
                ].filter(Boolean).join("\n");
                return (
                  <tr key={r.tf} onClick={() => onPick(r.tf)} title={tip}
                    className={`cursor-pointer hover:bg-panel-2 ${brk ? (brk.dir < 0 ? "bg-down/10" : "bg-up/10") : r.tf === tf ? "bg-accent/10" : ""}`}>
                    <td className="w-7 py-0.5 pr-1 font-medium">{r.label}</td>
                    {r.state !== "ok" ? (
                      <td colSpan={4} className="text-muted">{r.state === "loading" ? "đang tải…" : r.state === "error" ? "lỗi dữ liệu" : "chưa đủ nến"}</td>
                    ) : (
                      <>
                        <td className={`pr-1 ${TONE[sk]}`}>{ARROW[sk]}<span className="hidden @xs:inline"> {st?.label ?? "Chưa rõ"}</span></td>
                        <td className="pr-1 font-mono">
                          {brk ? (
                            <span className={brk.dir < 0 ? "text-down" : "text-up"}>
                              <span className="hidden @xs:inline">{brk.dir < 0 ? "gãy" : "phá"} </span>{fmt(brk.level, digits)}
                              <span className="ml-1 hidden rounded bg-warn/20 px-1 font-sans text-[10px] text-warn @xs:inline" title={brk.now ? "Giá đang ở bên kia mức này ngay lúc này" : `${brk.ago} nến trước`}>{brk.now ? "lúc này" : `${brk.ago}n`}</span>
                              {brk.kind === "choch" && <span className="ml-1 hidden font-sans text-[10px] text-warn @xs:inline" title="Đổi chiều cấu trúc: lần phá này ngược với hướng cấu trúc trước đó">đảo</span>}
                            </span>
                          ) : st?.low ? <span className="text-muted"><span className="hidden @xs:inline">đáy </span>{fmt(st.low.price, digits)}</span>
                            : st?.high ? <span className="text-muted"><span className="hidden @xs:inline">đỉnh </span>{fmt(st.high.price, digits)}</span> : <span className="text-muted">—</span>}
                        </td>
                        <td className={`pr-1 font-mono ${TONE[rk]}`}>
                          {rs && Number.isFinite(rs.value) ? (
                            <>
                              {ARROW[rk]}{rs.value.toFixed(0)}
                              {brk?.strong ? <span className="ml-1 hidden rounded bg-accent/20 px-1 font-sans text-[10px] text-accent @xs:inline">mạnh</span>
                                : rs.agree === false && <span className="ml-1 hidden font-sans text-[10px] text-muted @xs:inline">lệch</span>}
                            </>
                          ) : <span className="text-muted">—</span>}
                        </td>
                        <td className={`text-right ${pk ? TONE[pk] : "text-muted"}`}>{p && pk ? <><span className="hidden @xs:inline">{ARROW[pk]} </span>{p.label}<span className="hidden font-mono text-muted @3xs:inline"> {p.bars}n</span></> : "—"}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <details className="text-muted/80">
            <summary className="cursor-pointer select-none">
              Đo thực tế: gãy/phá ở khung {span(bigTfs)} đi tiếp {pct(bigRate)} · khung {span(smallTfs)} {pct(smallRate)} (≈ tung đồng xu)
            </summary>
            <div className="mt-1 grid gap-1">
              <p>Gãy: giá xuống dưới đáy gần nhất (đáy sau thấp hơn đáy trước), báo ngay theo giá đang chạy. “Đi tiếp”: sau khi gãy/phá, giá đi thêm 1,5 ATR theo hướng đó trước khi quay ngược 1,5 ATR; tung đồng xu được {pct(S.coin, 1)}.</p>
              <p>
                Đo ngày {S.measured.split("-").reverse().join("/")} trên {count(S.candles)} nến thật, {count(S.breaks)} lần gãy/phá (vàng, bạc, dầu WTI, Brent, BTC, ETH):{" "}
                {BOARD_TFS.filter((t) => S.byTf[t.tf]).map((t) => `${t.label} ${pct(S.byTf[t.tf].follow, 1)}${S.byTf[t.tf].few ? " (ít mẫu)" : ""}`).join(" · ")}.
              </p>
              <p>
                RSI: khi gãy với RSI ≤ 30 hoặc phá với RSI ≥ 70 (“mạnh”, khung {span(bigTfs)}), giá đi tiếp {pct(S.strong.follow, 1)} và lần phá kế tiếp cùng hướng {pct(S.strong.next, 1)}; không mạnh: {pct(S.plain.follow, 1)} và {pct(S.plain.next, 1)}.
                Hướng cấu trúc RSI (“lệch”) và phân kỳ RSI lúc gãy không giúp phân biệt gãy thật với gãy giả: lúc hơn lúc kém tuỳ cách đo.
              </p>
              <p>Chênh lệch chỉ vài điểm %: đây là thông tin về trạng thái thị trường, không phải tín hiệu vào lệnh.</p>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
