// Minimal types for the plain-JS workspace packages used by the web app.
type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

declare module "@qt/shared/copytrade" {
  export const LOT_MODES: string[];
  export const RISK_ACTIONS: string[];
  export const GROUP_STATES: string[];
  export const TASK_STATUSES: string[];
}

declare module "@qt/shared/member-code" {
  export function normalizeCode(text: unknown): string | null;
  export function formatCode(body: string): string;
  export function newCode(random?: (n: number) => Uint8Array): string;
  export function codeLogin(text: unknown): Promise<{ email: string; password: string } | null>;
  export function memberLabel(no: number): string;
}

declare module "@qt/shared/bills" {
  export type PayStatus = "unknown" | "unpaid" | "paid";
  export type BillPeriod = { year: number; month: number };
  /** One entry of the RPC bill_list. */
  export type Bill = BillPeriod & {
    id: string; customer_id: string; name: string; phone: string; area: string; code: string; provider: string | null; seq: number;
    amount: number; kwh: number | null; invoice_no: string; issued_on: string | null; due_on: string | null; pay_status: PayStatus;
    status_source: "import" | "manual" | "lookup" | null; status_at: string | null; voided: boolean; updated_at: string;
  };
  export type ImportData = {
    code: string; name: string; phone: string; address: string; area: string; provider: string; year?: number; month?: number; seq?: number;
    amount?: number; kwh?: number | null; invoice_no?: string; issued_on?: string | null; due_on?: string | null; status?: PayStatus | null;
  };
  export type ImportRow = { line: number; data: ImportData; errors: string[]; warnings: string[] };
  export type KnownBill = BillPeriod & { code: string; seq: number; name: string; amount: number | null; pay_status: PayStatus | null; voided: boolean };
  export type Parsed = { error: string } | { error?: undefined; rows: ImportRow[]; cols: Record<string, number>; ignored: string[] };
  export type Totals = { n: number; total: number; paid_n: number; paid: number; unpaid_n: number; unpaid: number; unknown_n: number; unknown: number };
  export type SheetCell = string | number | boolean | Date | null;
  export const PROVIDERS: Record<string, string>;
  export const PAY_STATUS: Record<PayStatus, string>;
  export const FIELD_LABEL: Record<string, string>;
  export const MAX_ROWS: number;
  export function plain(v: unknown): string;
  export function parseCode(v: unknown): string | null;
  export function parsePhone(v: unknown): string;
  export function findHeader(sheet: SheetCell[][]): { row: number; cols: Record<string, number>; ignored: string[] } | null;
  export function parseSheet(sheet: SheetCell[][], fallback: BillPeriod | null): Parsed;
  export function keyOf(r: { code: string; year?: number; month?: number; seq?: number }): string;
  export function outcome(data: ImportData, known: KnownBill | undefined): "new" | "changed" | "same" | "restored" | "account" | "customer";
  export type Entry = { code: string; name: string; phone: string; address: string };
  export type EntryCheck = { state: "empty" | "ok" | "stored" | "error"; note: string; data?: ImportData };
  export function splitPaste(text: string): string[][] | null;
  export function checkEntries(rows: Entry[], stored: ReadonlyMap<string, string>): EntryCheck[];
  export function totals(bills: Pick<Bill, "id" | "amount" | "pay_status" | "voided">[]): Totals;
  export function periodLabel(b: BillPeriod & { seq?: number }): string;
  export function toSheet(bills: Bill[]): (string | number | null)[][];
  export function toTable(bills: Bill[]): string;
  export function toCodes(bills: Bill[]): string;
  export function toText(bills: Bill[]): string;
}

