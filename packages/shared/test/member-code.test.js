import { test } from "node:test";
import assert from "node:assert/strict";
import { codeLogin, formatCode, memberLabel, newCode, normalizeCode } from "../src/member-code.js";

test("a new code has 80 random bits in a form that is easy to read out", () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const c = newCode();
    assert.match(c, /^QT(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
    assert.equal(formatCode(normalizeCode(c)), c);
    seen.add(c);
  }
  assert.equal(seen.size, 500);
  // every character of the alphabet comes from as many byte values as any other
  const all = Array.from({ length: 16 }, (_, k) => newCode(() => Uint8Array.from({ length: 16 }, (_, i) => k * 16 + i))).join("").replace(/QT|-/g, "");
  const count = {};
  for (const ch of all) count[ch] = (count[ch] ?? 0) + 1;
  assert.deepEqual([Object.keys(count).length, ...new Set(Object.values(count))], [32, 8]);
});

test("a code is read however it was typed; anything else is refused", () => {
  const body = "7K2M9XQ4B3TCVW80";
  for (const t of ["QT-7K2M-9XQ4-B3TC-VW80", " qt 7k2m 9xq4 b3tc vw8o\n", "7K2M9XQ4B3TCVW80", "qt7k2m9xq4b3tcvw80"]) assert.equal(normalizeCode(t), body, t);
  assert.equal(normalizeCode("QT-I111-L111-1111-1111"), "1111111111111111");
  // a code may itself begin with QT
  assert.equal(normalizeCode("QT-QTAA-0000-0000-0000"), "QTAA000000000000");
  assert.equal(normalizeCode("QTAA-0000-0000-0000"), "QTAA000000000000");
  for (const t of ["", null, undefined, "QT-7K2M", "QT-7K2M-9XQ4-B3TC-VW8U", "QT-7K2M-9XQ4-B3TC-VW800", "ai@example.com"]) assert.equal(normalizeCode(t), null, String(t));
});

test("the sign-in made from a code is stable, fits Supabase Auth and does not show the code", async () => {
  const a = await codeLogin("QT-7K2M-9XQ4-B3TC-VW80"), b = await codeLogin("7k2m9xq4b3tcvw8o"), c = await codeLogin("QT-7K2M-9XQ4-B3TC-VW81");
  assert.deepEqual(a, b);
  assert.notEqual(a.email, c.email);
  assert.notEqual(a.password, c.password);
  assert.match(a.email, /^[0-9a-f]{40}@member\.quant-terminal\.internal$/);
  assert.ok(a.password.length <= 72 && /[a-z]/.test(a.password) && /[A-Z]/.test(a.password) && /\d/.test(a.password) && /[^A-Za-z0-9]/.test(a.password));
  assert.ok(!a.password.includes(a.email.slice(0, 16)), "the address does not give the password away");
  assert.ok(!JSON.stringify(a).toUpperCase().includes("7K2M"));
  assert.equal(await codeLogin("not a code"), null);
});

test("member numbers", () => {
  assert.equal(memberLabel(42), "M-0042");
  assert.equal(memberLabel(12345), "M-12345");
});
