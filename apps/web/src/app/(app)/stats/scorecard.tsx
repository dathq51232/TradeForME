"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { SYMBOLS, TIMEFRAMES } from "@qt/shared/market";
import {
  ALONE_NOTE, MIN_SAMPLE, SIGNAL_IDS, SIGNAL_INFO, SIGNAL_STATS, STAT_TFS, STRUCTURE_LATE_BARS, VERDICT_LABEL, scoreRows, signalStat, statText, tfSpan, verdictOf,
  type SignalId, type StatCell, type TfSpan, type Verdict,
} from "@qt/core/signal-stats";
import { Empty, Panel } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

// The measured track record of every signal the charts show (@qt/core/signal-stats, written by
// scripts/signal-study.mjs), and under it the live record: every signal the server logged at the moment it was
// emitted (table signal_log, filled by the Edge Function pattern-cron) and how it ended.

const MARK: Record<Verdict, { icon: string; tone: string; cell: string }> = {
  edge: { icon: "●", tone: "text-up", cell: "bg-up/10" },
  // an edge with none on either neighbouring timeframe: drawn weaker, because luck seldom lines up across neighbours
  alone: { icon: "◐", tone: "text-up/80", cell: "bg-up/5" },
  coin: { icon: "○", tone: "text-muted", cell: "" },
  worse: { icon: "■", tone: "text-down", cell: "bg-down/10" },
  few: { icon: "·", tone: "text-muted", cell: "" },
};
const VERDICTS: Verdict[] = ["edge", "alone", "coin", "worse", "few"];
/** The signal's name stays in view while the timeframes scroll sideways under it. */
const STICKY = "sticky left-0 z-10 bg-panel shadow-[inset_-1px_0_0_var(--border)]";
/** Under this many days a timeframe was measured on one stretch of market only: its header says so in the warn tone. */
const SHORT_DAYS = 90;
const MARKET_NAME: Record<string, string> = { XAU: "vàng", XAG: "bạc", CL: "dầu WTI", BZ: "dầu Brent", BTC: "BTC", ETH: "ETH" };
const tfLabel = (tf: string) => TIMEFRAMES.find((t) => t.tf === tf)?.label ?? tf;
const pct = (v: number) => `${(v * 100).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const points = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);
const num = (n: number) => n.toLocaleString("vi-VN");
const rOf = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}R`;
const day = (iso: string) => iso.split("-").reverse().join("/");
/** A stretch of days in the unit that reads best: "14 ngày", "9–14 tháng", "0,7–2,3 năm". */
function spanText([a, b]: [number, number]) {
  const u = b < SHORT_DAYS ? { d: 1, name: "ngày", digits: 0 } : b < 730 ? { d: 30.44, name: "tháng", digits: 0 } : { d: 365.25, name: "năm", digits: 1 };
  const f = (v: number) => (v / u.d).toLocaleString("vi-VN", { maximumFractionDigits: u.digits });
  return f(a) === f(b) ? `${f(a)} ${u.name}` : `${f(a)}–${f(b)} ${u.name}`;
}
const spanTitle = (tf: string, x: TfSpan) => [
  `${tfLabel(tf)}: mỗi mã được đo trên tối đa ${num(SIGNAL_STATS.bars)} nến gần nhất, tức ${spanText(x.days)}${x.days[0] === x.days[1] ? "" : " tùy mã"}.`,
  `Riêng gãy cấu trúc đọc trên cả lịch sử đã tải: ${spanText(x.structure)}.`,
  `Mã đã đo: ${x.symbols.map((m) => MARKET_NAME[m] ?? m).join(", ")}.`,
  x.days[1] < SHORT_DAYS ? "Khoảng đo ngắn, chỉ là một giai đoạn thị trường: kết quả ở khung này dễ đổi." : "",
].filter(Boolean).join("\n");

/** Whether a sideways-scrolling box still has columns past its right edge. */
function useMoreRight() {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    const ro = new ResizeObserver(read); // also reports once when it starts observing
    ro.observe(el);
    el.addEventListener("scroll", read, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", read); };
  }, []);
  return [ref, more] as const;
}