declare module "@qt/shared/bill-lookup" {
  import type { ImportData, PayStatus } from "@qt/shared/bills";
  /** due: owes the listed bills; none: nothing owed was found; unsure: the code or the bill is in doubt; setup: our AppotaPay account was refused */
  export type LookupState = "due" | "paid" | "none" | "unsure" | "failed" | "setup";
  export type LookupBill = { year: number; month: number; amount: number; invoice_no: string; issued_on: string | null; due_on: string | null };
  /** unread: bills whose amount or month could not be read; other: a different account code named in the answer */
  export type Answer = { code: string; state: LookupState; message: string; name: string; address: string; bills: LookupBill[]; unread: number; other: string };
  export type StoredBill = { year: number; month: number; seq: number; amount: number; invoice_no: string; pay_status: PayStatus; status_at: string | null; voided: boolean };
  /** One entry of the RPC bill_lookup_known. */
  export type KnownAccount = { code: string; name: string; bills: StoredBill[] };
  export type LookupRow = { data: ImportData & { year: number; month: number; seq: number; amount: number; status: PayStatus }; was?: StoredBill; kind: "new" | "changed" | "same" | "conflict" };
  export type LookupMode = "sandbox" | "production";
  export type LookupResponse = { mode: LookupMode | "off"; answers: Answer[] };
  export type LookupConfig = { mode: LookupMode; partner: string; key: string; secret: string };
  export const MAX_CODES: number;
  export function splitCodes(text: string): { codes: string[]; bad: string[] };
  export function readConfig(env: Record<string, string | undefined>): LookupConfig | null;
  export function lookupCodes(cfg: LookupConfig, codes: string[]): Promise<Answer[]>;
  export function compare(answer: Answer, known: KnownAccount | undefined): LookupRow[];
}

declare module "@qt/shared/market" {
  export type SymbolInfo = {
    name: string; group: string; digits: number;
    yahoo?: string; proxy?: string; broker?: boolean; binance?: string; coinbase?: string; futures?: string; futuresDaily?: boolean;
  };
  export const SYMBOLS: Record<string, SymbolInfo>;
  export const DEFAULT_WATCHLIST: string[];
  export const TIMEFRAMES: { tf: string; label: string; bars: number }[];
  export const TF_IDS: string[];
  export function cacheSeconds(tf: string): number;
  export const BINANCE_NATIVE: string[];
  export function binanceInterval(tf: string): string;
  export function parseBinance(rows: unknown[][]): Bar[];
  export const COINBASE_NATIVE: Record<string, number>;
  export function parseCoinbase(rows: number[][]): Bar[];
  export const YAHOO_NATIVE: Record<string, [string, string]>;
  export function parseYahoo(j: unknown, daily: boolean): Bar[];
  export function parseBrokerRows(rows: { ts: string; o: number | string; h: number | string; l: number | string; c: number | string; v: number | string }[]): Bar[];
  export function quoteFromDaily(bars: Bar[]): { price: number; change: number; changePct: number; time: number } | null;
  export function quoteFromTicker(j: unknown): { price: number; change: number; changePct: number; time: number } | null;
  export function tickerStreamUrl(info: SymbolInfo | undefined): string | null;
  export const USD_PROXY_TICKER: string;
  export function spotUsdFactor(mark: unknown, index: unknown, usdcUsdt: unknown): number | null;
  export function scaleBars<B extends Bar>(bars: B[], f: number | null | undefined): B[];
  export function fetchSpotUsdFactor(fetchFn: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>, ticker: string): Promise<number | null>;
  export function toSpotUsd(bars: Bar[], index: Bar[], usd: Bar[], smooth?: number): { bars: Bar[]; factor: number | null };
  export function fetchFuturesUsd(getJson: (url: string) => Promise<unknown>, ticker: string, tf: string, limit: number, end?: number): Promise<{ bars: Bar[]; factor: number | null }>;
  export const MT5_FRESH_SECONDS: number;
  export function mt5Correction(mt5: Bar[], spot: Bar[], now: number): number | null;
  export function isWeekend(time: number): boolean;
  export function joinDaily(older: Bar[], recent: Bar[]): Bar[];
  export const BINANCE_SPOT_HOST: string;
  export const BINANCE_SPOT_STREAM: string;
  export const BINANCE_FUTURES_HOST: string;
  export const BINANCE_FUTURES_STREAM: string;
  export const FUTURES_MAX_TF_SECONDS: number;
  export function usesFutures(info: SymbolInfo | undefined, tf: string): boolean;
  export function chartSymbol(brokerSymbol: unknown): string | null;
  export function tfSeconds(tf: string): number;
}

declare module "@qt/core/trend" {
  export type TrendState = "up" | "down" | "side";
  export const FAST: number;
  export const SLOW: number;
  export const TREND_LABEL: Record<TrendState, string>;
  export type TrendSummary = {
    state: TrendState; label: string; since: number; bars: number; close: number; emaFast: number; emaSlow: number;
    distPct: number; slopePct: number | null; high52: number; low52: number; time: number;
  };
  export function trendSummary(bars: Bar[], fast?: number, slow?: number): TrendSummary | null;
  export function trendChanges(bars: Bar[], fast?: number, slow?: number): { type: "trend" | "cross" | "ema200"; id: string; dir: number; state?: TrendState }[];
}

