import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { compare, lookupCodes, readAnswer, readConfig, sign, splitCodes, token } from "../src/bill-lookup.js";

const A = "PB00000000001", B = "PB00000000002";
const cfg = { mode: "production", partner: "P", key: "K", secret: "S" };
const ok = (bills, customerInfo = {}) => ({ errorCode: 0, message: "Thành công", billDetail: bills, customerInfo });
const bill = (period, amount, billNumber = "") => ({ billNumber, period, amount, billCreated: "", billExpiry: "" });
const stored = (year, month, amount, more = {}) => ({ year, month, seq: 1, amount, invoice_no: "", pay_status: "unpaid", status_at: null, voided: false, ...more });
const due = (...bills) => readAnswer(A, 200, ok(bills));

test("codes come out of any paste once each; the rest is named", () => {
  assert.deepEqual(splitCodes(`pb00000000001, ${A}\n${B};abc PX00000000001 PB123`), { codes: [A, B], bad: ["abc", "PX00000000001", "PB123"] });
});

test("the account needs every part and a known mode", () => {
  const env = { APPOTAPAY_ENV: "sandbox", APPOTAPAY_PARTNER_CODE: "a", APPOTAPAY_API_KEY: "b", APPOTAPAY_SECRET_KEY: "c" };
  assert.equal(readConfig(env).mode, "sandbox");
  for (const k of Object.keys(env)) assert.equal(readConfig({ ...env, [k]: "" }), null, k);
  assert.equal(readConfig({ ...env, APPOTAPAY_ENV: "constructor" }), null);
});

test("signature and token are HMAC-SHA256 as the documentation asks", async () => {
  assert.equal(await sign("S", "billCode=1"), createHmac("sha256", "S").update("billCode=1").digest("hex"));
  const [h, p, s] = (await token(cfg, 1000)).split(".");
  assert.deepEqual(JSON.parse(Buffer.from(p, "base64url")), { iss: "P", jti: "K-1000", api_key: "K", exp: 1300 });
  assert.equal(s, createHmac("sha256", "S").update(`${h}.${p}`).digest("base64url"));
});

test("only a plain answer says owed or paid", () => {
  const state = (body, status = 200) => readAnswer(A, status, body).state;
  assert.equal(state(ok([bill("12/2026", 100000)])), "due");
  assert.equal(state({ errorCode: 118 }), "paid");
  assert.equal(state({ errorCode: 122 }), "none");
  assert.equal(state(ok([])), "none");
  assert.equal(state({ errorCode: 114 }), "unsure");
  assert.equal(state({ errorCode: 92 }), "setup");
  assert.equal(state(null, 401), "setup");
  for (const x of [null, {}, { errorCode: 121 }, { errorCode: 91 }, { errorCode: 0 }, { errorCode: "0", billDetail: [] }]) assert.equal(state(x, 500), "failed", JSON.stringify(x));
});

test("an amount or month that cannot be read is no bill", () => {
  for (const b of [bill("12/2026", null), bill("12/2026", 0), bill("12/2026", "abc"), bill("", 5000), bill("13/2026", 5000), null]) {
    const a = readAnswer(A, 200, ok([b]));
    assert.deepEqual([a.state, a.bills.length, a.unread], ["failed", 0, 1], JSON.stringify(b));
  }
  const mixed = readAnswer(A, 200, ok([bill("12/2026", 5000), bill("", 1)], { customerCode: B }));
  assert.deepEqual([mixed.state, mixed.bills.length, mixed.unread, mixed.other], ["due", 1, 1, B]);
});

test("asks only bill/check, with a new reference and a right signature for each code", async () => {
  const seen = [];
  const got = await lookupCodes(cfg, [A, B], async (url, init) => { seen.push([url, JSON.parse(init.body)]); return { status: 200, json: async () => ok([bill("12/2026", 7000)]) }; });
  assert.deepEqual(got.map((a) => [a.code, a.state]), [[A, "due"], [B, "due"]]);
  assert.notEqual(seen[0][1].partnerRefId, seen[1][1].partnerRefId);
  for (const [url, b] of seen) {
    assert.equal(url, "https://gateway.appotapay.com/api/v1/service/bill/check");
    assert.equal(b.serviceCode, "EVNSPC");
    assert.equal(b.signature, createHmac("sha256", "S").update(`billCode=${b.billCode}&partnerRefId=${b.partnerRefId}&serviceCode=EVNSPC`).digest("hex"));
  }
});

