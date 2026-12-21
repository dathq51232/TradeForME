-- Members who sign in with a code instead of an email: no name, email or phone number is asked for.
--
-- A code is an anonymous account. The Edge Function member-codes makes the code, derives a sign-in from it
-- (packages/shared/src/member-code.js: an address that is a hash of the code, on a domain that takes no mail, and a
-- password that is another hash) and creates the user. The code itself is shown to the admin once and stored nowhere.
-- Everything keyed on auth.uid() (layouts, drawings, alerts, RLS) works for a member as for any other user.
--
-- Sign-up is closed from here on: Supabase Auth may only create a user an admin reserved (private.member_pending) or
-- a listed admin (private.admin_emails). Accounts that exist keep working.
--
-- The end of a membership and its number are also in the user's app_metadata (member_exp, member_no), so the web app
-- reads them from the verified token without a query. app_metadata cannot be changed by the user.

create sequence if not exists private.member_no_seq;

create table if not exists public.members (
  user_id uuid primary key references auth.users on delete cascade,
  no int not null unique,
  note text not null default '' check (length(note) <= 120),   -- the admin's own reminder, never shown to the member
  expires_at timestamptz,                                      -- null: no end
  max_devices int not null default 2 check (max_devices between 1 and 20),
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  code_at timestamptz not null default now()                   -- when the current code was issued
);
alter table public.members enable row level security;
revoke all on public.members from anon, authenticated;
grant select (user_id, no, expires_at, max_devices) on public.members to authenticated;
drop policy if exists "members: read self" on public.members;
create policy "members: read self" on public.members for select to authenticated using (user_id = auth.uid());

-- A user about to be created by member-codes: the only way in while sign-up is closed. Taken by handle_new_user().
create table if not exists private.member_pending (
  email text primary key,
  no int not null,
  note text not null,
  expires_at timestamptz,
  max_devices int not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

-- "M-0042"
create or replace function private.member_label(p_no int) returns text
language sql immutable set search_path = '' as $$
  select 'M-' || lpad(p_no::text, greatest(4, length(p_no::text)), '0');
$$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v private.member_pending;
begin
  delete from private.member_pending where email = new.email returning * into v;
  -- supabase_auth_admin is Supabase Auth itself (the public sign-up API); SQL run by the owner is not held back
  if v.email is null and session_user = 'supabase_auth_admin' and not private.listed_admin(new.email) then
    raise exception 'sign-up is closed: a code from an admin is needed' using errcode = '42501';
  end if;
  insert into public.profiles (id, full_name)
  values (new.id, case when v.email is not null then private.member_label(v.no)
                       else coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)) end);
  if v.email is not null then
    insert into public.members (user_id, no, note, expires_at, max_devices, created_by)
    values (new.id, v.no, v.note, v.expires_at, v.max_devices, v.created_by);
    insert into public.audit_log (actor, action, target, detail)
    values (v.created_by, 'admin.member_create', new.id::text,
            jsonb_build_object('member', private.member_label(v.no), 'expires_at', v.expires_at, 'max_devices', v.max_devices));
  end if;
  return new;
end $$;

-- ---------- sessions (one per signed-in browser) ----------
-- auth.sessions belongs to Supabase Auth and is missing in a bare Postgres, hence the dynamic SQL.