declare module "@qt/core/big-trend" {
  /** 1 up, -1 down, 0 none; dir: the main trend signals must follow (H4 and D1 together, W not against) */
  export type BigTrendRead = { h4: number; d1: number; w: number; dir: 1 | -1 | 0 };
  export type BigTrend = { at: (time: number, tfSeconds: number) => BigTrendRead; gate: (tfSeconds: number) => (time: number) => 1 | -1 | 0; now: (tfSeconds: number) => BigTrendRead };
  export type BigFrameKey = "h4" | "d1" | "w";
  export const BIG_FRAMES: { key: BigFrameKey; tf: string; label: string; seconds: number; bars: number }[];
  export const BIG_TREND_STATS: { measured: string } & Record<"all" | "with" | "against" | "aside", { n: number; r: number }>;
  export function bigTrend(frames: Record<BigFrameKey, Bar[]>, readAt: number): BigTrend;
}

declare module "@qt/core/phase" {
  /** 1 up, -1 down, 0 sideways */
  export type Phase = 1 | -1 | 0;
  export type PhaseOptions = { swing?: number; atrLen?: number; breakAtr?: number; trailAtr?: number; stall?: number; minRange?: number; rangeLen?: number; failAtr?: number };
  export type PhaseEvent = {
    type: "breakUp" | "breakDown" | "endUp" | "endDown"; i: number; time: number; price: number; level: number; dir: 1 | -1;
    reason?: "structure" | "distance" | "fakeout" | "stall"; wave?: { from: number; to: number; ext: number };
  };
  export type PhaseSummary = {
    state: Phase; label: string; since: number; bars: number; close: number; stop: number | null;
    boxHi: number | null; boxLo: number | null; atr: number; last: PhaseEvent | null;
  };
  export const PHASE_DEFAULTS: Required<PhaseOptions>;
  export const PHASE_LABEL: Record<string, string>;
  export const PHASE_COLOR: Record<string, string>;
  export const END_REASON: Record<string, string>;
  export function marketPhase(bars: Bar[], opts?: PhaseOptions): {
    state: number[]; trail: number[]; boxHi: number[]; boxLo: number[]; atr: number[]; events: PhaseEvent[];
    boxes: { from: number; to: number; hi: number; lo: number }[];
  };
  export function phaseSummary(bars: Bar[], opts?: PhaseOptions): PhaseSummary | null;
  export function eventText(e: PhaseEvent): string;
  export type PhaseSpan = { state: Phase; start: number; end: number; live: boolean; bars: number; high: number; low: number; change: number; stops: { t: number; p: number }[] };
  export function phaseSpans(bars: Bar[], step: number, opts?: PhaseOptions): PhaseSpan[];
  export type PhaseSegment = { state: Phase; start: number; end: number | null };
  export function phaseStrip(bars: Bar[], step: number, opts?: PhaseOptions): PhaseSegment[];
}

