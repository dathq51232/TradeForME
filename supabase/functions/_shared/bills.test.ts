// Electricity bills (migration 20261224000015_electricity_bills.sql) against the real migrations, in PGlite.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { openDb } from "../../tests/pglite.mjs";

let pg: Awaited<ReturnType<typeof openDb>>;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const BOB = "00000000-0000-0000-0000-0000000000b2";
type Row = Record<string, unknown>;

async function as<T = Row>(user: string, sql: string, params: unknown[] = []) {
  await pg.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', false);`);
  try {
    return (await pg.query(sql, params)).rows as T[];
  } finally {
    await pg.exec("reset role; select set_config('request.jwt.claims', '', false);");
  }
}
const call = async <T>(fn: string, args = "", params: unknown[] = []) => (await as<{ v: T }>(ADMIN, `select public.${fn}(${args}) as v`, params))[0].v;
const load = (rows: Row[]) => call<Record<string, number>>("bill_import", "'f.xlsx', $1", [JSON.stringify(rows)]);
const bill = (code: string, amount: number | null, more: Row = {}) => ({ code, name: `KH ${code}`, phone: "", year: 2026, month: 12, seq: 1, amount, ...more });
const list = (args = "2026, 12") => call<Row[]>("bill_list", args);

before(async () => {
  pg = await openDb();
  await pg.query("insert into private.admin_emails values ($1)", [createHash("sha256").update("boss@example.test").digest("hex")]);
  await pg.exec(`insert into auth.users (id, email) values ('${ADMIN}', 'boss@example.test'), ('${BOB}', 'bob@example.test');
    update public.profiles set role = 'manager' where id = '${BOB}';`);
});

test("only an admin gets in: not a manager, not signed out, and nobody writes to the tables directly", async () => {
  await load([bill("PE01000000001", 850000, { phone: "0912345678", status: "unpaid" })]);
  for (const f of ["bill_list()", "bill_customer_list()", "bill_overview()", "bill_missing(2026, 12)", `bill_customer_history('${BOB}')`,
    "bill_import_check('[]')", "bill_import('', '[]')", "bill_save_customer('{}')", "bill_set_status('{}', 'paid')", "bill_set_void('{}', true)", "bill_note_export(1, 1)",
    "bill_lookup_known('{}')", "bill_lookup_save('[]')"]) {
    await assert.rejects(as(BOB, `select public.${f}`), /Chỉ admin/, f);
  }
  for (const t of ["bill_customers", "bill_accounts", "bill_imports", "bill_invoices", "bill_invoice_log"]) {
    assert.equal((await as(BOB, `select * from public.${t}`)).length, 0, t);
    await assert.rejects(as(ADMIN, `delete from public.${t}`), /permission denied/, t);
  }
  await pg.exec("set role anon");
  try {
    await assert.rejects(pg.query("select public.bill_list()"), /permission denied/);
    await assert.rejects(pg.query("select * from public.bill_customers"), /permission denied/);
  } finally { await pg.exec("reset role"); }
});

test("the same file twice changes nothing; an empty cell erases nothing", async () => {
  const again = await load([bill("PE01000000001", 850000)]);
  assert.deepEqual([again.accounts_new, again.new, again.changed, again.same], [0, 0, 0, 1]);
  const [b] = await list();
  assert.deepEqual([b.phone, b.pay_status, b.amount], ["0912345678", "unpaid", 850000]);
});

test("a corrected amount is taken and the old one kept in the log", async () => {
  assert.equal((await load([bill("PE01000000001", 900000, { status: "paid" })])).changed, 1);
  const [c] = await call<{ id: string }[]>("bill_customer_list");
  const [h] = await call<{ amount: number; changes: { old: Row; new: Row }[] }[]>("bill_customer_history", "$1", [c.id]);
  assert.equal(h.amount, 900000);
  assert.deepEqual(h.changes.map((x) => x.old), [{ amount: 850000, pay_status: "unpaid", voided: false }]);
});

test("accounts of one person (same name and phone) share a customer; a name alone does not join them", async () => {
  await load([bill("PE01000000002", null, { name: "Lê C", phone: "0900000001" }), bill("PE01000000003", null, { name: "lê c", phone: "0900000001" }),
    bill("PE01000000004", null, { name: "Lê C" })]);
  const all = await call<{ name: string; accounts: unknown[] }[]>("bill_customer_list");
  assert.deepEqual(all.filter((c) => c.name === "Lê C").map((c) => c.accounts.length).sort(), [1, 2]);
  assert.equal((await list()).length, 1, "no amount, no bill");
  assert.deepEqual((await call<{ code: string }[]>("bill_missing", "2026, 12")).map((x) => x.code).sort(), ["PE01000000002", "PE01000000003", "PE01000000004"]);
});

test("one bad row and nothing of the file is stored", async () => {
  await assert.rejects(load([bill("PE01000000009", 1000), bill("x", 1000)]), /violates check/);
  await assert.rejects(load([bill("PE01000000009", 1000), bill("PE01000000008", -1)]), /violates check/);
  assert.equal((await list()).length, 1);
  assert.equal((await pg.query("select 1 from public.bill_accounts where code = 'PE01000000009'")).rows.length, 0);
});