test("the shared sandbox never gets a code that could be real", async () => {
  let n = 0;
  const [a] = await lookupCodes({ ...cfg, mode: "sandbox" }, ["PB12345678901"], async () => { n++; });
  assert.deepEqual([n, a.state], [0, "failed"]);
});

test("a dead line is one failed code; a refused account stops the rest", async () => {
  const [x] = await lookupCodes(cfg, [A], async () => { throw new TypeError("fetch failed"); });
  assert.equal(x.state, "failed");
  let n = 0;
  const codes = Array.from({ length: 10 }, (_, i) => `PB0000000000${i}`);
  const all = await lookupCodes(cfg, codes, async () => { n++; return { status: 403, json: async () => ({ errorCode: 92 }) }; });
  assert.deepEqual([n, all.length, all.every((a) => a.state === "setup")], [5, 10, true]);
  assert.deepEqual(all.map((a) => a.code), codes);
});

test("beside what is stored: new, same, changed; the stored name stays", () => {
  const k = (...bills) => ({ code: A, name: "Tên của tôi", bills });
  const answer = readAnswer(A, 200, ok([bill("12/2026", 5000, "N1")], { customerName: "TEN DIEN LUC" }));
  const [n] = compare(answer, undefined);
  assert.deepEqual([n.kind, n.data.name, n.data.provider, n.data.status, n.data.seq], ["new", "TEN DIEN LUC", "EVNSPC", "unpaid", 1]);
  assert.equal(compare(answer, k())[0].data.name, "");
  assert.equal(compare(answer, k(stored(2026, 12, 5000)))[0].kind, "same");
  assert.equal(compare(answer, k(stored(2026, 12, 4000)))[0].kind, "changed");
  assert.equal(compare(answer, k(stored(2026, 12, 5000, { pay_status: "paid" })))[0].kind, "changed");
  assert.equal(compare(answer, k(stored(2026, 11, 5000)))[0].kind, "new");
});

test("two bills in one month keep to their own; another number with another amount is not written over", () => {
  assert.deepEqual(compare(due(bill("12/2026", 1000, "N1"), bill("12/2026", 2000, "N2")), undefined).map((r) => r.data.seq), [1, 2]);
  const both = { code: A, name: "x", bills: [stored(2026, 12, 2000, { seq: 2, invoice_no: "N2" }), stored(2026, 12, 1000, { invoice_no: "N1" })] };
  const [r] = compare(due(bill("12/2026", 2500, "N2")), both);
  assert.deepEqual([r.kind, r.data.seq], ["changed", 2]);
  assert.equal(compare(due(bill("12/2026", 9000, "N9")), { ...both, bills: both.bills.slice(1) })[0].kind, "conflict");
  assert.equal(compare(due(bill("12/2026", 1000, "N9")), { ...both, bills: both.bills.slice(1) })[0].kind, "same", "same amount, only the number differs");
});

test("paid marks the newest stored bill with its own amount; nothing stored, nothing made up; none changes nothing", () => {
  const paid = readAnswer(A, 200, { errorCode: 118 });
  const k = { code: A, name: "x", bills: [stored(2027, 1, 1, { voided: true }), stored(2026, 12, 8000), stored(2026, 11, 7000)] };
  assert.deepEqual(compare(paid, k).map((r) => [r.kind, r.data.month, r.data.amount, r.data.status]), [["changed", 12, 8000, "paid"]]);
  assert.deepEqual(compare(paid, undefined), []);
  assert.deepEqual(compare(readAnswer(A, 200, { errorCode: 122 }), k), []);
});
