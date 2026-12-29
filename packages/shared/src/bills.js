// Electricity bills: reads the rows of an Excel sheet, adds bills up and writes them as text. No I/O.
// Rule throughout: what cannot be read is an error or a warning on its row, never a 0 and never a guess.

export const PROVIDERS = {
  EVNHANOI: "EVN Hà Nội", EVNHCMC: "EVN TP.HCM", EVNNPC: "EVN miền Bắc", EVNCPC: "EVN miền Trung", EVNSPC: "EVN miền Nam",
};
export const PAY_STATUS = { unknown: "Chưa xác minh", unpaid: "Chưa thanh toán", paid: "Đã thanh toán" };
export const MAX_ROWS = 5000;

/** Lower case, no accents, single spaces: "Số Tiền (đ)" -> "so tien d". */
export const plain = (v) => String(v ?? "").toLowerCase().replace(/đ/g, "d").normalize("NFD").replace(/\p{M}/gu, "")
  .replace(/[^a-z0-9]+/g, " ").trim();

// Headers as `plain` gives them. The first column that matches a field wins.
const HEADERS = {
  code: ["ma khach hang", "ma kh", "ma dien", "ma khach hang dien", "ma khach hang dien luc", "ma khach hang evn", "ma pe", "makh", "ma so khach hang"],
  name: ["ten khach hang", "ten", "ho ten", "ho va ten", "khach hang", "ten kh", "chu ho"],
  phone: ["so dien thoai", "dien thoai", "sdt", "phone", "so dt"],
  address: ["dia chi", "dia chi khach hang", "dia chi su dung dien"],
  area: ["khu vuc", "nhom", "nhom khach hang", "tuyen"],
  provider: ["don vi dien luc", "dien luc", "don vi", "nha cung cap"],
  period: ["ky hoa don", "ky", "ky thanh toan", "thang nam", "ky cuoc"],
  month: ["thang"],
  year: ["nam"],
  seq: ["ky trong thang", "ky thu", "so ky"],
  amount: ["so tien", "tien dien", "tong tien", "tien hoa don", "so tien d", "so tien vnd", "thanh tien", "tong tien thanh toan", "tong cong"],
  kwh: ["dien nang tieu thu", "dien nang tieu thu kwh", "san luong", "san luong kwh", "kwh", "dien tieu thu", "so dien"],
  invoice_no: ["so hoa don", "ma hoa don"],
  issued_on: ["ngay phat hanh", "ngay hoa don"],
  due_on: ["han thanh toan", "ngay het han", "han nop"],
  status: ["trang thai", "trang thai nguon", "trang thai thanh toan", "trang thai dien luc", "tinh trang"],
};
export const FIELD_LABEL = {
  code: "Mã điện", name: "Tên", phone: "Điện thoại", address: "Địa chỉ", area: "Khu vực", provider: "Đơn vị điện lực", period: "Kỳ hóa đơn",
  month: "Tháng", year: "Năm", seq: "Kỳ trong tháng", amount: "Số tiền", kwh: "Điện năng", invoice_no: "Số hóa đơn",
  issued_on: "Ngày phát hành", due_on: "Hạn thanh toán", status: "Trạng thái",
};

const blank = (v) => v == null || (typeof v === "string" && v.trim() === "");
const text = (v, max) => (blank(v) ? "" : String(v).trim().replace(/\s+/g, " ").slice(0, max));

/** Whole dong from a cell: 850000, "850.000", "1,250,000 đ". null when empty, NaN when it is not clearly an amount. */
export function parseMoney(v) {
  if (blank(v)) return null;
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0 ? v : NaN;
  const s = String(v).trim().replace(/\s|đồng|vnđ|vnd|đ|₫/gi, "");
  return /^\d+$/.test(s) || /^\d{1,3}(\.\d{3})+$/.test(s) || /^\d{1,3}(,\d{3})+$/.test(s) ? Number(s.replace(/[.,]/g, "")) : NaN;
}

function parseKwh(v) {
  if (blank(v)) return null;
  if (typeof v === "number") return v >= 0 ? Math.round(v * 100) / 100 : NaN;
  let s = String(v).trim().replace(/\s|kwh/gi, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  return /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 100) / 100 : NaN;
}

const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 2000 && y <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : undefined;
};
/** "YYYY-MM-DD" from a date cell, "24/12/2026" or "2026-12-24"; null when empty, undefined when unreadable. */
export function parseDate(v) {
  if (blank(v)) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  const s = String(v).trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  return m ? iso(+m[1], +m[2], +m[3]) : undefined;
}

