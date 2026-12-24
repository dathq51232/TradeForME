import { test } from "node:test";
import assert from "node:assert/strict";
import { checkEntries, outcome, parseMoney, parsePeriod, parsePhone, parseSheet, splitPaste, toCodes, toSheet, toTable, toText, totals } from "../src/bills.js";

const DEC = { year: 2026, month: 12 };

test("money: whole dong, thousands separators; anything unclear is NaN, empty is null", () => {
  for (const [v, want] of [[850000, 850000], ["850.000", 850000], ["1,250,000 đ", 1250000], ["1.250.000 VNĐ", 1250000], ["0", 0]]) assert.equal(parseMoney(v), want, String(v));
  assert.equal(parseMoney(""), null);
  assert.equal(parseMoney(null), null);
  for (const v of ["abc", "-5000", -5000, 1000.5, "12.5", "1.250,50", "1.25.000"]) assert.ok(Number.isNaN(parseMoney(v)), String(v));
});

test("periods in the ways people write them", () => {
  for (const v of ["12/2026", "T12/2026", "Tháng 12/2026", "tháng 12 năm 2026", "2026-12", "12-2026", new Date(Date.UTC(2026, 11, 1))]) assert.deepEqual(parsePeriod(v), DEC, String(v));
  assert.deepEqual(parsePeriod("Kỳ 2 - 12/2026"), { ...DEC, seq: 2 });
  assert.deepEqual(parsePeriod(3), { seq: 3 });
  assert.equal(parsePeriod(""), null);
  for (const v of ["13/2026", "12", "46357", "tháng này"]) assert.equal(parsePeriod(v), undefined, v);
});

test("phones get back the 0 Excel drops", () => {
  assert.equal(parsePhone(912345678), "0912345678");
  assert.equal(parsePhone("+84 912 345 678"), "0912345678");
  assert.equal(parsePhone("0912.345.678"), "0912345678");
  assert.equal(parsePhone(""), "");
});

test("a sheet: title rows above the header, a total line below, unknown columns reported", () => {
  const { rows, ignored, error } = parseSheet([
    ["DANH SÁCH THÁNG 12"], [],
    ["STT", "Tên khách hàng", "Mã khách hàng", "SĐT", "Số tiền", "Trạng thái", "Nợ cũ", "Hạn thanh toán"],
    [1, "Nguyễn Văn A", "pe 0100 0123 456", 912345678, 850000, "Đã thanh toán", 5, "31/12/2026"],
    [2, "Trần Thị B", "PE01000123457", "", "1.250.000", "", null, null],
    [null, null, null, null, null, null, null, null],
    ["", "Tổng cộng", "", "", 2100000, "", "", ""],
  ], DEC);
  assert.equal(error, undefined);
  assert.deepEqual(ignored, ["Nợ cũ"]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    line: 4, errors: [], warnings: [],
    data: {
      code: "PE01000123456", name: "Nguyễn Văn A", phone: "0912345678", address: "", area: "", provider: "", ...DEC, seq: 1, amount: 850000, kwh: null,
      invoice_no: "", issued_on: null, due_on: "2026-12-31", status: "paid",
    },
  });
  assert.equal(rows[1].data.status, null, "no status in the file is not 'unpaid'");
});

test("no amount makes a customer, not a bill of 0", () => {
  const { rows } = parseSheet([["Mã KH", "Tên", "Số tiền"], ["PE01000123456", "A", ""]], DEC);
  assert.equal(rows[0].data.amount, undefined);
  assert.match(rows[0].warnings[0], /không tạo hóa đơn/);
  assert.deepEqual(rows[0].errors, []);
});

test("bad rows are named, one by one", () => {
  const { rows } = parseSheet([
    ["Mã KH", "Tên", "Kỳ", "Số tiền"],
    ["", "A", "", 1000], ["PE01000123456", "B", "", "abc"], ["PE01000123457", "C", "99/2026", 1000],
    ["PE01000123458", "D", "12/2026", 1000], ["PE01000123458", "D", "12/2026", 1000], ["PE01000123458", "D", "11/2026", 1000], ["PE01000123458", "D", 2, 1000],
  ], DEC);
  assert.deepEqual(rows.map((r) => r.errors.length), [1, 1, 1, 0, 1, 0, 0]);
  assert.match(rows[4].errors[0], /dòng 5/);
  assert.equal(rows[6].data.seq, 2);
  assert.ok(parseSheet([["a", "b"], [1, 2]], DEC).error);
});

test("a month without its year takes the chosen year", () => {
  const { rows } = parseSheet([["Mã KH", "Tháng", "Số tiền"], ["PE01000123456", 11, 1000]], DEC);
  assert.deepEqual([rows[0].data.year, rows[0].data.month], [2026, 11]);
});

