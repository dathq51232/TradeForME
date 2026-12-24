// Looks electricity bills up by account code through AppotaPay's bill API (https://docs.appotapay.com/bill/info).
// Only `bill/check` is ever called: it reads what is owed and moves no money. Runs on the server, which holds the keys.
// Same rule as bills.js: what the answer does not say plainly is shown as not known, never as 0 and never as paid.
import { parseCode, parseDate, parseMoney, parsePeriod } from "./bills.js";

export const HOSTS = { sandbox: "https://gateway.dev.appotapay.com", production: "https://gateway.appotapay.com" };
export const MAX_CODES = 10; // of one request; the browser sends longer lists in parts
const AT_ONCE = 5, TIMEOUT_MS = 12_000;

// The letter after P names the power company: [AppotaPay's service code, our provider key].
const COMPANY = { A: ["EVNNPC", "EVNNPC"], B: ["EVNSPC", "EVNSPC"], C: ["EVNCPC", "EVNCPC"], D: ["EVNHN", "EVNHANOI"], E: ["EVNHCM", "EVNHCMC"] };
export const companyOf = (code) => (/^P[A-E]\d{11}$/.test(code) ? COMPANY[code[1]] : null);
/** The sandbox belongs to everybody: only codes nobody can have go there. */
export const isMadeUp = (code) => /^P[A-E]000000\d{5}$/.test(code);

/** Codes typed or pasted in any layout: each once, in order, and what is not a code. */
export function splitCodes(text) {
  const codes = new Set(), bad = new Set();
  for (const s of String(text).split(/[\s,;]+/).filter(Boolean)) {
    const c = parseCode(s);
    if (c && companyOf(c)) codes.add(c); else bad.add(s.slice(0, 30));
  }
  return { codes: [...codes], bad: [...bad] };
}

/** The account from the server's environment; null until every part is set. */
export function readConfig(env) {
  const { APPOTAPAY_ENV: mode, APPOTAPAY_PARTNER_CODE: partner, APPOTAPAY_API_KEY: key, APPOTAPAY_SECRET_KEY: secret } = env;
  return Object.hasOwn(HOSTS, mode ?? "") && partner && key && secret ? { mode, partner, key, secret } : null;
}

const bytes = (s) => new TextEncoder().encode(s);
const b64 = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function hmac(secret, s) {
  const k = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, bytes(s)));
}
export const sign = async (secret, s) => [...await hmac(secret, s)].map((b) => b.toString(16).padStart(2, "0")).join("");
export async function token({ partner, key, secret }, now) {
  const part = (o) => b64(bytes(JSON.stringify(o)));
  const s = `${part({ typ: "JWT", alg: "HS256", cty: "appotapay-api;v=1" })}.${part({ iss: partner, jti: `${key}-${now}`, api_key: key, exp: now + 300 })}`;
  return `${s}.${b64(await hmac(secret, s))}`;
}

const SAY = {
  114: ["unsure", "Mã không đúng, hoặc kỳ mới chưa có hóa đơn"], 115: ["unsure", "Hóa đơn đã hết hạn thu qua AppotaPay; xem ở điện lực"],
  116: ["unsure", "Không có hóa đơn với mã này"], 118: ["paid", "Hóa đơn đã được thanh toán"],
  122: ["none", "Không thấy khoản nợ nào: có thể đã trả, hoặc kỳ mới chưa ra hóa đơn"],
  124: ["unsure", "Thông tin hóa đơn không đúng, kiểm tra lại mã"], 130: ["unsure", "Không tìm thấy khách hàng với mã này"],
  12: ["setup", "Tài khoản AppotaPay không đủ số dư"], 92: ["setup", "AppotaPay chưa cho phép địa chỉ IP của máy chủ"],
  2: ["setup", "AppotaPay báo sai chữ ký: kiểm tra Secret Key"], 11: ["setup", "AppotaPay không nhận ra Partner Code"], 13: ["setup", "Tài khoản AppotaPay đã bị khóa"],
  14: ["setup", "AppotaPay không nhận ra API Key"], 15: ["setup", "API Key chưa kích hoạt hoặc đã bị khóa"], 23: ["setup", "API Key chưa kích hoạt hoặc đã bị khóa"],
};
const text = (v, max) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

