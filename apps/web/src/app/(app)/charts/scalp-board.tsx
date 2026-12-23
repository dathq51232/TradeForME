"use client";
import { useCallback, useMemo, useRef, useState } from "react";
import { TIMEFRAMES, tfSeconds } from "@qt/shared/market";
import { hiddenDivScalp, SCALP_WARMUP, scalpStats, type ScalpMode, type ScalpTrade } from "@qt/core/scalp";
import { mainTrend } from "@qt/core/patterns";
import { BIG_FRAMES, bigTrend } from "@qt/core/big-trend";
import { CONTRACT_DEFAULT, contractOf, saveRisk, sizingOn, useRiskSettings } from "@/lib/risk-settings";
import { autoHtf, fetchHistory } from "./feed";

// The account form (balance, % risked per trade, contract size) and the month's scalp results on every timeframe,
// to see at the end of the month which timeframe the strategy worked best on.

const money = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const fmtR = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`);

/** Balance, risk % and contract size for `symbol`; saved in this browser as they are typed. */
export function RiskForm({ symbol }: { symbol: string }) {
  const s = useRiskSettings();
  const num = (v: string) => { const x = Number(v.replace(/,/g, "")); return Number.isFinite(x) && x > 0 ? x : 0; };
  const field = "w-24 rounded border border-border bg-background px-1.5 py-0.5 text-right font-mono";
  return (
    <div className="grid gap-1.5 whitespace-normal border-t border-border px-2 py-1.5">
      <label className="flex items-center justify-between gap-2">
        <span>Vốn (balance, $)</span>
        <input inputMode="decimal" className={field} defaultValue={s.balance || ""} placeholder="vd 10000"
          onChange={(e) => saveRisk({ balance: num(e.target.value) })} />
      </label>
      <label className="flex items-center justify-between gap-2">
        <span>Dừng lỗ mất tối đa (% vốn / lệnh)</span>
        <input inputMode="decimal" className={field} defaultValue={s.riskPct || ""} placeholder="1"
          onChange={(e) => saveRisk({ riskPct: num(e.target.value) })} />
      </label>
      <label className="flex items-center justify-between gap-2" title="Số đơn vị trong 1 lot của broker (vàng thường 100 oz). Mỗi mã một giá trị.">
        <span>Cỡ hợp đồng {symbol} (đơn vị / lot)</span>
        <input key={symbol} inputMode="decimal" className={field} defaultValue={contractOf(s, symbol)}
          onChange={(e) => saveRisk({ contract: { ...s.contract, [symbol]: num(e.target.value) || CONTRACT_DEFAULT[symbol] || 1 } })} />
      </label>
      <p className="text-muted">
        {sizingOn(s)
          ? `Mỗi lệnh mất tối đa $${((s.balance * s.riskPct) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} khi chạm SL. Lệnh SL xa vẫn vào, khối lượng tự giảm cho đúng %.`
          : "Nhập vốn để tính khối lượng (lot) cho từng lệnh. Chưa có vốn: lệnh SL xa hơn 3 ATR bị bỏ qua như trước."}
      </p>
    </div>
  );
}

const BOARD_TFS = TIMEFRAMES.filter((t) => t.tf !== "1W");
/** Bars before the month for the indicators to warm up (EMA200, RSI, ATR). */
const WARMUP = 300;
/** At most this many bars of one timeframe (1m over a whole month is about 45,000). */
const MAX_BARS = 50_000;

type TfResult = { tf: string; label: string; trades: ScalpTrade[]; /** the other way in, over the same month */ other: ScalpTrade[]; from: number | null; error?: string };

function monthRange(back: number) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - back, 1);
  const end = new Date(now.getFullYear(), now.getMonth() - back + 1, 1);
  return { from: start.getTime() / 1000, to: end.getTime() / 1000, label: `${String(start.getMonth() + 1).padStart(2, "0")}/${start.getFullYear()}` };
}

/**
 * The scalp of the month on 1m to 1D, with the chart's own scalp settings: trades, wins, losses, total R and, with a
 * balance, the money it made at the chosen risk. Loads the history when asked (1m is heavy) and keeps it per symbol.
 */
export function ScalpBoard({ symbol, trend, right, mode, big }: { /** only trades on the side of the main trend */ big: boolean; symbol: string; mode: ScalpMode; trend: "ema" | "main" | "off"; right: number }) {
  const risk = useRiskSettings();
  const sized = sizingOn(risk);
  const [back, setBack] = useState(0);
  const month = useMemo(() => monthRange(back), [back]);
  const [hist, setHist] = useState<{ key: string; at: number; bars: Record<string, Bar[]>; errors: Record<string, string> }>({ key: "", at: 0, bars: {}, errors: {} });
  // the loading line, for the symbol / month / filter it was started for
  const [loading, setLoading] = useState<{ key: string; text: string } | null>(null);
  const run = useRef(0);
  const key = `${symbol}:${month.from}:${trend}:${big}`;

  const load = useCallback(async () => {
    const id = ++run.current;
    const k = `${symbol}:${month.from}:${trend}:${big}`;
    const setBusy = (text: string | null) => setLoading(text ? { key: k, text } : null);
    const now = Date.now() / 1000;
    // timeframes to load: the board's, and with the main-trend filter the larger one each of them reads its trend on
    const need = new Map<string, number>();
    for (const { tf } of BOARD_TFS) {
      const n = Math.ceil((now - month.from) / tfSeconds(tf)) + WARMUP;
      need.set(tf, Math.max(need.get(tf) ?? 0, n));
      const h = trend === "main" ? autoHtf(tf) : null;
      if (h) need.set(h, Math.max(need.get(h) ?? 0, Math.ceil((now - month.from) / tfSeconds(h)) + 220));
    }
    if (big) for (const f of BIG_FRAMES) need.set(f.tf, Math.max(need.get(f.tf) ?? 0, f.bars));
    const bars: Record<string, Bar[]> = {}, errors: Record<string, string> = {};
    for (const [tf, n] of need) {
      if (run.current !== id) return;
      setBusy(`Đang tải ${TIMEFRAMES.find((t) => t.tf === tf)?.label ?? tf}…`);
      const r = await fetchHistory(symbol, tf, Math.min(MAX_BARS, n), (got) => { if (run.current === id) setBusy(`Đang tải ${TIMEFRAMES.find((t) => t.tf === tf)?.label ?? tf}: ${got.toLocaleString("en-US")} nến`); });
      if (r.error) errors[tf] = r.error; else bars[tf] = r.bars;
    }
    if (run.current !== id) return;
    setHist({ key: k, at: now, bars, errors });
    setBusy(null);
  }, [symbol, month.from, trend, big]);

  const busy = loading && loading.key === key ? loading.text : null;

  const results = useMemo<TfResult[] | null>(() => {
    if (hist.key !== key) return null;
    const missing = big ? BIG_FRAMES.find((f) => hist.errors[f.tf]) : undefined;
    const [h4, d1, w] = BIG_FRAMES.map((f) => hist.bars[f.tf] ?? []);
    const main3 = big ? bigTrend({ h4, d1, w }, hist.at) : null;
    return BOARD_TFS.map(({ tf, label }) => {
      const bs = hist.bars[tf];
      if (!bs?.length) return { tf, label, trades: [], other: [], from: null, error: hist.errors[tf] ?? "không có dữ liệu" };
      if (missing) return { tf, label, trades: [], other: [], from: null, error: `chưa đọc được xu hướng ${missing.label}` };
      const gate = main3?.gate(tfSeconds(tf));
      const htf = trend === "main" ? autoHtf(tf) : null;
      const main = trend === "main" ? mainTrend(bs, (htf && hist.bars[htf]) || undefined).state : undefined;
      const read = (m: ScalpMode) => hiddenDivScalp(bs, { mode: m, right: m === "early" ? 3 : right, trend, main, gate, maxRiskAtr: sized ? Infinity : 3, warmup: SCALP_WARMUP, forming: true })
        .filter((t) => t.time >= month.from && t.time < month.to);
      return { tf, label, trades: read(mode), other: read(mode === "early" ? "confirm" : "early"), from: bs[Math.min(bs.length - 1, WARMUP)]?.time ?? null };
    });
  }, [hist, key, trend, right, mode, sized, month, big]);

  const cash = (risk.balance * risk.riskPct) / 100;
  const rows = results?.map((r) => ({ ...r, st: scalpStats(r.trades), alt: scalpStats(r.other) }));
  const altName = mode === "early" ? "Chờ xác nhận" : "Vào sớm";
  const best = rows?.filter((r) => r.st.closed >= 3).sort((a, b) => b.st.totalR - a.st.totalR)[0] ?? null;

  return (
    <div className="grid gap-1.5 whitespace-normal border-t border-border px-2 py-1.5">
      <div className="flex items-center gap-1">
        {[0, 1].map((b) => (
          <button key={b} onClick={() => setBack(b)} className={`rounded px-1.5 py-0.5 ${back === b ? "bg-accent/20 text-accent" : "text-muted hover:bg-panel-2"}`}>
            {b === 0 ? "Tháng này" : "Tháng trước"}
          </button>
        ))}
        <span className="ml-auto text-muted">{month.label}</span>
        <button onClick={load} disabled={!!busy} className="rounded border border-border px-1.5 py-0.5 hover:bg-panel-2 disabled:opacity-50">
          {results ? "Làm mới" : "Tổng hợp"}
        </button>
      </div>
      {busy && <p className="text-muted">{busy}</p>}
      {!results && !busy && <p className="text-muted">Bấm “Tổng hợp” để chạy chiến lược trên 1m → 1D của {symbol} trong tháng (khung 1m tải khá nhiều nến).</p>}
      {rows && (
        <>
          <table className="[&_td+td]:pl-2 [&_th+th]:pl-2 w-full font-mono">
            <thead>
              <tr className="text-left text-muted">
                <th className="font-normal">Khung</th><th className="text-right font-normal">Lệnh</th><th className="text-right font-normal">T/T</th>
                <th className="text-right font-normal">% thắng</th><th className="text-right font-normal">Tổng R</th>
                {sized && <th className="text-right font-normal">Lãi/lỗ</th>}
                <th className="text-right font-normal" title={`Tổng R trong cùng tháng nếu dùng kiểu “${altName}”`}>{altName}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const late = r.from != null && r.from > month.from;
                return (
                  <tr key={r.tf} className={best?.tf === r.tf ? "bg-up/10" : ""}
                    title={r.error ? r.error : late ? `Dữ liệu chỉ có từ ${new Date(r.from! * 1000).toLocaleDateString("vi-VN")}` : undefined}>
                    <td className="font-sans font-medium">{r.label}{late ? <span className="text-warn">*</span> : null}</td>
                    {r.error ? <td colSpan={sized ? 6 : 5} className="text-right font-sans text-muted">{r.error}</td> : (
                      <>
                        <td className="text-right">{r.st.n}</td>
                        <td className="text-right"><span className="text-up">{r.st.wins}</span>/<span className="text-down">{r.st.losses}</span></td>
                        <td className="text-right">{r.st.closed ? `${Math.round((100 * r.st.wins) / r.st.closed)}%` : "—"}</td>
                        <td className={`text-right ${r.st.totalR > 0 ? "text-up" : r.st.totalR < 0 ? "text-down" : "text-muted"}`}>{r.st.closed ? fmtR(r.st.totalR) : "—"}</td>
                        {sized && <td className={`text-right ${r.st.totalR > 0 ? "text-up" : r.st.totalR < 0 ? "text-down" : "text-muted"}`}>{r.st.closed ? money(r.st.totalR * cash) : "—"}</td>}
                        <td className="text-right text-muted" title={`${r.alt.closed} lệnh đã đóng, thắng ${r.alt.wins}`}>{r.alt.closed ? fmtR(r.alt.totalR) : "—"}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className={best ? "text-up" : "text-muted"}>
            {best
              ? `Hiệu quả nhất tháng ${month.label}: khung ${best.label} (${fmtR(best.st.totalR)}, thắng ${Math.round((100 * best.st.wins) / best.st.closed)}% trên ${best.st.closed} lệnh${sized ? `, ${money(best.st.totalR * cash)}` : ""}).`
              : "Chưa khung nào đủ 3 lệnh đã đóng để so sánh."}
          </p>
          <p className="text-muted/70">
            {big ? "Chỉ gồm lệnh thuận xu hướng chính H4 · D1 · W. " : ""}Lệnh tính theo ngày ra tín hiệu; {mode === "early" ? "vào sớm, đóng cả lệnh ở một TP 3.5R" : "chốt 1/3 mỗi TP như trên chart"}. Chưa trừ spread và phí. {sized ? `Lãi/lỗ ước tính = R × $${cash.toLocaleString("en-US", { maximumFractionDigits: 2 })} rủi ro mỗi lệnh.` : "Nhập vốn để xem lãi/lỗ bằng $."} * dữ liệu không phủ hết tháng.
          </p>
        </>
      )}
    </div>
  );
}