/** Everything behind a cell, for its tooltip. */
function cellTitle(cell: StatCell | null, v: Verdict, what: string) {
  if (!cell) return `${what}: chưa đo`;
  const unit = cell.coin == null ? "R" : "điểm %";
  const half = (x: number | null) => (x == null ? "—" : cell.coin == null ? rOf(x) : points(x));
  return [
    `${what}: ${statText(cell)}`,
    `Kết luận: ${VERDICT_LABEL[v]}`,
    `Cách xa đồng xu: ${cell.z.toLocaleString("vi-VN")} lần sai số chuẩn (cần từ 2 trở lên)`,
    `Chênh so với đồng xu (${unit}): 60% đầu lịch sử ${half(cell.h[0])} · 40% cuối ${half(cell.h[1])} (cần cùng dấu)`,
    `Thị trường có chênh dương: ${cell.m[0]}/${cell.m[1]}`,
    cell.coin == null ? "" : `R trung bình mỗi lần: ${rOf(cell.r)} (chưa tính phí)`,
    v === "alone" ? ALONE_NOTE : "",
  ].filter(Boolean).join("\n");
}

function Cell({ cell, v, what, className = "" }: { cell: StatCell | null; v: Verdict; what: string; className?: string }) {
  if (!cell) return <td className={`px-2 py-1.5 text-center text-muted/60 ${className}`} title={`${what}: chưa đo`}>—</td>;
  const m = MARK[v];
  return (
    <td className={`px-2 py-1.5 text-right align-top tabular-nums ${m.cell} ${v === "edge" ? "" : "text-muted"} ${className}`} title={cellTitle(cell, v, what)}>
      <div className="whitespace-nowrap">
        <span aria-hidden className={`mr-1 text-[0.6rem] ${m.tone}`}>{m.icon}</span>
        {cell.coin == null
          ? <span className={v === "edge" ? "text-foreground" : ""}>{rOf(cell.r)}</span>
          : <><span className={v === "edge" ? "text-foreground" : ""}>{pct(cell.rate)}</span><span className="text-muted/70"> / {pct(cell.coin)}</span></>}
      </div>
      {/* the one figure that compares across rows: a rate means little without how near its target is */}
      <div className="whitespace-nowrap text-[11px] text-muted/80">{cell.coin == null ? `${pct(cell.rate)} lệnh có lãi` : `${rOf(cell.r)} mỗi lần`}</div>
      <div className="whitespace-nowrap text-[11px] text-muted/80">{num(cell.n)} mẫu{cell.n < MIN_SAMPLE ? " (ít)" : ""}</div>
      <span className="sr-only">{VERDICT_LABEL[v]}</span>
    </td>
  );
}

/** A timeframe's column head: its name and the calendar time its cells stand on. */
function TfHead({ tf }: { tf: string }) {
  const x = tfSpan(tf);
  return (
    <th className="px-2 py-1.5 text-right align-bottom font-normal" title={x ? spanTitle(tf, x) : undefined}>
      <div className="text-foreground/90">{tfLabel(tf)}</div>
      {x && <div className={`whitespace-nowrap text-[11px] ${x.days[1] < SHORT_DAYS ? "text-warn" : "text-muted/80"}`}>{spanText(x.days)}</div>}
      {x && x.markets < 6 && <div className="whitespace-nowrap text-[11px] text-muted/80">chỉ {x.symbols.join(", ")}</div>}
    </th>
  );
}

/** One measured figure in a sentence, with its verdict. */
function Fact({ label, cell }: { label: string; cell: StatCell | null | undefined }) {
  const v = verdictOf(cell ?? null), m = MARK[v];
  return (
    <li className="flex gap-2" title={cellTitle(cell ?? null, v, label)}>
      <span aria-hidden className={`w-3 shrink-0 text-center text-[0.6rem] leading-5 ${m.tone}`}>{m.icon}</span>
      <span><span className="text-foreground/90">{label}:</span> <span className="text-muted">{statText(cell ?? null)} → </span><span className={v === "edge" ? "text-up" : v === "worse" ? "text-down" : "text-muted"}>{VERDICT_LABEL[v]}</span></span>
    </li>
  );
}