const period = (year, month, seq) => (year >= 2000 && year <= 2100 && month >= 1 && month <= 12 ? { year, month, ...(seq ? { seq } : {}) } : undefined);
/** {year, month, seq?} from "12/2026", "T12/2026", "Tháng 12 năm 2026", "2026-12", "Kỳ 2 - 12/2026" or a date cell; a lone 1–9 is {seq}. */
export function parsePeriod(v) {
  if (blank(v)) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : period(v.getUTCFullYear(), v.getUTCMonth() + 1);
  const s = plain(v);
  if (/^(ky )?[1-9]$/.test(s)) return { seq: Number(s.at(-1)) };
  const k = /^(?:ky )?([1-9]) (?:thang |t)?(\d{1,2}) (?:nam )?(\d{4})$/.exec(s);
  if (k) return period(+k[3], +k[2], +k[1]);
  const m = /^(?:ky )?(?:thang |t ?)?(\d{1,2}) (?:nam )?(\d{4})$/.exec(s);
  if (m) return period(+m[2], +m[1]);
  const y = /^(\d{4}) (\d{1,2})$/.exec(s);
  return y ? period(+y[1], +y[2]) : undefined;
}

/** Upper case, no spaces or dashes; null when it cannot be an electricity account code. */
export function parseCode(v) {
  const s = String(v ?? "").toUpperCase().replace(/[\s.-]/g, "");
  return /^[A-Z0-9]{4,20}$/.test(s) ? s : null;
}

// The letter after P names the power company.
const BY_LETTER = { A: "EVNNPC", B: "EVNSPC", C: "EVNCPC", D: "EVNHANOI", E: "EVNHCMC" };
const EVN_CODE = /^P[A-Z]\d{11}$/;

/** Codes typed or pasted as lines, spreadsheet cells or a list, as rows of cells; null when it is one plain value. */
export function splitPaste(text) {
  const s = String(text).replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (/[\n\t]/.test(s)) return s.split("\n").map((l) => l.split("\t").map((c) => c.trim())).filter((r) => r.some(Boolean));
  const parts = s.split(/[\s,;]+/).filter(Boolean);
  return parts.length > 1 && parts.every((p) => EVN_CODE.test(p.toUpperCase())) ? parts.map((p) => [p]) : null;
}

/**
 * Rows of the entry form ({code, name, phone, address}) before saving. `stored`: customer name by code.
 * Each: { state: "empty" | "ok" | "stored" | "error", note, data? }; only the data of "ok" rows may be sent.
 */
export function checkEntries(rows, stored) {
  const seen = new Set();
  return rows.map((r) => {
    if (Object.values(r).every(blank)) return { state: "empty", note: "" };
    if (blank(r.code)) return { state: "error", note: "Thiếu mã khách hàng" };
    const code = parseCode(r.code);
    if (!code) return { state: "error", note: "Mã chỉ gồm chữ và số, từ 4 đến 20 ký tự" };
    if (seen.has(code)) return { state: "error", note: "Mã này đã nhập ở dòng trên" };
    seen.add(code);
    if (stored.has(code)) return { state: "stored", note: `Đã lưu trước đó: ${stored.get(code)}` };
    const usual = EVN_CODE.test(code);
    return {
      state: "ok", note: usual ? "" : "Kiểm tra lại: mã EVN thường gồm P, một chữ và 11 số",
      data: { code, name: text(r.name, 200), phone: parsePhone(r.phone), address: text(r.address, 400), area: "", provider: (usual && BY_LETTER[code[1]]) || "" },
    };
  });
}

/** Digits with the leading 0 that Excel drops from numbers; other text is kept as typed. */
export function parsePhone(v) {
  if (blank(v)) return "";
  const s = String(v).trim();
  const d = s.replace(/[\s.()-]/g, "").replace(/^\+?84(?=\d{9}$)/, "0");
  return /^[1-9]\d{8}$/.test(d) ? "0" + d : /^\d+$/.test(d) ? d : s.slice(0, 40);
}

function parseStatus(v) {
  if (blank(v)) return null;
  const s = plain(v);
  if (["paid", "da thanh toan", "da tra", "da tt", "da nop", "da dong"].includes(s)) return "paid";
  if (["unpaid", "chua thanh toan", "chua tra", "chua tt", "chua nop", "chua dong", "con no", "no"].includes(s)) return "unpaid";
  return ["chua xac minh", "unknown"].includes(s) ? null : undefined;
}

