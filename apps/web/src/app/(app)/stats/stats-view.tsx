"use client";
import { Fragment, useMemo, useState } from "react";
import { SYMBOLS, TIMEFRAMES, tfSeconds } from "@qt/shared/market";
import { confluenceHistory, mainTrend, type ConfluenceEpisode } from "@qt/core/patterns";
import { hiddenDivScalp, SCALP_WARMUP, scalpStats, type ScalpMode, type ScalpTrade } from "@qt/core/scalp";
import { btn, Empty, Kpi, Panel } from "@/components/ui";
import { autoHtf, fetchHistory } from "../charts/feed";
import type { Bar } from "../charts/price-chart";

// Every timeframe the page can read; 1W has too few bars in a few weeks to say anything.
const TFS = TIMEFRAMES.filter((t) => t.tf !== "1W");
const DAYS = [1, 3, 7, 14, 30];
const WARMUP = 400;          // bars before the first day: EMA200, RSI and the swings need them
const MAX_BARS = 20000;
const AHEAD = 12;            // bars after a confluence over which the move is measured
const SHORT: Record<string, string> = { trend: "XH", hiddenDiv: "PK ẩn", ema200: "EMA200", volume: "Vol" };
const OUTCOME: Record<ScalpTrade["status"], { text: string; tone: string }> = {
  tp3: { text: "TP3 full", tone: "text-up" },
  tp2: { text: "TP2 → SL về TP1", tone: "text-up" },
  tp1: { text: "TP1 → BE", tone: "text-up" },
  tp: { text: "Chạm TP", tone: "text-up" },
  sl: { text: "SL", tone: "text-down" },
  open: { text: "Đang chạy", tone: "text-accent" },
  pending: { text: "Chờ khớp", tone: "text-accent" },
  cancelled: { text: "Huỷ (không khớp)", tone: "text-muted" },
  timeout: { text: "Hết giờ", tone: "text-muted" },
  lost: { text: "Không rõ", tone: "text-muted" },
};

type Conf = ConfluenceEpisode & { tf: string };
type Trade = ScalpTrade & { tf: string };
type Result = { symbol: string; days: number; from: number; conf: Conf[]; trades: Trade[]; notes: string[] };