export function Scorecard({ signedIn }: { signedIn: boolean }) {
  const rows = useMemo(() => scoreRows(), []);
  const tally = useMemo(() => {
    const t: Record<Verdict, number> = { edge: 0, alone: 0, coin: 0, worse: 0, few: 0 };
    for (const r of rows) for (const c of r.cells) if (c.cell) t[c.verdict]++;
    return t;
  }, [rows]);
  const short = STAT_TFS.flatMap((tf) => { const x = tfSpan(tf); return x && x.days[1] < SHORT_DAYS ? [`${tfLabel(tf)} chỉ đo trên ${spanText(x.days)}`] : []; });
  const [scroller, moreRight] = useMoreRight();
  // The page streams in after the browser has looked for the #thanh-tich anchor, so a link straight to the table
  // opened at the top of the page. Go there once the table is on the page.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.location.hash === "#thanh-tich") root.current?.scrollIntoView({ block: "start" });
  }, []);
  const cells = VERDICTS.reduce((a, v) => a + tally[v], 0);
  const S = SIGNAL_STATS;
  const conf = (side: "upthrust" | "spring", n: number) => S.confluence[side][String(n)];
  return (
    <div id="thanh-tich" ref={root} className="scroll-mt-4 space-y-4">
      <Panel title="Bảng thành tích đo thật của từng tín hiệu"
        action={<span className="text-xs text-muted">Đo ngày {day(S.measured)} · {num(S.candles)} nến · {num(S.signals)} tín hiệu</span>}>
        <p className="max-w-4xl text-sm leading-relaxed text-muted">
          Mỗi tín hiệu được đọc lại trên nến thật của vàng, bạc, dầu WTI, dầu Brent, BTC và ETH, tại từng thời điểm chỉ với các nến đã có lúc đó, rồi so với một lần vào ngẫu nhiên có cùng mục tiêu và điểm dừng trên cùng dữ liệu (cột “đồng xu”).
          Mỗi ô ghi <span className="text-foreground">tỉ lệ đúng / tỉ lệ của đồng xu</span>, rồi <span className="text-foreground">R trung bình mỗi lần</span> (lời lỗ tính theo số lần mức rủi ro) và số mẫu.
          Tỉ lệ đúng chỉ so được với đồng xu của chính hàng đó, vì mục tiêu càng gần thì đồng xu cũng đúng càng nhiều; muốn so hàng này với hàng khác hãy nhìn R. Riêng lệnh scalp ghi R trung bình mỗi lệnh rồi tỉ lệ lệnh có lãi.
          Dưới tên mỗi khung là khoảng thời gian đã đo. Tất cả đều chưa tính phí và spread.
        </p>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-muted">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {VERDICTS.map((v) => (
              <li key={v} title={v === "alone" ? ALONE_NOTE : undefined}>
                <span aria-hidden className={`mr-1 text-[0.6rem] ${MARK[v].tone}`}>{MARK[v].icon}</span>{VERDICT_LABEL[v]}{v === "edge" ? ", khung bên cạnh cũng có" : ""}: {tally[v]} ô
              </li>
            ))}
          </ul>
          {moreRight && <span className="text-[11px] text-accent">Còn cột bên phải: kéo thanh cuộn ngang, hoặc giữ Shift và lăn chuột →</span>}
        </div>
        <div ref={scroller} className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[66rem] border-collapse text-xs">
            <thead>
              <tr className="border-b border-border text-muted">
                <th className={`${STICKY} min-w-[14rem] px-2 py-1.5 text-left align-bottom font-normal`}>Tín hiệu</th>
                {STAT_TFS.map((tf) => <TfHead key={tf} tf={tf} />)}
                <th className="border-l border-border px-2 py-1.5 text-right align-bottom font-normal" title="Gộp mọi khung. Một tín hiệu có thể ≈ đồng xu khi gộp mà vẫn có lợi thế ở vài khung, và ngược lại.">Mọi khung</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border/60">
                  <th scope="row" className={`${STICKY} px-2 py-1.5 text-left align-top font-normal`}>
                    <div className="text-foreground">{r.label}</div>
                    <div className="text-[11px] text-muted/80">Đúng khi: {r.goal}</div>
                  </th>
                  {r.cells.map((c) => <Cell key={c.tf} cell={c.cell} v={c.verdict} what={`${r.label}, ${tfLabel(c.tf)}`} />)}
                  <Cell cell={r.all} v={verdictOf(r.all)} what={`${r.label}, mọi khung`} className="border-l border-border" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 grid max-w-4xl gap-1.5 text-xs leading-relaxed text-muted">
          <p><span className="text-foreground">Cách kết luận.</span> “Có lợi thế nhỏ” khi có từ {MIN_SAMPLE} mẫu, cách xa đồng xu từ 2 lần sai số chuẩn, và chênh cùng dương ở cả 60% đầu lẫn 40% cuối lịch sử. “Kém đồng xu” là điều ngược lại. Còn lại là “≈ đồng xu”. Ô có lợi thế mà cả hai khung bên cạnh đều không có thì ghi là “đứng lẻ”.</p>
          <p><span className="text-foreground">Đọc thận trọng.</span> Bảng có {cells} ô. Chỉ riêng may rủi cũng cho khoảng 2 ô “có lợi thế” trong số đó. May rủi hiếm khi rơi vào hai khung liền nhau, nên ô {MARK.alone.icon} (có lợi thế nhưng hai khung bên cạnh thì không) đáng ngờ hơn ô {MARK.edge.icon}.
            {short.length > 0 && <> Khung {short.join(", ")} gần nhất: đó chỉ là một giai đoạn thị trường, kết quả dễ đổi.</>} Lợi thế đo được chỉ vài điểm phần trăm và phí, spread có thể ăn hết. Phần nhật ký bên dưới là phép thử trên tín hiệu thật, ghi từ lúc phát ra.</p>
          <p>Trên biểu đồ, tín hiệu nào không hơn đồng xu ở khung đang mở, hoặc có lợi thế nhưng đứng lẻ, sẽ vẽ nhạt đi. Kết luận ở bảng nhận định chỉ tính những tín hiệu “có lợi thế nhỏ” mà khung bên cạnh cũng có.</p>
        </div>
      </Panel>

      <Panel title="Những điều kiện đi kèm đã đo">
        <div className="grid gap-4 text-xs md:grid-cols-2">
          <div>
            <div className="mb-1 text-sm text-foreground">Gãy cấu trúc ở 30m trở lên</div>
            <ul className="grid gap-1">
              <Fact label="Kèm RSI mạnh (dưới 30 khi gãy đáy, trên 70 khi phá đỉnh)" cell={S.strong.strong} />
              <Fact label="RSI không mạnh" cell={S.strong.plain} />
              {Object.keys(S.late).map((k) => <Fact key={k} label={k === "0" ? "Vào ngay nến gãy" : `Vào trễ ${k} nến`} cell={S.late[k]} />)}
            </ul>
            <p className="mt-1 text-muted/80">Vì vậy một cú gãy chỉ được tính trong kết luận trong {STRUCTURE_LATE_BARS} nến sau nến gãy.</p>
          </div>
          <div>
            <div className="mb-1 text-sm text-foreground">Nến đảo chiều tại EMA theo số điều kiện hợp lưu</div>
            <ul className="grid gap-1">
              {[4, 3, 2, 1].map((n) => <Fact key={`u${n}`} label={`Phía bán, ${n}/4 điều kiện`} cell={conf("upthrust", n)} />)}
              {[4, 3, 2, 1].map((n) => <Fact key={`s${n}`} label={`Phía mua, ${n}/4 điều kiện`} cell={conf("spring", n)} />)}
            </ul>
            <p className="mt-1 text-muted/80">Gộp mọi khung. Cảnh báo Telegram cho nến đảo chiều chỉ gửi ở những dòng “có lợi thế nhỏ”.</p>
          </div>
        </div>
        {S.elliottRepaintPer100 != null && (
          <p className="mt-3 max-w-4xl text-xs leading-relaxed text-muted">
            <span className="text-foreground">Sóng Elliott.</span> Số đếm bị vẽ lại khoảng {Math.round(S.elliottRepaintPer100)} lần trên 100 lần đọc, nghĩa là điều bạn thấy trên biểu đồ về sau có thể đã khác lúc nó phát ra.
            Các ô Elliott ở bảng trên đo đúng dự đoán tại thời điểm đọc, nhưng vì hay vẽ lại nên sóng Elliott không bao giờ được tính vào kết luận.
          </p>
        )}
      </Panel>

      <LiveRecord signedIn={signedIn} />
    </div>
  );
}