function parseProvider(v) {
  if (blank(v)) return "";
  const s = plain(v), key = s.replace(/ /g, "").toUpperCase();
  if (PROVIDERS[key]) return key;
  return Object.keys(PROVIDERS).find((k) => plain(PROVIDERS[k]) === s);
}

/** Which column holds which field, from the first of the top 20 rows that names a code column. null: no such row. */
export function findHeader(sheet) {
  for (let i = 0; i < Math.min(sheet.length, 20); i++) {
    const heads = sheet[i].map(plain);
    const cols = {};
    for (const [field, names] of Object.entries(HEADERS)) {
      const at = heads.findIndex((h) => names.includes(h));
      if (at >= 0) cols[field] = at;
    }
    if (cols.code != null && Object.keys(cols).length > 1) {
      const used = new Set(Object.values(cols));
      return { row: i, cols, ignored: sheet[i].filter((h, c) => !blank(h) && !used.has(c) && plain(h) !== "stt").map((h) => String(h).trim()) };
    }
  }
  return null;
}

/**
 * The rows of a sheet (array of arrays of cells) as import rows. `fallback`: the month of rows that name none.
 * Returns { rows: [{line, data, errors, warnings}], cols, ignored } or { error }. A row with errors must not be sent.
 */
export function parseSheet(sheet, fallback) {
  const head = findHeader(sheet);
  if (!head) return { error: "Không thấy dòng tiêu đề có cột “Mã khách hàng” và ít nhất một cột khác." };
  const { cols } = head;
  const rows = [], seen = new Map();
  for (let i = head.row + 1; i < sheet.length; i++) {
    const cells = sheet[i];
    const get = (f) => (cols[f] == null ? null : cells[cols[f]]);
    if (cells.every(blank)) continue;
    if (blank(get("code")) && cells.some((c) => typeof c === "string" && /^(tong|cong)( |$)/.test(plain(c)))) continue; // a total line
    const errors = [], warnings = [];
    const code = parseCode(get("code"));
    if (!code) errors.push(blank(get("code")) ? "Thiếu mã điện" : `Mã điện không hợp lệ: ${text(get("code"), 30)}`);
    else if (!EVN_CODE.test(code)) warnings.push("Mã khác dạng thường gặp của EVN (P, một chữ và 11 số)");

    const provider = parseProvider(get("provider"));
    if (provider === undefined) warnings.push(`Không nhận ra đơn vị điện lực “${text(get("provider"), 40)}”, để trống`);
    const data = {
      code: code ?? text(get("code"), 30), name: text(get("name"), 200), phone: parsePhone(get("phone")), address: text(get("address"), 400),
      area: text(get("area"), 100), provider: provider ?? "",
    };

    const amount = parseMoney(get("amount"));
    if (Number.isNaN(amount)) errors.push(`Số tiền không đọc được: ${text(get("amount"), 30)}`);
    else if (amount == null) {
      if (cols.amount != null) warnings.push("Chưa có số tiền: chỉ lưu khách hàng, không tạo hóa đơn");
    } else {
      const p = parsePeriod(get("period"));
      const month = blank(get("month")) ? null : Number(String(get("month")).replace(/\D/g, ""));
      const year = blank(get("year")) ? null : Number(get("year"));
      const own = p?.year ? p : month != null ? period(year ?? fallback?.year, month) : null;
      if (p === undefined) errors.push(`Kỳ hóa đơn không đọc được: ${text(get("period"), 30)}`);
      else if (month != null && !own) errors.push("Tháng hoặc năm không hợp lệ");
      const at = own ?? fallback;
      if (!at) errors.push("Chưa biết hóa đơn của tháng nào");
      const seqCell = blank(get("seq")) ? null : Number(String(get("seq")).replace(/\D/g, ""));
      const seq = seqCell ?? p?.seq ?? 1;
      if (!(Number.isInteger(seq) && seq >= 1 && seq <= 9)) errors.push("Kỳ trong tháng phải từ 1 đến 9");
      const kwh = parseKwh(get("kwh"));
      if (Number.isNaN(kwh)) warnings.push(`Điện năng không đọc được: ${text(get("kwh"), 30)}, để trống`);
      const issued = parseDate(get("issued_on")), due = parseDate(get("due_on")), status = parseStatus(get("status"));
      if (issued === undefined) warnings.push("Ngày phát hành không đọc được, để trống");
      if (due === undefined) warnings.push("Hạn thanh toán không đọc được, để trống");
      if (status === undefined) warnings.push(`Không nhận ra trạng thái “${text(get("status"), 40)}”, giữ nguyên`);
      Object.assign(data, {
        year: at?.year, month: at?.month, seq, amount, kwh: Number.isNaN(kwh) ? null : kwh, invoice_no: text(get("invoice_no"), 60),
        issued_on: issued ?? null, due_on: due ?? null, status: status ?? null,
      });
      if (amount === 0) warnings.push("Số tiền là 0");
    }
    if (code) {
      const key = keyOf(data);
      if (seen.has(key)) {
        errors.push(data.amount == null ? `Trùng mã với dòng ${seen.get(key)}`
          : `Trùng mã và kỳ với dòng ${seen.get(key)}. Nếu tháng có nhiều hóa đơn, thêm cột “Kỳ trong tháng”`);
      } else seen.set(key, i + 1);
    }
    rows.push({ line: i + 1, data, errors, warnings });
  }
  if (rows.length > MAX_ROWS) return { error: `File có ${rows.length} dòng; mỗi lần nhập tối đa ${MAX_ROWS}.` };
  return { rows, cols, ignored: head.ignored };
}