declare module "@qt/core/structure" {
  export type StructureLevel = { i: number; time: number; price: number };
  /** The RSI on the bar of a price break: its value, its own structure then, `strong` past 70 / 30 in the break's
   * direction, `diverge` it did not pass its value at the broken swing. */
  export type BreakRsi = { value: number; trend: 1 | -1 | 0; strong: boolean; diverge: boolean };
  /** bos: a break with the running structure; choch: against it (the first sign of a reversal) */
  export type StructureBreak = { dir: 1 | -1; kind: "bos" | "choch"; i: number; time: number; level: number; pivot: StructureLevel };
  export type SeriesStructure = {
    trend: (1 | -1 | 0)[]; high: { i: number; price: number } | null; low: { i: number; price: number } | null;
    events: { dir: 1 | -1; kind: "bos" | "choch"; i: number; level: number; pivot: { i: number; price: number } }[];
  };
  export type StructureSummary = {
    trend: 1 | -1 | 0; label: string; high: StructureLevel | null; low: StructureLevel | null; close: number;
    /** ago: bars since the break (0: on the forming candle) */
    last: (StructureBreak & { rsi: BreakRsi; ago: number }) | null; breaks: number;
    /** the RSI's own structure; agree: it points the same way as the candles (null while either is unknown) */
    rsi: {
      value: number; trend: 1 | -1 | 0; label: string; high: number | null; low: number | null;
      last: { dir: 1 | -1; kind: "bos" | "choch"; level: number; time: number; ago: number } | null; agree: boolean | null;
    };
  };
  export const STRUCTURE_LABEL: Record<string, string>;
  export const RSI_STRONG: { up: number; down: number };
  /** Measured on real candles by scripts/structure-study.mjs: see the source for what each number is. */
  export const STRUCTURE_STATS: {
    measured: string; candles: number; breaks: number; coin: number;
    byTf: Record<string, { follow: number; n: number; few?: boolean }>;
    strong: { follow: number; next: number; n: number }; plain: { follow: number; next: number; n: number };
  };
  export function structureReliable(tf: string): boolean;
  export function seriesStructure(high: number[], low: number[], close: number[], depth?: number): SeriesStructure;
  export function structureBreaks(bars: Bar[], opts?: { depth?: number }): { trend: 1 | -1 | 0; high: StructureLevel | null; low: StructureLevel | null; events: StructureBreak[] };
  export function structureRead(bars: Bar[], opts?: { depth?: number; rsiLength?: number }): {
    price: SeriesStructure; rsi: SeriesStructure; values: number[]; events: (StructureBreak & { rsi: BreakRsi })[];
  };
  export function structureSummary(bars: Bar[], opts?: { depth?: number; rsiLength?: number }): StructureSummary | null;
  export function structureLive(summary: StructureSummary | null, price: number): { dir: 1 | -1; kind: "bos" | "choch"; level: number; pivot: StructureLevel; strong: boolean } | null;
  export function breakOutcomes(bars: Bar[], opts?: { depth?: number; rsiLength?: number; k?: number; horizon?: number; warmup?: number }): {
    rows: { i: number; time: number; dir: 1 | -1; kind: "bos" | "choch"; follow: 0 | 1 | null; next: 0 | 1 | null; rsi: BreakRsi }[];
    base: { up: number | null; down: number | null };
  };
}

declare module "@qt/core/elliott" {
  export type WavePoint = { i: number; time: number; price: number; label: string; provisional: boolean };
  export type ElliottCount = {
    dir: 1 | -1; stage: "w3" | "w4" | "w5" | "A" | "B" | "C"; text: string; score: number;
    points: WavePoint[]; target: { price: number; label: string } | null;
    /** which swing filter gave the count: 0 small, 1 medium, 2 large waves */
    degree: number;
    /** RSI lower at the end of 5 than at 3 (up impulse); null before wave 5 */
    divergence: boolean | null;
    /** the line through the ends of waves 2 and 4, from (4) on */
    line24: { a: { time: number; price: number }; b: { time: number; price: number } } | null;
    /** a close beyond the 2-4 line after wave 5 (the impulse is over); null before wave 5 */
    endConfirmed: boolean | null;
  };
  export function elliottWaves(bars: Bar[], opts?: { depth?: number; minAtr?: number; upOnly?: boolean; pick?: "newest" | "best"; minScore?: number; anchor?: number; bMax?: number; minDegree?: number }): ElliottCount | null;
  export function wavePivots(bars: Bar[], opts?: { depth?: number; minAtr?: number }): { i: number; time: number; price: number; kind: "H" | "L"; provisional?: boolean }[];
}
declare module "@qt/core/series" {
  export function parseTf(tf: string): { n: number; unit: string; seconds: number };
  export function isIntraday(tf: string): boolean;
  /** Start (UTC seconds) of the bucket of timeframe `tf` that time `t` falls in. */
  export function bucketStart(t: number, tf: string): number;
  export function resample(bars: Bar[], tf: string): Bar[];
  export function nativeBase(tf: string, natives: string[]): string | null;
}

