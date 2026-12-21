// Members who sign in with a code: the Edge Function member-codes and the migration *_member_codes.sql, against the
// real migrations in PGlite, with a stand-in for Supabase Auth that writes auth.users the way it does.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { openDb, rpcAdapter } from "../../tests/pglite.mjs";
import { route } from "./ea.ts";
import { memberCodes, type AuthAdmin, type IssuedCode } from "./members.ts";
import { codeLogin } from "./vendor/member-code.js";

let pg: Awaited<ReturnType<typeof openDb>>;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const BOB = "00000000-0000-0000-0000-0000000000b2";
const passwords = new Map<string, string>();
let failAfter = Infinity;   // Supabase Auth stops answering after this many new users

type Row = Record<string, unknown>;
const one = async <T = Row>(sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows[0] as T;
/** Runs `sql` as a signed-in user, in one of their sessions, then goes back to the superuser. */
async function as<T = Row>(user: string, sql: string, params: unknown[] = [], session = "") {
  await pg.exec(`set role authenticated; select set_config('request.jwt.claims', '${JSON.stringify({ sub: user, role: "authenticated", session_id: session })}', false);`);
  try {
    return (await pg.query(sql, params)).rows as T[];
  } finally {
    await pg.exec("reset role; select set_config('request.jwt.claims', '', false);");
  }
}
/** A sign-up as Supabase Auth's own database user does it: the public API and the admin API both end here. */
async function authInsert(email: string) {
  const id = randomUUID();
  await pg.exec("set session authorization supabase_auth_admin");
  try {
    await pg.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  } finally {
    await pg.exec("set session authorization postgres");   // a plain RESET leaves PGlite on a user without rights
  }
  return id;
}
const admin: AuthAdmin = {
  async createUser(a) {
    if (failAfter-- <= 0) return { data: { user: null }, error: { message: "auth is down" } };
    try {
      const id = await authInsert(String(a.email));
      // Supabase Auth writes app_metadata after the insert
      await pg.query("update auth.users set raw_app_meta_data = $2 where id = $1", [id, JSON.stringify({ provider: "email", ...(a.app_metadata as Row) })]);
      passwords.set(id, String(a.password));
      return { data: { user: { id } }, error: null };
    } catch (e) {
      return { data: { user: null }, error: { message: (e as Error).message } };
    }
  },
  async updateUserById(id, a) {
    await pg.query("update auth.users set email = $2 where id = $1", [id, String(a.email)]);
    passwords.set(id, String(a.password));
    return { data: { user: { id } }, error: null };
  },
};
const post = async (body: unknown, token = `token-${ADMIN}`) => {
  const handler = route((req) => memberCodes(req, {
    db: rpcAdapter(pg), admin, userOf: async (t) => (t.startsWith("token-") ? t.slice(6) : null),
  }));
  const res = await handler(new Request("http://x/member-codes", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as { codes?: IssuedCode[]; error?: string; message?: string } };
};
const create = async (over: Row = {}) => (await post({ action: "create", count: 1, days: 30, maxDevices: 2, note: "", ...over })).body.codes!;
const session = async (user: string, minutesAgo: number) =>
  (await one<{ id: string }>("insert into auth.sessions (user_id, created_at) values ($1, now() - make_interval(mins => $2)) returning id", [user, minutesAgo])).id;
const sessions = async (user: string) => ((await pg.query("select id from auth.sessions where user_id = $1", [user])).rows as { id: string }[]).map((r) => r.id).sort();

before(async () => {
  pg = await openDb();
  await pg.exec(`create role supabase_auth_admin nologin; grant usage on schema auth to supabase_auth_admin; grant all on all tables in schema auth to supabase_auth_admin;
    insert into auth.users (id, email) values ('${ADMIN}', 'boss@example.test'), ('${BOB}', 'bob@example.test');
    update public.profiles set role = 'admin' where id = '${ADMIN}';`);
});

test("only a signed-in admin gets codes, and only for sensible requests", async () => {
  assert.equal((await post({ action: "create", count: 1, days: 30, maxDevices: 2 }, "")).status, 401);
  assert.equal((await post({ action: "create", count: 1, days: 30, maxDevices: 2 }, "stolen")).status, 401);
  const no = await post({ action: "create", count: 1, days: 30, maxDevices: 2 }, `token-${BOB}`);
  assert.deepEqual([no.status, no.body.message], [403, "Chỉ admin mới làm được việc này"]);
  for (const bad of [{ count: 0 }, { count: 51 }, { count: 1.5 }, { days: 0 }, { days: "30" }, { maxDevices: 0 }, { maxDevices: null }]) {
    assert.equal((await post({ action: "create", count: 1, days: 30, maxDevices: 2, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await post({ action: "other" })).status, 400);
  assert.equal((await one<{ n: number }>("select count(*)::int as n from public.members")).n, 0);
});

test("creating: anonymous accounts that carry a number and an end, and no trace of the code", async () => {
  const codes = await create({ count: 3, note: "  nhóm A " });
  assert.equal(new Set(codes.map((c) => c.code)).size, 3);
  assert.deepEqual(codes.map((c) => Number(c.member.slice(2))).map((n, i, a) => n - a[0]), [0, 1, 2]);
  const c = codes[0], login = (await codeLogin(c.code))!;
  const u = await one<{ email: string; meta: { member_no: number; member_exp: number }; name: string; role: string; end: number; note: string }>(
    `select u.email, u.raw_app_meta_data as meta, p.full_name as name, p.role, extract(epoch from m.expires_at)::int as end, m.note
     from auth.users u join public.profiles p on p.id = u.id join public.members m on m.user_id = u.id where u.id = $1`, [c.user]);
  assert.deepEqual([u.email, u.name, u.role, u.note], [login.email, c.member, "user", "nhóm A"]);
  assert.equal(passwords.get(c.user), login.password);
  assert.equal(u.meta.member_exp, u.end, "the token and the table end at the same second");
  assert.ok(Math.abs(u.end - Date.now() / 1000 - 30 * 86400) < 30);
  // nothing in the database holds the code
  const dump = JSON.stringify([(await pg.query("select * from auth.users")).rows, (await pg.query("select * from public.members")).rows,
    (await pg.query("select * from public.audit_log")).rows, (await pg.query("select * from public.profiles")).rows]).toUpperCase();
  for (const x of codes) assert.ok(!dump.includes(x.code.slice(3)) && !dump.includes(x.code.replace(/-/g, "").slice(2)));
  assert.equal((await one<{ n: number }>("select count(*)::int as n from private.member_pending")).n, 0, "reservations are used up");
  assert.equal((await one<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'admin.member_create' and actor = $1", [ADMIN])).n, 3);
  const [forever] = await create({ days: null });
  assert.equal((await one<{ e: unknown }>("select expires_at as e from public.members where user_id = $1", [forever.user])).e, null);
});

test("codes already made are handed over when Supabase Auth fails half way", async () => {
  failAfter = 2;
  const half = await post({ action: "create", count: 5, days: 30, maxDevices: 2 });
  assert.equal(half.body.codes!.length, 2);
  assert.match(half.body.error!, /2\/5.*auth is down/);
  failAfter = 0;
  assert.equal((await post({ action: "create", count: 1, days: 30, maxDevices: 2 })).status, 502);
  failAfter = Infinity;
});

test("sign-up is closed, except for a reserved member and a listed admin", async () => {
  await assert.rejects(authInsert("stranger@example.test"), /sign-up is closed/);
  assert.equal((await one<{ n: number }>("select count(*)::int as n from auth.users where email = 'stranger@example.test'")).n, 0);
  await pg.exec("insert into private.admin_emails values (encode(extensions.digest('second@example.test', 'sha256'), 'hex'))");
  const id = await authInsert("second@example.test");
  assert.equal((await one<{ role: string }>("select role from public.profiles where id = $1", [id])).role, "admin");
  // nobody but the service role can reserve
  await assert.rejects(as(ADMIN, "select public.member_reserve($1, 'x@y.z', '', null, 2)", [ADMIN]), /permission denied/);
  await assert.rejects(as(BOB, "select public.member_reissue($1, $1)", [ADMIN]), /permission denied/);
});

test("signing in on one browser too many signs out the one unused the longest", async () => {
  const [{ user }] = await create({ maxDevices: 2 });
  const [oldest, , now] = [await session(user, 300), null, await session(user, 0)];
  assert.deepEqual((await as(user, "select state from public.member_login()", [], now)).map((r) => r.state), ["ok"]);
  assert.deepEqual(await sessions(user), [oldest, now].sort(), "two are allowed");
  // the oldest was used a moment ago (its token renewed), so another one is dropped
  const middle = await session(user, 60);
  await pg.query("update auth.sessions set refreshed_at = now() at time zone 'utc' - interval '1 minute' where id = $1", [oldest]);
  await as(user, "select * from public.member_login()", [], now);
  assert.deepEqual(await sessions(user), [oldest, now].sort());
  assert.ok(!(await sessions(user)).includes(middle));
  // the browser signing in always stays, even against ones used later
  const mine = await session(user, 500);
  await as(user, "select * from public.member_login()", [], mine);
  assert.ok((await sessions(user)).includes(mine));
  // a sign-in that skipped the login page is caught by the sweep
  await session(user, 0); await session(user, 0);
  assert.equal((await sessions(user)).length, 4);
  await pg.exec("select private.member_sweep()");
  assert.equal((await sessions(user)).length, 2);
  // other users' sessions are never touched
  await session(BOB, 1); await session(BOB, 2); await session(BOB, 3);
  assert.deepEqual((await as(BOB, "select state from public.member_login()")).map((r) => r.state), ["none"]);
  await pg.exec("select private.member_sweep()");
  assert.equal((await sessions(BOB)).length, 3);
});

test("an expired member is refused and signed out; more days let the same code in again", async () => {
  const [{ user }] = await create();
  await pg.query("update public.members set expires_at = now() - interval '1 hour' where user_id = $1", [user]);
  const s = await session(user, 0);
  assert.deepEqual((await as(user, "select state from public.member_login()", [], s)).map((r) => r.state), ["expired"]);
  assert.deepEqual(await sessions(user), []);
  await session(user, 0);
  await pg.exec("select private.member_sweep()");
  assert.deepEqual(await sessions(user), []);
  await as(ADMIN, "select public.admin_extend_member($1, 7)", [user]);
  const m = await one<{ days: number; same: boolean }>(`select extract(epoch from m.expires_at - now()) / 86400 as days,
    (u.raw_app_meta_data ->> 'member_exp')::bigint = floor(extract(epoch from m.expires_at)) as same
    from public.members m join auth.users u on u.id = m.user_id where m.user_id = $1`, [user]);
  assert.ok(Math.abs(Number(m.days) - 7) < 0.01, "counted from now, not from the old end");
  assert.equal(m.same, true);
  await as(ADMIN, "select public.admin_extend_member($1, 30)", [user]);
  assert.ok(Math.abs(Number((await one<{ d: number }>("select extract(epoch from expires_at - now()) / 86400 as d from public.members where user_id = $1", [user])).d) - 37) < 0.01, "added to what is left");
  await as(ADMIN, "select public.admin_extend_member($1, null)", [user]);
  assert.deepEqual(await one("select m.expires_at, u.raw_app_meta_data -> 'member_exp' as exp, u.raw_app_meta_data ->> 'provider' as provider from public.members m join auth.users u on u.id = m.user_id where m.user_id = $1", [user]),
    { expires_at: null, exp: null, provider: "email" });
  assert.deepEqual((await as(user, "select state from public.member_login()")).map((r) => r.state), ["ok"]);
});

test("a new code replaces the old one, keeps the account and signs every browser out", async () => {
  const [{ user, code, member }] = await create();
  await as(user, "insert into public.watchlists (user_id, name, symbols) values ($1, 'W', '{XAUUSD}')", [user]);
  await session(user, 5);
  const res = await post({ action: "reissue", user });
  const next = res.body.codes![0];
  assert.deepEqual([next.user, next.member], [user, member]);
  assert.notEqual(next.code, code);
  const login = (await codeLogin(next.code))!;
  assert.deepEqual([(await one<{ email: string }>("select email from auth.users where id = $1", [user])).email, passwords.get(user)], [login.email, login.password]);
  assert.deepEqual(await sessions(user), []);
  assert.equal((await as(user, "select symbols from public.watchlists")).length, 1);
  // an email account can never be reset this way
  assert.equal((await post({ action: "reissue", user: BOB })).status, 400);
  assert.equal((await post({ action: "reissue", user: "x" })).status, 400);
  assert.equal((await post({ action: "reissue", user }, `token-${BOB}`)).status, 403);
});

test("the admin list and edits; a member sees only their own end date", async () => {
  const [{ user, member }] = await create({ note: "khách 7" });
  await session(user, 10);
  await assert.rejects(as(BOB, "select * from public.admin_list_members()"), /Chỉ admin/);
  for (const sql of ["public.admin_extend_member($1, 30)", "public.admin_update_member($1, 'x', 9)"]) await assert.rejects(as(user, `select ${sql}`, [user]), /Chỉ admin/);
  const row = (await as(ADMIN, "select * from public.admin_list_members()")).find((r) => r.id === user)!;
  assert.deepEqual([row.note, row.devices, row.max_devices, row.locked], ["khách 7", 1, 2, false]);
  assert.ok(row.last_used_at);
  await as(ADMIN, "select public.admin_update_member($1, 'khách 8', 1)", [user]);
  await assert.rejects(as(ADMIN, "select public.admin_update_member($1, '', 0)", [user]), /Số thiết bị/);
  await as(ADMIN, "select public.admin_set_locked($1, true)", [user]);
  const after = (await as(ADMIN, "select * from public.admin_list_members()")).find((r) => r.id === user)!;
  assert.deepEqual([after.note, after.max_devices, after.locked, after.devices], ["khách 8", 1, true, 0]);
  const own = await as(user, "select no, expires_at from public.members");
  assert.deepEqual(own.map((r) => r.no), [Number(member.slice(2))]);
  await assert.rejects(as(user, "select note from public.members"), /permission denied/);
  await assert.rejects(as(user, "update public.members set expires_at = null"), /permission denied/);
  // deleting asks for the member number
  await assert.rejects(as(ADMIN, "select public.admin_delete_user($1, 'M-9999')", [user]), /không khớp/);
  await as(ADMIN, "select public.admin_delete_user($1, $2)", [user, ` ${member.toLowerCase()} `]);
  assert.equal((await one<{ n: number }>("select count(*)::int as n from public.members where user_id = $1", [user])).n, 0);
});

test("a member has no MT5 account, other users still do", async () => {
  const [{ user }] = await create();
  await assert.rejects(as(user, "select * from public.create_mt5_account('receiver', 'R', 'Srv', 9)"), /không có phần Tài khoản MT5/);
  assert.equal((await as(BOB, "select * from public.create_mt5_account('receiver', 'R', 'Srv', 9)")).length, 1);
});