test("several bills in a month, open bills across months, and the preview check", async () => {
  await load([bill("PE01000000002", 100, { seq: 1 }), bill("PE01000000002", 200, { seq: 2 }), bill("PE01000000002", 50, { month: 11 })]);
  assert.equal((await list()).length, 3);
  assert.deepEqual((await list("")).map((b) => b.amount).sort(), [100, 200, 50].sort(), "all months, the paid one left out");
  const known = await call<Row[]>("bill_import_check", "$1", [JSON.stringify([bill("PE01000000002", 1, { seq: 2 }), bill("PE01000000004", 1), bill("PE99999999999", 1)])]);
  assert.deepEqual(known.map((k) => [k.code, k.amount]), [["PE01000000002", 200], ["PE01000000004", null]]);
});

test("status by hand, taking out and putting back: totals follow, nothing is deleted, all of it is logged", async () => {
  const ids = (await list()).filter((b) => b.code === "PE01000000002").map((b) => b.id);
  assert.equal(await call("bill_set_status", "$1, 'paid'", [ids]), 2);
  assert.equal(await call("bill_set_status", "$1, 'paid'", [ids]), 0);
  await assert.rejects(call("bill_set_status", "$1, 'free'", [ids]), /violates check/);
  type Overview = { accounts: number; periods: { month: number; n: number; total: number; paid: number }[]; imports: unknown[] };
  const dec = async () => (await call<Overview>("bill_overview")).periods.find((p) => p.month === 12)!;
  assert.deepEqual([(await dec()).n, (await dec()).total, (await dec()).paid], [3, 900300, 900300]);
  assert.equal(await call("bill_set_void", "$1, true", [ids]), 2);
  assert.deepEqual([(await dec()).n, (await dec()).total], [1, 900000]);
  assert.equal((await list()).filter((b) => b.voided).length, 2, "still listed, marked");
  assert.equal(await call("bill_set_void", "$1, false", [ids]), 2);
  assert.equal((await dec()).n, 3);
  const acts = (await pg.query("select action, detail from public.audit_log where action like 'bill.%'")).rows as { action: string; detail: unknown }[];
  for (const a of ["bill.import", "bill.set_status", "bill.void", "bill.restore"]) assert.ok(acts.some((x) => x.action === a), a);
  assert.doesNotMatch(JSON.stringify(acts), /0912345678|Lê C|PE0/, "no personal data where managers can read");
});

test("editing a customer: accounts are added and changed, a code belongs to one customer", async () => {
  const id = await call<string>("bill_save_customer", "$1", [JSON.stringify({ name: " Phạm D ", accounts: [{ code: "PD01000000001", provider: "EVNHANOI" }] })]);
  const get = async () => (await call<{ id: string; name: string; active: boolean; accounts: { id: string; code: string; active: boolean }[] }[]>("bill_customer_list")).find((c) => c.id === id)!;
  assert.equal((await get()).name, "Phạm D");
  const acc = (await get()).accounts[0];
  await call("bill_save_customer", "$1", [JSON.stringify({ id, name: "Phạm D", active: false, accounts: [{ id: acc.id, code: acc.code, active: false }] })]);
  assert.deepEqual([(await get()).active, (await get()).accounts[0].active], [false, false]);
  await assert.rejects(call("bill_save_customer", "$1", [JSON.stringify({ name: "E", accounts: [{ code: "PD01000000001" }] })]), /đã thuộc một khách hàng khác/);
  await assert.rejects(call("bill_save_customer", "$1", [JSON.stringify({ name: " " })]), /Cần có tên/);
});

test("2,000 customers go in and come back in one call each", async () => {
  const rows = Array.from({ length: 2000 }, (_, i) => bill(`PC${String(i).padStart(11, "0")}`, 100000 + i, { month: 10, phone: `09${String(i).padStart(8, "0")}` }));
  const t = performance.now();
  assert.equal((await load(rows)).new, 2000);
  assert.ok(performance.now() - t < 8000, "within the API's time limit");
  const all = await list("2026, 10");
  assert.equal(all.length, 2000);
  assert.equal(all.reduce((a, b) => a + Number(b.amount), 0), 2000 * 100000 + (1999 * 2000) / 2);
});

test("a looked-up bill is stored, confirmed again and marked paid; its source and time say so", async () => {
  const code = "PB00000000077", save = (amount: number, status: string) => call<Record<string, number>>("bill_lookup_save", "$1", [JSON.stringify([bill(code, amount, { status })])]);
  const known = () => call<{ code: string; bills: Row[] }[]>("bill_lookup_known", "$1", [[code, "PB00000000078"]]);
  const row = async () => (await list()).find((b) => b.code === code)!;
  assert.deepEqual(await known(), []);
  assert.equal((await save(61000, "unpaid")).new, 1);
  const first = await row();
  assert.deepEqual([first.amount, first.pay_status, first.status_source], [61000, "unpaid", "lookup"]);
  await call("bill_set_status", "$1, 'unpaid'", [[first.id]]);
  assert.equal((await save(61000, "unpaid")).same, 1);
  const again = await row();
  assert.ok(String(again.status_at) > String(first.status_at), "confirmed later");
  assert.equal((await save(61000, "paid")).changed, 1);
  const [k] = await known();
  assert.deepEqual(k.bills.map((b) => [b.amount, b.pay_status, b.voided]), [[61000, "paid", false]]);
});