const fmt = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v: number) => `${v > 0.05 ? "+" : v < -0.05 ? "−" : ""}${Math.abs(v).toFixed(1)}`;
const fmtR = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`);
const hhmm = (t: number) => new Date(t * 1000).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const dayKey = (t: number) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const dayLabel = (k: string) => new Date(`${k}T00:00:00`).toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
const tfLabel = (tf: string) => TIMEFRAMES.find((t) => t.tf === tf)?.label ?? tf;
const tfOrder = (tf: string) => TFS.findIndex((t) => t.tf === tf);
const tick = () => new Promise((r) => setTimeout(r, 0));

/** One timeframe: its bars from `from` minus the warm-up, the main-trend bars, then both readings. */
async function readTimeframe(symbol: string, tf: string, from: number, scalpTrend: "ema" | "main" | "off", mode: ScalpMode, onNote: (s: string) => void) {
  const need = Math.min(MAX_BARS, Math.ceil((Date.now() / 1000 - from) / tfSeconds(tf)) + WARMUP);
  const got = await fetchHistory(symbol, tf, need, (n) => onNote(`${tfLabel(tf)}: ${n.toLocaleString("vi-VN")} nến`));
  if (got.error || got.bars.length < 60) return { conf: [] as Conf[], trades: [] as Trade[], note: `${tfLabel(tf)}: ${got.error ?? "không đủ dữ liệu"}` };
  const bars = got.bars as Bar[];
  const htf = autoHtf(tf);
  let htfBars: Bar[] | undefined;
  if (htf) {
    const h = await fetchHistory(symbol, htf, Math.min(MAX_BARS, Math.ceil((Date.now() / 1000 - bars[0].time) / tfSeconds(htf)) + 300));
    htfBars = h.error ? undefined : (h.bars as Bar[]);
  }
  await tick();
  const main = mainTrend(bars, htfBars).state;
  const conf = confluenceHistory(bars, { main, minCount: 2, ahead: AHEAD, from }).map((e) => ({ ...e, tf }));
  const trades = hiddenDivScalp(bars, { mode, trend: scalpTrend, main: scalpTrend === "main" ? main : undefined, warmup: SCALP_WARMUP, forming: true })
    .filter((t) => t.time >= from).map((t) => ({ ...t, tf }));
  const short = bars[0].time > from - WARMUP * tfSeconds(tf) ? ` (lịch sử chỉ có từ ${new Date(bars[0].time * 1000).toLocaleDateString("vi-VN")})` : "";
  return { conf, trades, note: short ? `${tfLabel(tf)}${short}` : "" };
}

export function DailyStatsView({ initialSymbol }: { initialSymbol: string }) {
  const [symbol, setSymbol] = useState(initialSymbol);
  const [days, setDays] = useState(7);
  const [tfs, setTfs] = useState<string[]>(TFS.map((t) => t.tf));
  const [scalpTrend, setScalpTrend] = useState<"ema" | "main" | "off">("ema");
  const [mode, setMode] = useState<ScalpMode>("confirm");
  const [minCount, setMinCount] = useState(2);
  const [show, setShow] = useState<string[]>([]);    // timeframes shown in the lists; empty = all read
  const [busy, setBusy] = useState("");
  const [res, setRes] = useState<Result | null>(null);
  const digits = SYMBOLS[res?.symbol ?? symbol]?.digits ?? 2;

  const run = async () => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (days - 1));
    const from = Math.floor(d.getTime() / 1000);
    const out: Result = { symbol, days, from, conf: [], trades: [], notes: [] };
    const order = TFS.map((t) => t.tf).filter((t) => tfs.includes(t));
    for (const tf of order) {
      setBusy(`Đang đọc ${tfLabel(tf)}…`);
      try {
        const r = await readTimeframe(symbol, tf, from, scalpTrend, mode, (s) => setBusy(`Đang tải ${s}…`));
        out.conf.push(...r.conf); out.trades.push(...r.trades);
        if (r.note) out.notes.push(r.note);
      } catch { out.notes.push(`${tfLabel(tf)}: lỗi khi tải dữ liệu`); }
    }
    setShow([]);
    setRes(out);
    setBusy("");
  };

  const view = useMemo(() => {
    if (!res) return null;
    const keep = (tf: string) => !show.length || show.includes(tf);
    const conf = res.conf.filter((e) => e.count >= minCount && keep(e.tf));
    const trades = res.trades.filter((t) => keep(t.tf));
    const byDay = new Map<string, { conf: Conf[]; trades: Trade[] }>();
    const slot = (k: string) => byDay.get(k) ?? byDay.set(k, { conf: [], trades: [] }).get(k)!;
    for (const e of conf) slot(dayKey(e.startTime)).conf.push(e);
    for (const t of trades) slot(dayKey(t.time)).trades.push(t);
    const daysList = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([k, v]) => ({
      key: k, conf: v.conf.sort((a, b) => b.startTime - a.startTime || tfOrder(a.tf) - tfOrder(b.tf)),
      trades: v.trades.sort((a, b) => b.time - a.time || tfOrder(a.tf) - tfOrder(b.tf)),
    }));
    const tfRows = TFS.map((t) => t.tf).filter((tf) => res.conf.some((e) => e.tf === tf) || res.trades.some((x) => x.tf === tf) || tfs.includes(tf))
      .map((tf) => {
        const c = res.conf.filter((e) => e.tf === tf && e.count >= minCount);
        const tr = res.trades.filter((x) => x.tf === tf);
        const moved = c.filter((e) => e.mfe != null);
        return {
          tf, c, n4: c.filter((e) => e.count === 4).length, n3: c.filter((e) => e.count === 3).length, n2: c.filter((e) => e.count === 2).length,
          mfe: moved.length ? moved.reduce((s, e) => s + (e.mfe ?? 0), 0) / moved.length : null,
          mae: moved.length ? moved.reduce((s, e) => s + (e.mae ?? 0), 0) / moved.length : null,
          tr, st: scalpStats(tr), out: (k: ScalpTrade["status"]) => tr.filter((x) => x.status === k).length,
        };
      });
    return { conf, trades, daysList, tfRows, st: scalpStats(trades) };
  }, [res, minCount, show, tfs]);

  const sel = "rounded border border-border bg-panel-2 px-2 py-1";
  return (
    <div className="grid gap-4">
      <Panel>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="grid gap-1"><span className="text-xs text-muted">Mã</span>
            <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className={sel}>
              {Object.entries(SYMBOLS).map(([k, v]) => <option key={k} value={k}>{k} · {v.name}</option>)}
            </select></label>
          <div className="grid gap-1"><span className="text-xs text-muted">Khoảng thời gian</span>
            <div className="flex rounded-full border border-border p-0.5" role="group" aria-label="Số ngày">
              {DAYS.map((d) => (
                <button key={d} onClick={() => setDays(d)} aria-pressed={days === d}
                  className={`rounded-full px-2.5 py-0.5 text-xs ${days === d ? "bg-accent text-white" : "text-muted hover:text-foreground"}`}>{d === 1 ? "Hôm nay" : `${d} ngày`}</button>
              ))}
            </div></div>
          <div className="grid gap-1"><span className="text-xs text-muted">Khung giờ</span>
            <div className="flex flex-wrap gap-1">
              {TFS.map((t) => {
                const on = tfs.includes(t.tf);
                return (
                  <button key={t.tf} onClick={() => setTfs((x) => (on ? x.filter((y) => y !== t.tf) : [...x, t.tf]))} aria-pressed={on}
                    className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-accent/60 bg-accent/15 text-accent" : "border-border text-muted"}`}>{t.label}</button>
                );
              })}
            </div></div>
          <label className="grid gap-1" title="Bộ lọc xu hướng của lệnh scalp, giống tuỳ chọn trên biểu đồ"><span className="text-xs text-muted">Scalp lọc xu hướng</span>
            <select value={scalpTrend} onChange={(e) => setScalpTrend(e.target.value as typeof scalpTrend)} className={sel}>
              <option value="ema">EMA50 / EMA200</option><option value="main">Xu hướng chính (khung lớn)</option><option value="off">Không lọc</option>
            </select></label>
          <label className="grid gap-1" title="Chờ xác nhận: vào sau khi đỉnh/đáy RSI được xác nhận. Vào sớm: vào ngay khi nến đỉnh/đáy đóng, SL qua đỉnh/đáy thứ nhất, một TP 3.5R"><span className="text-xs text-muted">Kiểu vào lệnh</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as ScalpMode)} className={sel}>
              <option value="confirm">Chờ xác nhận</option><option value="early">Vào sớm</option>
            </select></label>
          <button onClick={run} disabled={!!busy || !tfs.length} className={btn.primary}>
            {busy ? "Đang chạy…" : "Chạy thống kê"}</button>
          {busy && <span className="text-xs text-muted">{busy}</span>}
        </div>
        <p className="mt-2 text-xs text-muted">
          Hợp lưu: 4 điều kiện của checklist (thuận xu hướng chính, phân kỳ / hội tụ ẩn, tín hiệu tại EMA200, volume tăng đột biến) đọc lại ở từng nến;
          mỗi lần đạt ≥2 điều kiện được ghi một dòng (kéo dài tới khi số điều kiện tụt dưới mức đó hoặc đổi hướng), kèm biên độ giá {AHEAD} nến sau đó theo ATR.
          Scalp: chốt 1/3 mỗi TP, dời SL về hoà sau TP1 và về TP1 sau TP2; kiểu Vào sớm đóng cả lệnh ở một TP 3.5R. Giờ theo máy của bạn.
        </p>
      </Panel>

      {!res && !busy && <Empty>Chọn mã, số ngày và khung giờ rồi bấm “Chạy thống kê”.</Empty>}

      {res && view && (
        <>
          {res.notes.length > 0 && <p className="text-xs text-warn">{res.notes.join(" · ")}</p>}
          <Conclusion days={res.days} rows={view.tfRows} trades={view.trades} minCount={minCount} />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label={`Hợp lưu ≥${minCount} điều kiện`} value={view.conf.length} sub={`${view.conf.filter((e) => e.count === 4).length} lần đủ 4/4`} />
            <Kpi label="Lệnh scalp" value={view.st.n} sub={`${view.st.closed} lệnh đã đóng`} />
            <Kpi label="Thắng / Thua" value={`${view.st.wins} / ${view.st.losses}`} sub={view.st.closed ? `Tỉ lệ thắng ${((view.st.wins / view.st.closed) * 100).toFixed(0)}%` : "—"} />
            <Kpi label="Tổng R scalp" value={fmtR(view.st.closed ? view.st.totalR : null)} sub={`TB ${fmtR(view.st.avgR)} / lệnh`} tone={view.st.totalR > 0 ? "up" : view.st.totalR < 0 ? "down" : undefined} />
          </div>

          <Panel title="Theo khung giờ">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs [&_td]:px-1.5 [&_th]:px-1.5">
                <thead className="text-muted">
                  <tr className="border-b border-border">
                    <th className="py-1 text-left">Khung</th><th>Hợp lưu 4/4</th><th>3/4</th><th>2/4</th><th title={`Biên độ thuận chiều trung bình trong ${AHEAD} nến sau`}>Thuận TB</th><th title={`Biên độ ngược chiều trung bình trong ${AHEAD} nến sau`}>Ngược TB</th>
                    <th className="pl-4">Lệnh scalp</th><th title="Chạm đủ TP3, hoặc chạm TP của lệnh vào sớm">TP cuối</th><th>TP2</th><th>TP1 → BE</th><th>SL</th><th>Đang chạy</th><th>Tổng R</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {view.tfRows.map((r) => (
                    <tr key={r.tf} className="border-b border-border/50">
                      <td className="py-1 text-left font-sans">{tfLabel(r.tf)}</td>
                      <td>{r.n4}</td><td>{minCount <= 3 ? r.n3 : "—"}</td><td>{minCount <= 2 ? r.n2 : "—"}</td>
                      <td className="text-up">{r.mfe == null ? "—" : `${r.mfe.toFixed(1)} ATR`}</td><td className="text-down">{r.mae == null ? "—" : `${r.mae.toFixed(1)} ATR`}</td>
                      <td className="pl-4">{r.tr.length}</td><td>{r.out("tp3") + r.out("tp")}</td><td>{r.out("tp2")}</td><td>{r.out("tp1")}</td><td>{r.out("sl")}</td><td>{r.out("open") + r.out("pending")}</td>
                      <td className={r.st.totalR > 0 ? "text-up" : r.st.totalR < 0 ? "text-down" : ""}>{fmtR(r.st.closed ? r.st.totalR : null)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted">Hiện:</span>
            <select value={minCount} onChange={(e) => setMinCount(Number(e.target.value))} className={sel}>
              {[2, 3, 4].map((n) => <option key={n} value={n}>Hợp lưu ≥{n}/4</option>)}
            </select>
            {TFS.filter((t) => tfs.includes(t.tf)).map((t) => {
              const on = !show.length || show.includes(t.tf);
              return (
                <button key={t.tf} aria-pressed={on}
                  onClick={() => setShow((x) => { const cur = x.length ? x : tfs; const next = on ? cur.filter((y) => y !== t.tf) : [...cur, t.tf]; return next.length === tfs.length ? [] : next; })}
                  className={`rounded-full border px-2.5 py-0.5 ${on ? "border-accent/60 text-accent" : "border-border text-muted line-through"}`}>{t.label}</button>
              );
            })}
          </div>

          {view.daysList.length === 0 && <Empty>Không có hợp lưu hay lệnh scalp nào trong khoảng này.</Empty>}
          {view.daysList.map((d) => {
            const st = scalpStats(d.trades);
            return (
              <Panel key={d.key} title={<span className="capitalize">{dayLabel(d.key)}</span>}
                action={<span className="text-xs text-muted">{d.conf.length} hợp lưu · {d.trades.length} lệnh scalp · <span className={st.totalR > 0 ? "text-up" : st.totalR < 0 ? "text-down" : ""}>{fmtR(st.closed ? st.totalR : null)}</span></span>}>
                <div className="grid gap-4">
                  <ConfluenceTable rows={d.conf} digits={digits} />
                  <ScalpTable rows={d.trades} digits={digits} />
                </div>
              </Panel>
            );
          })}
        </>
      )}
    </div>
  );
}

function ConfluenceTable({ rows, digits }: { rows: Conf[]; digits: number }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-xs font-medium text-muted">Hợp lưu ({rows.length})</h3>
      {rows.length === 0 ? <p className="text-xs text-muted">Không có.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-xs [&_td]:px-1.5 [&_th]:px-1.5 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0">
            <thead className="text-muted">
              <tr className="border-b border-border text-left"><th className="py-1">Giờ</th><th>Khung</th><th>Hướng</th><th>Điều kiện</th><th className="text-right">Giá</th><th className="text-right" title={`Biên độ trong ${AHEAD} nến sau: thuận / ngược chiều, theo ATR`}>{AHEAD} nến sau</th></tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={`${e.tf}${e.startTime}`} className="border-b border-border/50 align-top" title={e.items.map((x) => `${x.ok ? "✓" : "✗"} ${x.label}: ${x.detail}`).join("\n")}>
                  <td className="py-1 font-mono">{hhmm(e.startTime)}{e.endTime > e.startTime ? <span className="text-muted">–{hhmm(e.endTime)}</span> : null}</td>
                  <td>{tfLabel(e.tf)}</td>
                  <td className={e.bias > 0 ? "text-up" : "text-down"}>{e.bias > 0 ? "▲ Mua" : "▼ Bán"}</td>
                  <td>
                    <span className={`mr-1 font-mono font-semibold ${e.count === 4 ? (e.bias > 0 ? "text-up" : "text-down") : e.count === 3 ? "text-warn" : "text-muted"}`}>{e.count}/4</span>
                    {e.items.map((x) => <span key={x.id} className={`mr-1 ${x.ok ? "text-foreground" : "text-muted/50 line-through"}`}>{SHORT[x.id]}</span>)}
                  </td>
                  <td className="text-right font-mono">{fmt(e.price, digits)}</td>
                  <td className="text-right font-mono">{e.mfe == null ? <span className="text-muted">chưa đủ nến</span> : <><span className="text-up">{signed(e.mfe)}</span> / <span className="text-down">{signed(-(e.mae ?? 0))}</span></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ScalpTable({ rows, digits }: { rows: Trade[]; digits: number }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-xs font-medium text-muted">Lệnh scalp phân kỳ / hội tụ ẩn ({rows.length})</h3>
      {rows.length === 0 ? <p className="text-xs text-muted">Không có.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-xs [&_td]:px-1.5 [&_th]:px-1.5 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0">
            <thead className="text-muted">
              <tr className="border-b border-border text-right"><th className="py-1 text-left">Giờ</th><th className="text-left">Khung</th><th className="text-left">Lệnh</th><th>Entry</th><th>SL</th><th>TP1</th><th>TP2</th><th>TP3</th><th className="text-left pl-2">Kết quả</th><th>R</th></tr>
            </thead>
            <tbody className="font-mono">
              {rows.map((t) => {
                const o = OUTCOME[t.status];
                return (
                  <Fragment key={`${t.tf}${t.time}`}>
                    <tr className="border-b border-border/50 text-right" title={`${t.reasons.join("\n")}\nVolume ${t.volRatio.toFixed(1)}× · ATR ${fmt(t.atr, digits)}${t.exitTime ? `\nĐóng lúc ${hhmm(t.exitTime)}` : ""}`}>
                      <td className="py-1 text-left">{hhmm(t.time)}</td>
                      <td className="text-left font-sans">{tfLabel(t.tf)}</td>
                      <td className={`text-left font-sans ${t.dir > 0 ? "text-up" : "text-down"}`}>{t.dir > 0 ? "▲ Mua" : "▼ Bán"}<span className="text-muted"> {t.entryType === "limit" ? "chờ" : t.early ? "vào sớm" : "thị trường"}</span></td>
                      <td>{fmt(t.entry, digits)}</td>
                      <td className="text-down">{fmt(t.sl, digits)}</td>
                      {[0, 1, 2].map((k) => (
                        <td key={k} className={k < t.hits ? "text-up" : "text-muted"}>{t.tps[k] != null ? fmt(t.tps[k], digits) : "—"}{k < t.hits ? " ✓" : ""}</td>
                      ))}
                      <td className={`pl-2 text-left font-sans ${o.tone}`}>{o.text}</td>
                      <td className={(t.r ?? 0) > 0 ? "text-up" : (t.r ?? 0) < 0 ? "text-down" : "text-muted"}>{t.status === "cancelled" ? "—" : fmtR(t.r)}</td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * The page's one warm card: what the period says in a sentence (the timeframe that made the most R, where the
 * strongest confluences came), with the scalp's cumulative R drawn as a bare line, no axes (Steep reference).
 */
function Conclusion({ days, rows, trades, minCount }: {
  days: number; minCount: number; trades: Trade[];
  rows: { tf: string; n4: number; c: Conf[]; st: ReturnType<typeof scalpStats> }[];
}) {
  const span = days === 1 ? "Hôm nay" : `${days} ngày qua`;
  const ranked = rows.filter((r) => r.st.closed >= 3).sort((a, b) => b.st.totalR - a.st.totalR);
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const strong = [...rows].sort((a, b) => b.n4 - a.n4)[0];
  const closed = trades.filter((t) => t.r != null && t.status !== "cancelled").sort((a, b) => (a.exitTime ?? a.time) - (b.exitTime ?? b.time));
  const curve = closed.reduce<number[]>((acc, t) => [...acc, acc[acc.length - 1] + (t.r ?? 0)], [0]);
  return (
    <section className="grid gap-4 rounded-xl bg-peach p-5 text-sienna md:grid-cols-[1fr_auto] md:items-center md:p-6">
      <div>
        <div className="text-xs uppercase tracking-wider opacity-70">Kết luận</div>
        <p className="mt-1.5 font-serif text-2xl leading-snug tracking-[-0.01em] md:text-[1.75rem]">
          {best
            ? <>{span}, khung <em>{tfLabel(best.tf)}</em> hiệu quả nhất: {fmtR(best.st.totalR)} trên {best.st.closed} lệnh đã đóng.</>
            : <>{span} chưa có khung nào đủ 3 lệnh scalp đã đóng để so sánh.</>}
        </p>
        <p className="mt-2 text-sm opacity-80">
          {worst && worst.st.totalR < 0 && <>Yếu nhất là {tfLabel(worst.tf)} ({fmtR(worst.st.totalR)}). </>}
          {strong && strong.n4 > 0
            ? <>Hợp lưu đủ 4/4 xuất hiện nhiều nhất ở {tfLabel(strong.tf)} ({strong.n4} lần).</>
            : <>Không có lần hợp lưu nào đủ 4/4{minCount < 4 ? `; đang hiện từ ${minCount}/4` : ""}.</>}
          {" "}Chưa trừ spread và phí; khung nhỏ nhiều lệnh bị ảnh hưởng nhiều nhất.
        </p>
      </div>
      {curve.length > 2 && <Curve values={curve} />}
    </section>
  );
}

/** Cumulative R as one stroke; the dashed line is zero. */
function Curve({ values }: { values: number[] }) {
  const w = 240, h = 72, pad = 4;
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values), span = hi - lo || 1;
  const x = (k: number) => pad + (k / (values.length - 1)) * (w - pad * 2);
  const y = (v: number) => pad + (1 - (v - lo) / span) * (h - pad * 2);
  const d = values.map((v, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const last = values[values.length - 1];
  return (
    <figure className="grid justify-items-end gap-1">
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`R tích luỹ: ${fmtR(last)} sau ${values.length - 1} lệnh`}>
        <line x1={pad} x2={w - pad} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.3} strokeDasharray="3 3" />
        <path d={d} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(values.length - 1)} cy={y(last)} r={3} fill="currentColor" />
      </svg>
      <figcaption className="text-xs opacity-70">R tích luỹ · {values.length - 1} lệnh · {fmtR(last)}</figcaption>
    </figure>
  );
}