type LogRow = { kind: string; tf: string; n: number; hit: number; miss: number; expired: number; open: number; base: number | null; r: number | null; since: number };
const LOG_SYMBOLS = ["XAUUSD", "XAGUSD", "WTI", "BRENT", "BTCUSD", "ETHUSD"];
const tfRank = (tf: string) => { const i = STAT_TFS.indexOf(tf); return i < 0 ? 99 : i; };
const kindRank = (kind: string) => { const i = (SIGNAL_IDS as string[]).indexOf(kind); return i < 0 ? 99 : i; };

/** The signals the server logged when they were emitted, and how each kind has done since. */
function LiveRecord({ signedIn }: { signedIn: boolean }) {
  const supabase = useMemo(() => (signedIn ? createClient() : null), [signedIn]);
  const [symbol, setSymbol] = useState("");
  const [got, setGot] = useState<{ key: string; rows: LogRow[] | null; error: string } | null>(null);
  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    supabase.rpc("signal_log_stats", { p_symbol: symbol || null }).then(({ data, error }) => {
      if (alive) setGot({ key: symbol, rows: error ? null : ((data as LogRow[] | null) ?? []), error: error?.message ?? "" });
    });
    return () => { alive = false; };
  }, [supabase, symbol]);
  const state = got && got.key === symbol ? got : null;
  const rows = useMemo(() => [...(state?.rows ?? [])].sort((a, b) =>
    kindRank(a.kind) - kindRank(b.kind) || tfRank(a.tf) - tfRank(b.tf)), [state]);
  const since = rows.length ? Math.min(...rows.map((r) => r.since)) : 0;
  return (
    <Panel title="Nhật ký tín hiệu thật"
      action={signedIn ? (
        <label className="flex items-center gap-2 text-xs text-muted">Mã
          <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="rounded-md border border-border bg-panel-2 px-2 py-1 text-foreground">
            <option value="">Tất cả</option>
            {LOG_SYMBOLS.map((s) => <option key={s} value={s}>{s}{SYMBOLS[s] ? ` · ${SYMBOLS[s].name}` : ""}</option>)}
          </select>
        </label>
      ) : undefined}>
      <p className="max-w-4xl text-sm leading-relaxed text-muted">
        Server ghi lại mọi tín hiệu ngay lúc cây nến đóng, kèm mức đúng và mức sai của nó, rồi chấm kết quả khi giá chạm một trong hai mức. Dòng đã ghi không bao giờ bị sửa, nên đây là thành tích không thể “vẽ lại”.
        Ghi cho {LOG_SYMBOLS.join(", ")} trên các khung 5m, 15m, 30m, 1h, 4h, 1D. Lệnh scalp chưa được ghi ở đây.
      </p>
      <div className="mt-3">
        {!signedIn ? <Empty>Đăng nhập để xem nhật ký tín hiệu.</Empty>
          : !state ? <p className="text-sm text-muted">Đang tải…</p>
          : state.rows === null ? <Empty>Chưa đọc được nhật ký: {state.error || "lỗi không rõ"}. Nhật ký chỉ có sau khi bản cập nhật này được đưa lên server.</Empty>
          : !rows.length ? <Empty>Chưa có mẫu. Nhật ký bắt đầu ghi từ lúc bản cập nhật này chạy trên server; cần vài tuần để có đủ mẫu cho từng tín hiệu.</Empty>
          : (
            <>
              <p className="mb-2 text-xs text-muted">Ghi từ {new Date(since * 1000).toLocaleDateString("vi-VN")}. Dưới {MIN_SAMPLE} lần đã có kết quả thì chưa nói được gì.</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted">
                      {["Tín hiệu", "Khung", "Đã ghi", "Đúng", "Sai", "Hết hạn", "Đang chờ", "Tỉ lệ đúng", "Đồng xu", "Đo trước đó"].map((h, i) => (
                        <th key={h} className={`px-2 py-1.5 font-normal ${i < 2 ? "text-left" : "text-right"}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const done = r.hit + r.miss, rate = done ? r.hit / done : null;
                      const info = SIGNAL_INFO[r.kind as SignalId];
                      const cell = info ? signalStat(r.kind as SignalId, r.tf) : null;
                      return (
                        <tr key={`${r.kind}${r.tf}`} className="border-b border-border/60 tabular-nums">
                          <td className="px-2 py-1.5 text-foreground">{info?.label ?? r.kind}</td>
                          <td className="px-2 py-1.5">{tfLabel(r.tf)}</td>
                          <td className="px-2 py-1.5 text-right">{num(r.n)}</td>
                          <td className="px-2 py-1.5 text-right">{num(r.hit)}</td>
                          <td className="px-2 py-1.5 text-right">{num(r.miss)}</td>
                          <td className="px-2 py-1.5 text-right text-muted">{num(r.expired)}</td>
                          <td className="px-2 py-1.5 text-right text-muted">{num(r.open)}</td>
                          <td className={`px-2 py-1.5 text-right ${done < MIN_SAMPLE ? "text-muted" : "text-foreground"}`}>{rate == null ? "—" : pct(rate)}{done > 0 && done < MIN_SAMPLE ? " (ít mẫu)" : ""}</td>
                          <td className="px-2 py-1.5 text-right text-muted">{r.base == null ? "—" : pct(Number(r.base))}</td>
                          <td className="px-2 py-1.5 text-right text-muted">{cell ? `${cell.coin == null ? rOf(cell.r) : pct(cell.rate)} · ${VERDICT_LABEL[verdictOf(cell)]}` : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
      </div>
    </Panel>
  );
}