/** Identity of a bill: account and month (and which bill of that month). */
export const keyOf = (r) => (r.year ? `${r.code}|${r.year}|${r.month}|${r.seq ?? 1}` : r.code);

/** What an import row will do, given the matching entry of bill_import_check (undefined: the account is new). */
export function outcome(data, known) {
  if (data.amount == null) return known ? "customer" : "account";
  if (!known || known.amount == null) return "new";
  if (known.voided) return "restored";
  return Number(known.amount) !== data.amount || (data.status && data.status !== known.pay_status) ? "changed" : "same";
}

/** Count and whole-dong totals of bills. A bill taken out is never counted, one listed twice counts once. */
export function totals(bills) {
  const t = { n: 0, total: 0, paid_n: 0, paid: 0, unpaid_n: 0, unpaid: 0, unknown_n: 0, unknown: 0 };
  const seen = new Set();
  for (const b of bills) {
    if (b.voided || seen.has(b.id)) continue;
    seen.add(b.id);
    t.n++;
    t.total += b.amount;
    t[b.pay_status] += b.amount;
    t[`${b.pay_status}_n`]++;
  }
  return t;
}

export const periodLabel = (b) => `${String(b.month).padStart(2, "0")}/${b.year}${b.seq > 1 ? ` · kỳ ${b.seq}` : ""}`;

/** A cell safe to paste into a spreadsheet: no tab or line break, and text that would start a formula stays text. */
const cell = (v) => {
  const s = String(v ?? "").replace(/[\t\r\n]+/g, " ");
  return typeof v !== "number" && /^[=+\-@]/.test(s) ? `'${s}` : s;
};
const tsv = (rows) => rows.map((r) => r.map(cell).join("\t")).join("\n");

/** Tab-separated table with a header, for Excel / Google Sheets. Amounts are bare digits so they paste as numbers. */
export const toTable = (bills) => tsv([
  ["Tên khách hàng", "Mã điện", "Kỳ", "Số tiền", "Trạng thái điện lực"],
  ...bills.map((b) => [b.name, b.code, periodLabel(b), b.amount, PAY_STATUS[b.pay_status]]),
]);
export const toCodes = (bills) => tsv(bills.map((b) => [b.code, b.amount]));
/** The export's detail sheet: header, one row per bill, a total line. `parseSheet` reads it back unchanged. */
export const toSheet = (bills) => [
  ["STT", "Tên khách hàng", "Số điện thoại", "Khu vực", "Mã khách hàng", "Đơn vị điện lực", "Kỳ hóa đơn", "Kỳ trong tháng", "Số hóa đơn",
    "Điện năng tiêu thụ (kWh)", "Số tiền", "Hạn thanh toán", "Trạng thái điện lực"],
  ...bills.map((b, i) => [i + 1, b.name, b.phone, b.area, b.code, PROVIDERS[b.provider] ?? "", periodLabel({ ...b, seq: 1 }), b.seq, b.invoice_no,
    b.kwh, b.amount, b.due_on ? b.due_on.split("-").reverse().join("/") : "", PAY_STATUS[b.pay_status]]),
  [null, "TỔNG CỘNG", null, null, null, null, null, null, null, null, totals(bills).total, null, null],
];

/** Lines to paste into a chat, with the total last. */
export const toText = (bills) => [
  ...bills.map((b) => `${b.name} · ${b.code} · ${periodLabel(b)}: ${b.amount.toLocaleString("vi-VN")}đ`),
  "", `TỔNG ${bills.length} hóa đơn: ${totals(bills).total.toLocaleString("vi-VN")}đ`,
].join("\n");