test("what an import will do to each row", () => {
  const d = { code: "A", amount: 100, status: null };
  assert.equal(outcome(d, undefined), "new");
  assert.equal(outcome(d, { amount: null }), "new");
  assert.equal(outcome(d, { amount: 100, pay_status: "paid" }), "same");
  assert.equal(outcome(d, { amount: 90, pay_status: "paid" }), "changed");
  assert.equal(outcome({ ...d, status: "unpaid" }, { amount: 100, pay_status: "paid" }), "changed");
  assert.equal(outcome(d, { amount: 100, pay_status: "paid", voided: true }), "restored");
  assert.equal(outcome({ code: "A" }, undefined), "account");
});

const bill = (id, amount, pay_status = "unpaid", more = {}) => ({ id, name: `KH ${id}`, code: `PE${id}`, ...DEC, seq: 1, amount, pay_status, ...more });

test("totals: by status, never twice, never a bill taken out", () => {
  const t = totals([bill(1, 850000), bill(1, 850000), bill(2, 1250000, "paid"), bill(3, 920000, "unknown"), bill(4, 1, "unpaid", { voided: true })]);
  assert.deepEqual(t, { n: 3, total: 3020000, paid_n: 1, paid: 1250000, unpaid_n: 1, unpaid: 850000, unknown_n: 1, unknown: 920000 });
});

test("an exported sheet imports back as the same bills", () => {
  const b = bill("01000123456", 850000, "paid", { phone: "0912345678", area: "Q1", provider: "EVNHCMC", seq: 2, invoice_no: "HD1", kwh: 210.5, due_on: "2026-12-31" });
  const { rows, ignored } = parseSheet(toSheet([b, bill("01000123457", 1000, "unknown")]), { year: 2020, month: 1 });
  assert.deepEqual(ignored, []);
  assert.equal(rows.length, 2, "the total line is not a customer");
  assert.deepEqual(rows[0], { line: 2, errors: [], warnings: [], data: {
    code: "PE01000123456", name: b.name, phone: b.phone, address: "", area: "Q1", provider: "EVNHCMC", ...DEC, seq: 2, amount: 850000, kwh: 210.5,
    invoice_no: "HD1", issued_on: null, due_on: "2026-12-31", status: "paid" } });
  assert.deepEqual([rows[1].data.status, rows[1].warnings], [null, []]);
});

test("copied text: bare digits in tables, no formulas, the total last", () => {
  const list = [bill(1, 850000), bill(2, 1250000, "paid", { name: "=HYPERLINK(1)\tx" })];
  assert.equal(toCodes(list), "PE1\t850000\nPE2\t1250000");
  assert.match(toTable(list).split("\n")[2], /^'=HYPERLINK\(1\) x\tPE2\t12\/2026\t1250000\t/);
  assert.match(toText(list), /TỔNG 2 hóa đơn: 2\.100\.000đ$/);
});

test("codes typed or pasted into the entry boxes", () => {
  assert.equal(splitPaste("PB00000000001"), null);
  assert.equal(splitPaste("PB00 0000 00001"), null, "one code with spaces stays one value");
  assert.equal(splitPaste("Nguyễn Văn A"), null);
  assert.deepEqual(splitPaste("PB00000000001, pb00000000002"), [["PB00000000001"], ["pb00000000002"]]);
  assert.deepEqual(splitPaste("PB00000000001\r\n\r\nPB00000000002\r\n"), [["PB00000000001"], ["PB00000000002"]]);
  assert.deepEqual(splitPaste("PB00000000001\tLê A\t\tThôn 1"), [["PB00000000001", "Lê A", "", "Thôn 1"]]);
  const e = (code, more = {}) => ({ code, name: "", phone: "", address: "", ...more });
  const got = checkEntries([e("pb000 00000001", { name: " Lê  A ", phone: "912345678" }), e(""), e("PB00000000001"), e("", { name: "B" }), e("x!"), e("PE00000000009"), e("AB1234")],
    new Map([["PE00000000009", "Trần C"]]));
  assert.deepEqual(got.map((r) => r.state), ["ok", "empty", "error", "error", "error", "stored", "ok"]);
  assert.deepEqual(got[0].data, { code: "PB00000000001", name: "Lê A", phone: "0912345678", address: "", area: "", provider: "EVNSPC" });
  assert.match(got[5].note, /Trần C/);
  assert.match(got[6].note, /Kiểm tra lại/);
  assert.equal(got[6].data.provider, "");
  assert.ok(got.every((r) => !r.data || !("amount" in r.data)), "an account without a bill, never a 0-dong bill");
});
