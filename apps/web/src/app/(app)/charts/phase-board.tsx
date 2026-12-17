"use client";
import { useEffect, useMemo, useState } from "react";
import { TIMEFRAMES, tfSeconds } from "@qt/shared/market";
import { phaseSummary, type PhaseSummary } from "@qt/core/phase";
import { fetchBars } from "./feed";

// The market phase (the "Giai đoạn thị trường" indicator, default settings) of the open symbol on every timeframe at
// once: up, down or sideways, how long, the level that would change it, and a warning when a phase has just changed.
// The open timeframe reads the chart's own live bars; the others are fetched and refreshed every minute.

const BOARD_TFS = TIMEFRAMES.filter((t) => t.tf !== "1W");
const HIGHER = new Set(["1h", "4h", "1D"]);
const LIMIT = 400;
const ARROW = { "1": "▲", "-1": "▼", "0": "◆" } as const;
const TONE = { "1": "text-up", "-1": "text-down", "0": "text-warn" } as const;
const BADGE = { "1": "border-up/40 bg-up/10 text-up", "-1": "border-down/40 bg-down/10 text-down", "0": "border-warn/40 bg-warn/10 text-warn" } as const;
/** A phase that changed this many bars ago or less is shown as new. */
const FRESH = 3;

const fmt = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const when = (t: number, tf: string) => new Date(t * 1000).toLocaleString("vi-VN",
  tfSeconds(tf) >= 86400 ? { day: "2-digit", month: "2-digit" } : { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const EVENT_SHORT = { breakUp: "Phá vỡ ↑", breakDown: "Phá vỡ ↓", endUp: "Hết sóng tăng", endDown: "Hết sóng giảm" } as const;

type Row = PhaseSummary | null | "loading" | "error";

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

export function PhaseBoard({ symbol, tf, bars, digits, floating, onPick }: {
  symbol: string; tf: string; bars: Bar[]; digits: number; floating: boolean; onPick: (tf: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const fetched = useBoardBars(symbol, tf);
  const rows = useMemo(() => BOARD_TFS.map(({ tf: t, label }) => {
    const src = t === tf ? bars : fetched[t];
    const row: Row = src === undefined ? "loading" : src === "error" ? "error" : phaseSummary(src);
    return { tf: t, label, row };
  }), [bars, fetched, tf]);

  const read = rows.flatMap((r) => (r.row && typeof r.row === "object" ? [{ tf: r.tf, p: r.row }] : []));
  const count = (s: number) => read.filter((r) => r.p.state === s).length;
  const big = read.filter((r) => HIGHER.has(r.tf));
  const bigState = big.length === HIGHER.size && big.every((r) => r.p.state === big[0].p.state) ? big[0].p.state : null;
  const mine = read.find((r) => r.tf === tf)?.p ?? null;
  // a warning when the open timeframe trends against the larger ones
  const against = mine && bigState != null && bigState !== 0 && mine.state === -bigState;

  return (
    <div className={`pointer-events-auto rounded-md border border-border bg-panel/90 text-[11px] shadow-lg backdrop-blur-sm ${floating ? "absolute bottom-8 left-2 z-10 w-80" : "w-full"}`}>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left">
        <span className="font-medium">Giai đoạn đa khung · {symbol}</span>
        <span className="text-muted">
          <span className="text-up">▲{count(1)}</span> <span className="text-down">▼{count(-1)}</span> <span className="text-warn">◆{count(0)}</span> {open ? "▾" : "▸"}
        </span>
      </button>
      {open && (
        <div className="grid gap-1 border-t border-border px-2 py-1">
          {bigState != null && (
            <p className={`rounded border px-1.5 py-0.5 ${BADGE[String(bigState) as keyof typeof BADGE]}`}>
              Khung lớn (1H · 4H · 1D) cùng {bigState === 1 ? "Tăng" : bigState === -1 ? "Giảm" : "Sideway"}
              {against ? ` · khung ${rows.find((r) => r.tf === tf)?.label} đang ngược chiều` : ""}
            </p>
          )}
          <table className="w-full">
            <tbody>
              {rows.map(({ tf: t, label, row }) => {
                const p = row && typeof row === "object" ? row : null;
                const key = p ? (String(p.state) as keyof typeof TONE) : null;
                const fresh = Boolean(p?.last) && (p?.bars ?? Infinity) <= FRESH;
                return (
                  <tr key={t} onClick={() => onPick(t)} className={`cursor-pointer hover:bg-panel-2 ${t === tf ? "bg-accent/10" : ""}`}
                    title={p ? `${p.label} ${p.bars} nến, từ ${when(p.since, t)}${p.last ? `\nTín hiệu gần nhất: ${EVENT_SHORT[p.last.type]} lúc ${when(p.last.time, t)}` : ""}\nBấm để mở khung ${label}` : `Bấm để mở khung ${label}`}>
                    <td className="w-9 py-0.5 pr-1 font-medium">{label}</td>
                    {p && key ? (
                      <>
                        <td className={`pr-1 ${TONE[key]}`}>
                          {ARROW[key]} {p.label}
                          {fresh && <span className="ml-1 rounded bg-warn/20 px-1 text-[10px] text-warn">mới</span>}
                        </td>
                        <td className="pr-1 text-right font-mono text-muted">{p.bars}n</td>
                        <td className="text-right font-mono text-muted">
                          {p.state === 0 && p.boxHi != null && p.boxLo != null
                            ? `${fmt(p.boxLo, digits)}–${fmt(p.boxHi, digits)}`
                            : p.stop != null ? `dừng ${fmt(p.stop, digits)}` : ""}
                        </td>
                      </>
                    ) : <td colSpan={3} className="text-muted">{row === "loading" ? "đang tải…" : row === "error" ? "lỗi dữ liệu" : "chưa đủ nến"}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-muted/70">Sideway: hộp giá · Tăng/Giảm: mức dừng sóng (đóng cửa qua là hết sóng). Bấm một khung để mở.</p>
        </div>
      )}
    </div>
  );
}