declare module "@qt/core/patterns" {
  type P = { t: number; p: number };
  export type PatternStatus = "forming" | "breakoutUp" | "breakoutDown" | "expired";
  export type ChartPattern = {
    kind: string; name: string; bias: -1 | 0 | 1; status: PatternStatus; start: number; end: number; target: number | null;
    lines: { role: "upper" | "lower" | "path" | "neck"; a: P; b: P }[]; label: P;
  };
  export type CandlePattern = { i: number; time: number; kind: string; name: string; bias: -1 | 0 | 1 };
  export type CloseLevel = { price: number; swings: number; touches: number; first: number; last: number; strength: 1 | 2 | 3; side: "support" | "resistance" };
  export type PeriodClose = { period: "day" | "week" | "month"; label: string; price: number; time: number };
  export type Session = { id: string; name: string; color: string; start: number; end: number };
  export const SESSIONS: { id: string; name: string; tz: string; open: number; close: number; color: string }[];
  export function swingPivots(bars: Bar[], depth?: number): { i: number; time: number; price: number; kind: "H" | "L" }[];
  export function chartPatterns(bars: Bar[], opts?: { depth?: number; max?: number }): ChartPattern[];
  export type MicroWedge = {
    kind: "microWedgeDown" | "microWedgeUp"; name: string; bias: -1 | 1;
    status: "forming" | "ready" | "breakoutUp" | "breakoutDown" | "failed" | "expired";
    stage: "forming" | "ready" | "broken" | "failed" | "expired"; score: number; reasons: string[];
    start: number; end: number; apex: number; target: number | null; entry: number | null; stop: number | null; tp1: number | null;
    lines: { role: "upper" | "lower" | "path" | "support"; a: P; b: P }[]; label: P;
  };
  export const MICRO_WEDGE_NAMES: Record<MicroWedge["kind"], string>;
  export function microWedges(bars: Bar[], opts?: {
    depth?: number; lookback?: number; impulseAtr?: number; maxImpulseBars?: number; readyScore?: number; max?: number; levels?: number[];
  }): MicroWedge[];
  export type ConfluenceItem = { id: "trend" | "hiddenDiv" | "ema200" | "volume"; label: string; ok: boolean; detail: string };
  export type MaRejection = {
    kind: "maRejectBear" | "maRejectBull"; variant: "engulfing" | "star"; name: string; bias: -1 | 1; i: number; time: number; peak: number; ma: number;
    stage: "confirmed" | "failed"; score: number; reasons: string[];
    zone: { start: number; end: number; high: number; low: number }; entry: number; stop: number; target: number;
    checks: ConfluenceItem[]; confluence: number; withTrend: boolean;
  };
  export const MA_REJECTION_NAMES: Record<MaRejection["kind"], string>;
  export const MA_REVERSAL_VARIANTS: Record<"bear" | "bull", Record<MaRejection["variant"], string>>;
  export const CONFLUENCE_LABELS: Record<ConfluenceItem["id"], string>;
  export function mainTrend(bars: Bar[], htfBars?: Bar[]): { state: ("up" | "down" | "side" | null)[]; source: "htf" | "chart" };
  export function confluenceChecklist(bars: Bar[], opts?: { htfBars?: Bar[]; main?: (string | null)[] }):
    { bias: -1 | 1; items: ConfluenceItem[]; count: number } | null;
  export type ConfluenceEpisode = {
    bias: -1 | 1; start: number; end: number; startTime: number; endTime: number; i: number; time: number; count: number;
    items: ConfluenceItem[]; price: number; atr: number; mfe: number | null; mae: number | null;
  };
  export function confluenceHistory(bars: Bar[], opts?: { htfBars?: Bar[]; main?: (string | null)[]; minCount?: number; ahead?: number; from?: number }): ConfluenceEpisode[];
  export function maRejections(bars: Bar[], opts?: {
    period?: number; lookback?: number; tolAtr?: number; rallyAtr?: number; bodyAtr?: number; minScore?: number; max?: number; levels?: number[]; htfBars?: Bar[]; main?: (string | null)[]; trendOnly?: boolean;
  }): MaRejection[];
  export function candlestickPatterns(bars: Bar[], opts?: { doji?: boolean }): CandlePattern[];
  export function closeLevels(bars: Bar[], opts?: { lookback?: number; max?: number; depth?: number }): CloseLevel[];
  export function periodCloses(bars: Bar[]): PeriodClose[];
  export function sessionsBetween(from: number, to: number): Session[];
  export function sessionStatus(now: number): { open: { id: string; name: string; color: string; end: number }[]; next: { name: string; kind: "open" | "close"; at: number } | null };
}