/** What AppotaPay answered about `code`, in our terms. `status`: of HTTP; `body`: the parsed JSON, or null. */
export function readAnswer(code, status, body) {
  const out = (state, message, more = {}) => ({ code, state, message, name: "", address: "", bills: [], unread: 0, other: "", ...more });
  const n = body?.errorCode;
  if (n !== 0) {
    if (SAY[n]) return out(...SAY[n]);
    if (status === 401) return out("setup", "AppotaPay từ chối khóa kết nối");
    if (status === 403) return out("setup", "AppotaPay từ chối truy cập: khóa hoặc địa chỉ IP chưa được cấp phép");
    return out("failed", text(body?.message, 200) || `AppotaPay trả lỗi ${status}`);
  }
  if (!Array.isArray(body.billDetail)) return out("failed", "Câu trả lời của AppotaPay thiếu phần hóa đơn");
  const bills = [];
  let unread = 0;
  for (const b of body.billDetail) {
    const amount = parseMoney(b?.amount), at = parsePeriod(b?.period);
    if (!amount || !at?.year) { unread++; continue; }
    bills.push({ year: at.year, month: at.month, amount, invoice_no: text(b.billNumber, 60), issued_on: parseDate(b.billCreated) ?? null, due_on: parseDate(b.billExpiry) ?? null });
  }
  const c = body.customerInfo ?? {}, named = parseCode(c.customerCode) ?? "";
  const more = { name: text(c.customerName, 200), address: text(c.customerAddress, 400), bills, unread, other: named && named !== code ? named : "" };
  if (bills.length) return out("due", "", more);
  return unread ? out("failed", "Có hóa đơn nhưng không đọc được số tiền hoặc kỳ", more) : out("none", SAY[122][1], more);
}

async function ask(cfg, code, fetchFn, now) {
  if (cfg.mode === "sandbox" && !isMadeUp(code)) return readAnswer(code, 0, { errorCode: -1, message: "Chế độ thử nghiệm chỉ nhận mã giả dạng PB000000xxxxx, không gửi mã khách thật" });
  const partnerRefId = `QT${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`, serviceCode = companyOf(code)[0];
  try {
    const res = await fetchFn(`${HOSTS[cfg.mode]}/api/v1/service/bill/check`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "X-APPOTAPAY-AUTH": `Bearer ${await token(cfg, now)}`, "Content-Type": "application/json", Language: "vi" },
      body: JSON.stringify({ partnerRefId, billCode: code, serviceCode, signature: await sign(cfg.secret, `billCode=${code}&partnerRefId=${partnerRefId}&serviceCode=${serviceCode}`) }),
    });
    return readAnswer(code, res.status, await res.json().catch(() => null));
  } catch (e) {
    return readAnswer(code, 0, { errorCode: -1, message: e?.name === "TimeoutError" ? "AppotaPay không trả lời kịp" : "Không kết nối được AppotaPay" });
  }
}

/** Asks for each code once, a few at a time and without retrying: a lookup may be charged for. Stops when the account itself is refused. */
export async function lookupCodes(cfg, codes, fetchFn = fetch, now = Math.floor(Date.now() / 1000)) {
  const answers = [];
  for (let i = 0; i < codes.length; i += AT_ONCE) {
    const got = await Promise.all(codes.slice(i, i + AT_ONCE).map((c) => ask(cfg, c, fetchFn, now)));
    answers.push(...got);
    const refused = got.find((a) => a.state === "setup");
    if (refused) { answers.push(...codes.slice(i + AT_ONCE).map((code) => ({ ...refused, code }))); break; }
  }
  return answers;
}

/**
 * Sets an answer beside what is stored of the account (an entry of bill_lookup_known, or undefined). Each row:
 * { data: import row, was: the stored bill or undefined, kind: "new" | "changed" | "same" | "conflict" }; a conflict must not be saved.
 */
export function compare(answer, known) {
  const held = known?.bills ?? [];
  const own = known ? { name: "", address: "" } : { name: answer.name, address: answer.address }; // the admin's own wording stays
  const row = (b, seq, was, status) => {
    const data = { code: answer.code, ...own, phone: "", area: "", provider: companyOf(answer.code)?.[1] ?? "", ...b, seq, status };
    return { data, was, kind: !was ? "new" : was.voided || was.amount !== b.amount || was.pay_status !== status ? "changed" : "same" };
  };
  if (answer.state === "paid") { // it names no bill, so the newest stored one is meant
    const last = held.find((b) => !b.voided);
    return last ? [row({ year: last.year, month: last.month, amount: last.amount, invoice_no: "", issued_on: null, due_on: null }, last.seq, last, "paid")] : [];
  }
  if (answer.state !== "due") return [];
  const free = new Set(held), used = new Map(), found = new Map();
  const inMonth = (b) => [...free].filter((h) => h.year === b.year && h.month === b.month);
  // by bill number first, so that of two bills in one month each finds its own
  for (const same of [(b, h) => b.invoice_no && h.invoice_no === b.invoice_no, (b, h) => h.amount === b.amount, (b, h) => !h.invoice_no]) {
    for (const b of answer.bills) {
      if (found.has(b)) continue;
      const h = inMonth(b).find((x) => same(b, x));
      if (h) { found.set(b, h); free.delete(h); }
    }
  }
  return answer.bills.map((b) => {
    const was = found.get(b);
    if (was) return row(b, was.seq, was, "unpaid");
    const [clash] = inMonth(b);
    if (clash) return { ...row(b, clash.seq, clash, "unpaid"), kind: "conflict" };
    const key = `${b.year}-${b.month}`;
    const seq = 1 + Math.max(used.get(key) ?? 0, ...held.filter((h) => h.year === b.year && h.month === b.month).map((h) => h.seq));
    used.set(key, seq);
    return row(b, seq, undefined, "unpaid");
  });
}