-- Keeps the `p_keep` sessions used last (`p_current` before all others) and ends the rest. An ended session cannot
-- renew its token, so that browser is out within the hour.
create or replace function private.trim_sessions(p_user uuid, p_keep int, p_current uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if to_regclass('auth.sessions') is null then return; end if;
  execute $q$
    delete from auth.sessions where id in (
      select id from auth.sessions where user_id = $1
      order by (id = $2) desc nulls last, coalesce(refreshed_at, created_at at time zone 'utc') desc, id
      offset $3)
  $q$ using p_user, p_current, p_keep;
end $$;

create or replace function private.session_use()
returns table (user_id uuid, devices int, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regclass('auth.sessions') is null then return; end if;
  return query execute $q$
    select s.user_id, count(*)::int, max(coalesce(s.refreshed_at at time zone 'utc', s.created_at))
    from auth.sessions s join public.members m on m.user_id = s.user_id group by s.user_id
  $q$;
end $$;

-- What the login page calls right after a code signed in: refuses an expired membership (all its sessions end), and
-- signs out the browsers unused the longest when there are now more than allowed.
create or replace function public.member_login()
returns table (state text, member_no int, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  m public.members;
  v_session uuid := nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id', '')::uuid;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into m from public.members where user_id = auth.uid();
  if m.user_id is null then return query select 'none'::text, null::int, null::timestamptz; return; end if;
  if m.expires_at <= now() then
    perform private.trim_sessions(m.user_id, 0);
    return query select 'expired'::text, m.no, m.expires_at;
    return;
  end if;
  perform private.trim_sessions(m.user_id, m.max_devices, v_session);
  return query select 'ok'::text, m.no, m.expires_at;
end $$;

-- Every five minutes: ends the sessions of expired members, and any beyond the allowed number (a sign-in that did
-- not go through the login page), and forgets reservations whose user was never created.
create or replace function private.member_sweep() returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select m.user_id, case when m.expires_at <= now() then 0 else m.max_devices end as keep
    from public.members m join private.session_use() u on u.user_id = m.user_id
    where m.expires_at <= now() or u.devices > m.max_devices
  loop
    perform private.trim_sessions(r.user_id, r.keep);
  end loop;
  delete from private.member_pending where created_at < now() - interval '1 day';
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('qt-members', '*/5 * * * *', 'select private.member_sweep()');
  end if;
end $$;

-- ---------- Edge Function member-codes (service role; p_actor is the signed-in admin it verified) ----------
create or replace function private.require_admin_user(p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = p_user and role = 'admin') then
    raise exception 'Chỉ admin mới làm được việc này' using errcode = '42501';
  end if;
end $$;

-- Lets one user with this address be created; returns the member number it will have.
create or replace function public.member_reserve(p_actor uuid, p_email text, p_note text, p_expires_at timestamptz, p_max_devices int)
returns int language plpgsql security definer set search_path = '' as $$
declare v_no int;
begin
  perform private.require_admin_user(p_actor);
  if p_expires_at <= now() then raise exception 'Hạn dùng phải ở tương lai' using errcode = '22023'; end if;
  if p_max_devices is null or p_max_devices not between 1 and 20 then
    raise exception 'Số thiết bị phải từ 1 đến 20' using errcode = '22023';
  end if;
  v_no := nextval('private.member_no_seq');
  insert into private.member_pending (email, no, note, expires_at, max_devices, created_by)
  values (p_email, v_no, left(trim(coalesce(p_note, '')), 120), p_expires_at, p_max_devices, p_actor);
  return v_no;
end $$;

-- Before a member gets a new code (the old one was lost or passed on): ends every session. Returns the member number.
create or replace function public.member_reissue(p_actor uuid, p_user uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare v_no int;
begin
  perform private.require_admin_user(p_actor);
  update public.members set code_at = now() where user_id = p_user returning no into v_no;
  if v_no is null then raise exception 'Không tìm thấy thành viên' using errcode = 'P0002'; end if;
  perform private.trim_sessions(p_user, 0);
  insert into public.audit_log (actor, action, target, detail)
  values (p_actor, 'admin.member_reissue', p_user::text, jsonb_build_object('member', private.member_label(v_no)));
  return v_no;
end $$;

-- ---------- admin page ----------
create or replace function public.admin_list_members()
returns table (id uuid, no int, note text, created_at timestamptz, code_at timestamptz, expires_at timestamptz, max_devices int,
               devices int, last_used_at timestamptz, locked boolean, telegram boolean, radar_alerts boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_admin();
  return query
  select m.user_id, m.no, m.note, m.created_at, m.code_at, m.expires_at, m.max_devices,
         coalesce(s.devices, 0), greatest(s.last_at, u.last_sign_in_at),
         coalesce(u.banned_until > now(), false), coalesce(p.telegram_chat_id, '') <> '',
         coalesce((select r.alerts_on from public.radar_settings r where r.user_id = m.user_id), false)
  from public.members m
  join auth.users u on u.id = m.user_id
  left join public.profiles p on p.id = m.user_id
  left join private.session_use() s on s.user_id = m.user_id
  order by m.no desc;
end $$;

-- `p_days` more, counted from the current end or from now when that has passed; null: no end.
create or replace function public.admin_extend_member(p_user uuid, p_days int)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_end timestamptz; v_no int;
begin
  perform private.require_admin();
  if p_days is not null and p_days not between 1 and 3650 then
    raise exception 'Số ngày phải từ 1 đến 3650' using errcode = '22023';
  end if;
  update public.members
    set expires_at = case when p_days is null then null
                          else greatest(now(), coalesce(expires_at, now())) + make_interval(days => p_days) end
    where user_id = p_user returning expires_at, no into v_end, v_no;
  if v_no is null then raise exception 'Không tìm thấy thành viên' using errcode = 'P0002'; end if;
  update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('member_no', v_no, 'member_exp', floor(extract(epoch from v_end))::bigint)
    where id = p_user;
  insert into public.audit_log (actor, action, target, detail)
  values (auth.uid(), 'admin.member_extend', p_user::text,
          jsonb_build_object('member', private.member_label(v_no), 'days', p_days, 'expires_at', v_end));
  return v_end;
end $$;

create or replace function public.admin_update_member(p_user uuid, p_note text, p_max_devices int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_no int;
begin
  perform private.require_admin();
  if p_max_devices is null or p_max_devices not between 1 and 20 then
    raise exception 'Số thiết bị phải từ 1 đến 20' using errcode = '22023';
  end if;
  update public.members set note = left(trim(coalesce(p_note, '')), 120), max_devices = p_max_devices
    where user_id = p_user returning no into v_no;
  if v_no is null then raise exception 'Không tìm thấy thành viên' using errcode = 'P0002'; end if;
  perform private.trim_sessions(p_user, p_max_devices);
  insert into public.audit_log (actor, action, target, detail)
  values (auth.uid(), 'admin.member_update', p_user::text,
          jsonb_build_object('member', private.member_label(v_no), 'max_devices', p_max_devices));
end $$;

-- Deleting: a member has no email to type back, the member number is asked for instead.
create or replace function public.admin_delete_user(p_user uuid, p_confirm_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_email text; v_no int; v_typed text := lower(trim(coalesce(p_confirm_email, '')));
begin
  perform private.require_admin();
  if p_user = auth.uid() then raise exception 'Bạn không thể tự xoá tài khoản của mình' using errcode = '42501'; end if;
  select email into v_email from auth.users where id = p_user;
  if v_email is null then raise exception 'Không tìm thấy người dùng' using errcode = 'P0002'; end if;
  if exists (select 1 from public.profiles where id = p_user and role = 'admin') then
    raise exception 'Hạ quyền admin của người này trước khi xoá' using errcode = '42501';
  end if;
  select no into v_no from public.members where user_id = p_user;
  if v_no is not null then
    if v_typed <> lower(private.member_label(v_no)) then raise exception 'Số thành viên xác nhận không khớp' using errcode = '22023'; end if;
  elsif v_typed <> lower(v_email) then
    raise exception 'Email xác nhận không khớp' using errcode = '22023';
  end if;
  delete from auth.users where id = p_user;
  insert into public.audit_log (actor, action, target, detail)
  values (auth.uid(), 'admin.delete_user', p_user::text,
          case when v_no is not null then jsonb_build_object('member', private.member_label(v_no)) else jsonb_build_object('email', v_email) end);
end $$;

-- ---------- what a member cannot do ----------
-- Copy trading needs an MT5 login number and server, which would tell who the member is.
create or replace function private.no_mt5_for_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.members where user_id = new.owner_id) then
    raise exception 'Tài khoản dùng mã không có phần Tài khoản MT5 và Copy Trading' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists mt5_accounts_no_members on public.mt5_accounts;
create trigger mt5_accounts_no_members before insert on public.mt5_accounts
  for each row execute function private.no_mt5_for_members();

-- ---------- grants ----------
revoke all on function public.member_reserve, public.member_reissue from public, anon, authenticated;
grant execute on function public.member_reserve, public.member_reissue to service_role;
revoke all on function public.member_login, public.admin_list_members, public.admin_extend_member, public.admin_update_member
  from public, anon;
grant execute on function public.member_login, public.admin_list_members, public.admin_extend_member, public.admin_update_member
  to authenticated;
revoke all on function private.member_label, private.trim_sessions, private.session_use, private.member_sweep,
  private.require_admin_user, private.no_mt5_for_members from public, anon, authenticated;