declare module "@qt/core/indicators" {
  export type IndicatorInput = { key: string; label: string; type: string; default: unknown; min?: number; max?: number; options?: string[] };
  export type IndicatorOutput = {
    key: string; label: string; kind: "line" | "histogram"; color: string; dots?: boolean; lineWidth?: number;
    /** 0 solid, 1 dotted, 2 dashed */ lineStyle?: number;
    /** no axis label or title, and no series at all when it has no values (trendline slots) */ quiet?: boolean;
    /** draw on the price pane although the indicator has its own pane */ pane?: "price";
  };
  export type IndicatorDef = {
    id: string; name: string; group?: string; overlay: boolean; levels?: number[];
    inputs?: IndicatorInput[]; outputs?: IndicatorOutput[];
  };
  export type Marker = { time: number; position: string; shape: string; color: string; text?: string };
  export const INDICATORS: IndicatorDef[];
  export const BY_ID: Record<string, IndicatorDef>;
  export function defaults(id: string): Record<string, unknown>;
  export function compute(id: string, bars: Bar[], params?: Record<string, unknown>): Record<string, unknown> & { markers?: Marker[]; priceMarkers?: Marker[] };
  export function ema(src: number[], n: number): number[];
  export function rsiOf(src: number[], n?: number): number[];
}

declare module "@qt/core/rsi-break" {
  /** r: result in units of risk before costs (an open trade: at the last close). end: the bar it ended on, or the last one */
  export type RsiBreakSignal = {
    i: number; time: number; dir: 1 | -1; touches: number; entry: number; stop: number; target: number;
    status: "open" | "tp" | "sl" | "time"; r: number; end: number; endTime: number;
  };
  export const RSI_BREAK_RULE: { rsiLength: number; emaLength: number; atrLength: number; slAtr: number; tpR: number; warmup: number; horizon: number };
  export const RSI_BREAK_TFS: string[];
  /** Per trade in R, after spread and fees: written by scripts/rsi-break-study.mjs. */
  export const RSI_BREAK_STATS: {
    measured: string; from: string;
    byTf: Record<string, { n: number; r: number; t: number; win: number; before: number; after: number; drop: number; markets: Record<string, { n: number; r: number }> }>;
  };
  /** `bars` closed only */
  export function rsiBreakSignals(bars: Bar[], opts?: Partial<typeof RSI_BREAK_RULE> & { /** the main trend at a bar */ gate?: (time: number) => number }): RsiBreakSignal[];
}

declare module "@qt/core/scalp" {
  type Bar = { time: number; open: number; high: number; low: number; close: number; volume?: number };
  export type ScalpStatus = "pending" | "open" | "tp1" | "tp2" | "tp3" | /** the one target of an early entry */ "tp" | "sl" | "cancelled" | "timeout" | "lost";
  /** "confirm": enter once the RSI pivot is confirmed; "early": at the close of the pivot candle, unconfirmed. */
  export type ScalpMode = "confirm" | "early";
  export const EARLY_RR: number;
  export type ScalpTrade = {
    /** taken by mode "early" */ early?: true;
    dir: 1 | -1; name: string; i1: number; i2: number; p1: number; p2: number; r1: number; r2: number; divTime: number;
    /** the divergence's first pivot; with / against the trend at the signal and why */ time1: number; trend: "with" | "against" | "flat"; trendNote: string;
    i: number; time: number; entryType: "market" | "limit"; entry: number; sl: number; tps: number[]; tpSource: ("level" | "swing" | "R")[];
    atr: number; volRatio: number; risk: number; reasons: string[]; status: ScalpStatus; fillTime: number | null; exitTime: number | null;
    hits: number; r: number | null;
    /** where following the trade stands: last closed bar read, bars waited and held, R banked */
    walk: { at: number; wait: number; held: number; done: number };
  };
  /** The trades as signalled, only ever added to; seen: the last closed bar read. */
  export type ScalpBook = { seen: number; trades: ScalpTrade[] };
  export const SCALP_WARMUP: number;
  export const SCALP_NAMES: { buy: string; sell: string };
  export const SCALP_STATUS: Record<ScalpStatus, string>;
  export function hiddenDivScalp(bars: Bar[], opts?: {
    mode?: ScalpMode;
    rsiLength?: number; left?: number; right?: number; minGap?: number; maxGap?: number; minDiff?: number;
    trend?: "ema" | "main" | "off"; main?: (string | null)[]; /** the main trend at a bar */ gate?: (time: number) => number; expiry?: number; maxHold?: number; maxRiskAtr?: number;
    warmup?: number; forming?: boolean;
  }): ScalpTrade[];
  export function scalpBook(bars: Bar[], prev: ScalpBook | null, opts?: {
    mode?: ScalpMode; right?: number; trend?: "ema" | "main" | "off"; main?: (string | null)[]; gate?: (time: number) => number; maxRiskAtr?: number; warmup?: number; keep?: number;
  }): { book: ScalpBook; trades: ScalpTrade[] };
  export function scalpStats(trades: ScalpTrade[]): { n: number; closed: number; wins: number; losses: number; totalR: number; avgR: number | null };
  export const WIDE_ATR: number;
  export type PositionSize = { lots: number; riskCash: number; targetCash: number; pct: number; overRisk: boolean };
  export function positionSize(risk: number, o: { balance: number; riskPct: number; contract: number; step?: number; minLot?: number }): PositionSize | null;
}

declare module "@qt/core/signal-test" {
  export type SignalKind = "wave4" | "top" | "waveC" | "resume" | "wedge" | "pattern" | "upthrust" | "spring";
  export type ConfluenceId = "trend" | "hiddenDiv" | "ema200" | "volume";
  export type Signal = {
    kind: SignalKind; key: string; label: string; dir: 1 | -1; hit: number; fail: number; degree?: number;
    time: number; i: number; close: number; base: number; r: number | null;
    score?: number; checks?: Record<ConfluenceId, boolean>; confluence?: number;
    outcome: "hit" | "miss" | "open" | "expired"; at: number | null; resolvedTime: number | null;
  };
  export type KindSummary = { n: number; hit: number; miss: number; open: number; rate: number | null; base: number | null; edge: number | null; bars: number | null; avgR: number | null; totalR: number };
  export type SignalTestResult = { signals: Signal[]; summary: Partial<Record<SignalKind, KindSummary>>; repaints: number; repaintPer100: number | null; steps: number;
    /** readings dropped by kind: price was already past one of their levels when they were first read */ settled: Partial<Record<SignalKind, number>> };
  export type SignalTestOptions = {
    detectors?: ("elliott" | "wedges" | "patterns" | "upthrust")[]; warmup?: number; every?: number; horizon?: number; window?: number;
    upthrust?: { period?: number; htfBars?: Bar[] };
    elliott?: { depth?: number; minAtr?: number; upOnly?: boolean };
    predict?: { topNeedsDivergence?: boolean; topAfter24?: boolean; cAfterB?: boolean };
    onProgress?: (t: number) => void;
  };
  export const SIGNAL_KINDS: Record<SignalKind, string>;
  export const CONFLUENCE_IDS: ConfluenceId[];
  export function signalTest(bars: Bar[], opts?: SignalTestOptions): SignalTestResult;
  export function summarize(signals: Signal[]): Partial<Record<SignalKind, KindSummary>>;
  /** What an Elliott count predicts now, each with the level that proves it right and the one that proves it wrong. */
  export function elliottPredictions(count: import("@qt/core/elliott").ElliottCount | null, opts?: SignalTestOptions["predict"]):
    { kind: "wave4" | "top" | "waveC" | "resume"; key: string; dir: 1 | -1; hit: number; fail: number; label: string }[];
}

declare module "@qt/core/signal-stats" {
  export type SignalId = "structure" | "phase" | "upthrust" | "spring" | "scalp" | "div" | "hiddenDiv" | "candle" | "wedge" | "pattern" | "wave4" | "top" | "waveC" | "resume";
  /** "alone": an edge on its timeframe with none on either neighbouring timeframe. Nothing acts on it. */
  export type Verdict = "edge" | "alone" | "coin" | "worse" | "few";
  /** One measured cell: n readings, the rate that came true, the coin's rate with the same levels (null for the
   * scalp, counted in R), mean result in risk units, z standard errors from the coin, the edge in the first 60% and
   * the last 40% of each history, and [markets with a positive edge, markets]. */
  export type StatCell = { n: number; rate: number; coin: number | null; r: number; z: number; h: [number | null, number | null]; m: [number, number] };
  /** Markets measured on a timeframe and the calendar days they cover, [shortest, longest] market: `days` for the
   * signals read on the newest bars, `structure` for structure breaks (the whole history). */
  export type TfSpan = { markets: number; days: [number, number]; structure: [number, number]; /** e.g. "XAU", "BTC" */ symbols: string[] };
  export type SignalStats = {
    measured: string; candles: number; signals: number; barrierAtr: number; horizon: number;
    /** the newest bars of each market every signal but structure was read on */ bars: number;
    spans: Partial<Record<string, TfSpan>>;
    cells: Record<SignalId, Partial<Record<string, StatCell>>>; all: Record<SignalId, StatCell | null>;
    strong: { strong: StatCell; plain: StatCell }; late: Record<string, StatCell>;
    confluence: Record<"upthrust" | "spring", Partial<Record<string, StatCell>>>;
    elliottRepaintPer100: number | null;
  };
  export const SIGNAL_STATS: SignalStats;
  export const SIGNAL_INFO: Record<SignalId, { label: string; goal: string; layer: string | null }>;
  export const SIGNAL_IDS: SignalId[];
  export const STAT_TFS: string[];
  export const VERDICT_LABEL: Record<Verdict, string>;
  /** Why a lone edge is set aside, in the words the interface shows. */
  export const ALONE_NOTE: string;
  export const MIN_SAMPLE: number;
  export const LAYER_SIGNALS: Record<string, SignalId[]>;
  /** Bars after a structure break during which the measured edge is still there. */
  export const STRUCTURE_LATE_BARS: number;
  export function signalStat(id: SignalId, tf: string): StatCell | null;
  /** A cell's verdict from its own figures (never "alone": that takes the neighbouring timeframes). */
  export function verdictOf(cell: StatCell | null | undefined): Exclude<Verdict, "alone">;
  /** The verdict the chart, the conclusion and the alerts act on: the cell's own, or "alone" for a lone edge. */
  export function signalVerdict(id: SignalId, tf: string): Verdict;
  /** An edge on this timeframe with none on either neighbouring timeframe: more likely luck than a real effect. */
  export function edgeAlone(id: SignalId, tf: string): boolean;
  export function tfSpan(tf: string): TfSpan | null;
  export function statText(cell: StatCell | null | undefined): string;
  export function rejectStat(id: "upthrust" | "spring", tf: string, confluence?: number | null): { cell: StatCell | null; verdict: Verdict; by: "confluence" | "tf" };
  export function layerVerdict(layer: string, tf: string): Verdict | null;
  export function scoreRows(): { id: SignalId; label: string; goal: string; layer: string | null; all: StatCell | null; cells: { tf: string; cell: StatCell | null; verdict: Verdict }[] }[];
  /** A signal that is live now: `strong` a structure break with the RSI past 30 / 70 its way, `confluence` the
   * conditions a reversal candle met, `repaints` a reading that may be redrawn later (never counted). */
  export type ActiveSignal = { id: SignalId; tf: string; dir: 1 | -1; text: string; strong?: boolean; confluence?: number; repaints?: boolean };
  export type JudgedSignal = ActiveSignal & { cell: StatCell | null; verdict: Verdict; stat: string };
  export function conclusion(active: ActiveSignal[]): { state: "none" | "up" | "down" | "mixed"; counted: JudgedSignal[]; ignored: JudgedSignal[] };
}

declare module "@qt/core/backtest" {
  export type Operand = number | string | { line: { t1: number; p1: number; t2: number; p2: number; extend?: "none" | "right" | "both" } };
  export type Condition = { left: Operand; op: string; right: Operand };
  export type Strategy = {
    name?: string;
    indicators?: Record<string, { id: string; params?: Record<string, unknown>; output?: string }>;
    entryLong?: Condition[]; exitLong?: Condition[]; entryShort?: Condition[]; exitShort?: Condition[];
    exitMatch?: "all" | "any"; maxBarsInTrade?: number;
    stopLossPct?: number; takeProfitPct?: number; trailingStopPct?: number;
    initialCapital?: number; positionPct?: number; feePct?: number; slippagePct?: number; spreadPct?: number;
    intrabar?: "worst" | "ohlc" | "magnifier";
  };
  export type Trade = {
    side: "long" | "short"; entryTime: number; exitTime: number; entryPrice: number; exitPrice: number; qty: number;
    pnl: number; pnlPct: number; bars: number; entryReason: string; exitReason: string;
  };
  export type Stats = {
    netProfit: number | null; netProfitPct: number | null; buyHoldPct: number | null; cagrPct: number | null;
    totalTrades: number; winRatePct: number | null; profitFactor: number | null; maxDrawdownPct: number | null;
    avgTradePct: number | null; avgWinPct: number | null; avgLossPct: number | null; largestWin: number | null; largestLoss: number | null;
    sharpe: number | null; sortino: number | null; exposurePct: number | null; feesAndSlippage: string; fills?: string;
  };
  export const OPS: string[];
  export const EXAMPLE_STRATEGIES: Record<string, Strategy>;
  export function backtest(bars: Bar[], strategy: Strategy, opts?: { subBars?: Bar[] | null }): { trades: Trade[]; equity: { time: number; value: number }[]; stats: Stats };
  export function tradesCsv(trades: Trade[]): string;
}
