-- Electricity bills ("Hóa đơn điện"), step 1: customers, their electricity accounts and monthly bills, filled from Excel.
-- Admins only: the rows hold other people's names, phones and addresses. RLS lets an admin read; every write goes
-- through the functions below, which check the caller and leave a line in audit_log (counts and ids, no personal data,
-- because managers can read audit_log).
-- All names start with bill_: reconciliation_runs and audit_log already exist for copy trading.
--
-- pay_status is what is known about the bill at the electricity company. Money collected from a customer is another
-- thing and is not recorded here yet.

create table if not exists public.bill_customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  phone text not null default '' check (length(phone) <= 40),
  address text not null default '' check (length(address) <= 400),
  area text not null default '' check (length(area) <= 100),
  note text not null default '' check (length(note) <= 500),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bill_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.bill_customers on delete restrict,
  code text not null unique check (code ~ '^[A-Z0-9]{4,20}$'),
  provider text check (provider in ('EVNHANOI', 'EVNHCMC', 'EVNNPC', 'EVNCPC', 'EVNSPC')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists bill_accounts_customer on public.bill_accounts (customer_id);

create table if not exists public.bill_imports (
  id uuid primary key default gen_random_uuid(),
  actor uuid references auth.users on delete set null,
  at timestamptz not null default now(),
  file_name text not null default '' check (length(file_name) <= 200),
  result jsonb not null default '{}'
);

create table if not exists public.bill_invoices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.bill_accounts on delete restrict,
  year smallint not null check (year between 2000 and 2100),
  month smallint not null check (month between 1 and 12),
  seq smallint not null default 1 check (seq between 1 and 9),   -- some customers are billed several times a month
  amount bigint not null check (amount >= 0),                    -- whole dong; an unknown amount is no row, never 0
  kwh numeric(14, 2) check (kwh >= 0),
  invoice_no text not null default '' check (length(invoice_no) <= 60),
  issued_on date,
  due_on date,
  pay_status text not null default 'unknown' check (pay_status in ('unknown', 'unpaid', 'paid')),
  status_source text check (status_source in ('import', 'manual')),
  status_at timestamptz,
  voided_at timestamptz,                                         -- taken out by the admin; kept, never counted
  import_id uuid references public.bill_imports on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, year, month, seq)
);
create index if not exists bill_invoices_period on public.bill_invoices (year, month);

-- What a bill was before each change of amount, status or void. Written by the trigger only.
create table if not exists public.bill_invoice_log (
  id bigserial primary key,
  invoice_id uuid not null references public.bill_invoices on delete cascade,
  at timestamptz not null default now(),
  actor uuid,
  old jsonb not null,
  new jsonb not null
);
create index if not exists bill_invoice_log_invoice on public.bill_invoice_log (invoice_id);

create or replace function private.bill_log_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.bill_invoice_log (invoice_id, actor, old, new) values (new.id, auth.uid(),
    jsonb_build_object('amount', old.amount, 'pay_status', old.pay_status, 'voided', old.voided_at is not null),
    jsonb_build_object('amount', new.amount, 'pay_status', new.pay_status, 'voided', new.voided_at is not null));
  return new;
end $$;
create or replace trigger bill_invoices_log after update on public.bill_invoices for each row
  when (old.amount is distinct from new.amount or old.pay_status is distinct from new.pay_status
        or (old.voided_at is null) is distinct from (new.voided_at is null))
  execute function private.bill_log_change();

do $$
declare t text;
begin
  foreach t in array array['bill_customers', 'bill_accounts', 'bill_imports', 'bill_invoices', 'bill_invoice_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || ': admin read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_admin()))', t || ': admin read', t);
  end loop;
end $$;

-- ---------- reading (one jsonb each: the API cuts row sets at 1,000) ----------

-- Bills of one month, or with no month: every bill not known to be paid, of all months.
create or replace function public.bill_list(p_year int default null, p_month int default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', i.id, 'customer_id', c.id, 'name', c.name, 'phone', c.phone, 'area', c.area, 'code', a.code, 'provider', a.provider,
      'year', i.year, 'month', i.month, 'seq', i.seq, 'amount', i.amount, 'kwh', i.kwh, 'invoice_no', i.invoice_no,
      'issued_on', i.issued_on, 'due_on', i.due_on, 'pay_status', i.pay_status, 'status_source', i.status_source,
      'status_at', i.status_at, 'voided', i.voided_at is not null, 'updated_at', i.updated_at)
      order by c.name, a.code, i.year, i.month, i.seq)
    from public.bill_invoices i join public.bill_accounts a on a.id = i.account_id join public.bill_customers c on c.id = a.customer_id
    where case when p_year is null then i.pay_status <> 'paid' and i.voided_at is null
               else i.year = p_year and i.month = p_month end), '[]'::jsonb);
end $$;

-- Every customer with their accounts, and per account what is not known to be paid.
create or replace function public.bill_customer_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'phone', c.phone, 'address', c.address, 'area', c.area, 'note', c.note, 'active', c.active,
      'accounts', coalesce(x.accounts, '[]'::jsonb)) order by c.name, c.id)
    from public.bill_customers c left join (
      select a.customer_id, jsonb_agg(jsonb_build_object('id', a.id, 'code', a.code, 'provider', a.provider, 'active', a.active,
               'open_n', coalesce(o.n, 0), 'open_sum', coalesce(o.s, 0)) order by a.code) as accounts
      from public.bill_accounts a left join (
        select account_id, count(*) as n, sum(amount) as s from public.bill_invoices
        where pay_status <> 'paid' and voided_at is null group by account_id) o on o.account_id = a.id
      group by a.customer_id) x on x.customer_id = c.id), '[]'::jsonb);
end $$;

-- One customer's bills of every month, newest first, with what each was before.
create or replace function public.bill_customer_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'code', a.code, 'year', i.year, 'month', i.month, 'seq', i.seq,
      'amount', i.amount, 'kwh', i.kwh, 'pay_status', i.pay_status, 'voided', i.voided_at is not null,
      'changes', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'old', l.old, 'new', l.new) order by l.id)
                           from public.bill_invoice_log l where l.invoice_id = i.id), '[]'::jsonb))
      order by i.year desc, i.month desc, i.seq desc, a.code)
    from public.bill_invoices i join public.bill_accounts a on a.id = i.account_id where a.customer_id = p_customer), '[]'::jsonb);
end $$;

-- Totals of every month that has bills, newest first, the accounts in use, and the last imports.
create or replace function public.bill_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'customers', (select count(*) from public.bill_customers where active),
    'accounts', (select count(*) from public.bill_accounts a join public.bill_customers c on c.id = a.customer_id where a.active and c.active),
    'periods', coalesce((select jsonb_agg(to_jsonb(p) order by p.year desc, p.month desc) from (
      select year, month, count(*) as n, sum(amount) as total,
             count(*) filter (where pay_status = 'paid') as paid_n, coalesce(sum(amount) filter (where pay_status = 'paid'), 0) as paid,
             count(*) filter (where pay_status = 'unpaid') as unpaid_n, coalesce(sum(amount) filter (where pay_status = 'unpaid'), 0) as unpaid,
             count(*) filter (where pay_status = 'unknown') as unknown_n, coalesce(sum(amount) filter (where pay_status = 'unknown'), 0) as unknown
      from public.bill_invoices where voided_at is null group by year, month) p), '[]'::jsonb),
    'imports', coalesce((select jsonb_agg(to_jsonb(m) order by m.at desc) from (
      select id, at, file_name, result from public.bill_imports order by at desc limit 20) m), '[]'::jsonb));
end $$;

-- Accounts in use with no bill for a month: not billed yet, or left out of the file.
create or replace function public.bill_missing(p_year int, p_month int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('code', a.code, 'name', c.name, 'phone', c.phone, 'area', c.area) order by c.name, a.code)
    from public.bill_accounts a join public.bill_customers c on c.id = a.customer_id
    where a.active and c.active and not exists (select 1 from public.bill_invoices i
      where i.account_id = a.id and i.year = p_year and i.month = p_month and i.voided_at is null)), '[]'::jsonb);
end $$;

-- ---------- import ----------

-- What the database already holds for the rows of a file, so the preview can say new / changed / same.
create or replace function public.bill_import_check(p_rows jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('code', r.code, 'year', r.year, 'month', r.month, 'seq', r.seq,
      'name', c.name, 'amount', i.amount, 'pay_status', i.pay_status, 'voided', i.voided_at is not null))
    from jsonb_to_recordset(p_rows) as r(code text, year int, month int, seq int)
    join public.bill_accounts a on a.code = r.code join public.bill_customers c on c.id = a.customer_id
    left join public.bill_invoices i on i.account_id = a.id and i.year = r.year and i.month = r.month and i.seq = coalesce(r.seq, 1)), '[]'::jsonb);
end $$;

-- Takes the checked rows of a file, all or nothing. An empty cell never erases what is stored; the same file twice
-- changes nothing the second time. A new account joins an existing customer when name and phone are both the same.
create or replace function public.bill_import(p_file text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record; v_import uuid; v_account uuid; v_customer uuid; b public.bill_invoices; v_new public.bill_invoices;
  n_accounts int := 0; n_new int := 0; n_changed int := 0; n_same int := 0; v_result jsonb;
begin
  perform private.require_admin();
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception 'Mỗi lần nhập từ 1 đến 5.000 dòng' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('bill_import'));
  insert into public.bill_imports (actor, file_name) values (auth.uid(), left(coalesce(p_file, ''), 200)) returning id into v_import;
  for r in select * from jsonb_to_recordset(p_rows) as x(code text, name text, phone text, address text, area text, provider text,
      year int, month int, seq int, amount bigint, kwh numeric, invoice_no text, issued_on date, due_on date, status text) loop
    select a.id, a.customer_id into v_account, v_customer from public.bill_accounts a where a.code = r.code;
    if v_account is null then
      v_customer := null;
      if coalesce(r.name, '') <> '' and coalesce(r.phone, '') <> '' then
        select c.id into v_customer from public.bill_customers c where lower(c.name) = lower(r.name) and c.phone = r.phone order by c.created_at limit 1;
      end if;
      if v_customer is null then
        insert into public.bill_customers (name, phone, address, area)
        values (coalesce(nullif(r.name, ''), r.code), coalesce(r.phone, ''), coalesce(r.address, ''), coalesce(r.area, '')) returning id into v_customer;
      end if;
      insert into public.bill_accounts (customer_id, code, provider) values (v_customer, r.code, nullif(r.provider, '')) returning id into v_account;
      n_accounts := n_accounts + 1;
    else
      update public.bill_customers c set name = coalesce(nullif(r.name, ''), c.name), phone = coalesce(nullif(r.phone, ''), c.phone),
        address = coalesce(nullif(r.address, ''), c.address), area = coalesce(nullif(r.area, ''), c.area), updated_at = now()
      where c.id = v_customer and (c.name, c.phone, c.address, c.area) is distinct from (coalesce(nullif(r.name, ''), c.name),
        coalesce(nullif(r.phone, ''), c.phone), coalesce(nullif(r.address, ''), c.address), coalesce(nullif(r.area, ''), c.area));
      update public.bill_accounts a set provider = r.provider where a.id = v_account and nullif(r.provider, '') is not null and a.provider is distinct from r.provider;
    end if;

    continue when r.amount is null;
    select * into b from public.bill_invoices i
      where i.account_id = v_account and i.year = r.year and i.month = r.month and i.seq = coalesce(r.seq, 1) for update;
    if b.id is null then
      insert into public.bill_invoices (account_id, year, month, seq, amount, kwh, invoice_no, issued_on, due_on, pay_status, status_source, status_at, import_id)
      values (v_account, r.year, r.month, coalesce(r.seq, 1), r.amount, r.kwh, coalesce(r.invoice_no, ''), r.issued_on, r.due_on,
              coalesce(r.status, 'unknown'), case when r.status is not null then 'import' end, case when r.status is not null then now() end, v_import);
      n_new := n_new + 1;
      continue;
    end if;
    v_new := b;
    v_new.amount := r.amount;
    v_new.kwh := coalesce(r.kwh, b.kwh);
    v_new.invoice_no := coalesce(nullif(r.invoice_no, ''), b.invoice_no);
    v_new.issued_on := coalesce(r.issued_on, b.issued_on);
    v_new.due_on := coalesce(r.due_on, b.due_on);
    v_new.voided_at := null;
    if r.status is not null and r.status <> b.pay_status then
      v_new.pay_status := r.status; v_new.status_source := 'import'; v_new.status_at := now();
    end if;
    if v_new is not distinct from b then
      n_same := n_same + 1;
    else
      update public.bill_invoices i set amount = v_new.amount, kwh = v_new.kwh, invoice_no = v_new.invoice_no, issued_on = v_new.issued_on,
        due_on = v_new.due_on, voided_at = null, pay_status = v_new.pay_status, status_source = v_new.status_source,
        status_at = v_new.status_at, import_id = v_import, updated_at = now() where i.id = b.id;
      n_changed := n_changed + 1;
    end if;
  end loop;
  v_result := jsonb_build_object('rows', jsonb_array_length(p_rows), 'accounts_new', n_accounts, 'new', n_new, 'changed', n_changed, 'same', n_same);
  update public.bill_imports set result = v_result where id = v_import;
  insert into public.audit_log (actor, action, target, detail) values (auth.uid(), 'bill.import', v_import::text, v_result);
  return v_result;
end $$;

-- ---------- editing ----------

-- Creates (no id) or edits a customer. `accounts`: the electricity accounts to add or change; one left out stays as it is.
create or replace function public.bill_save_customer(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_created boolean := v_id is null; r record;
begin
  perform private.require_admin();
  if trim(coalesce(p ->> 'name', '')) = '' then raise exception 'Cần có tên khách hàng' using errcode = '22023'; end if;
  if v_created then
    insert into public.bill_customers (name, phone, address, area, note)
    values (trim(p ->> 'name'), coalesce(p ->> 'phone', ''), coalesce(p ->> 'address', ''), coalesce(p ->> 'area', ''), coalesce(p ->> 'note', ''))
    returning id into v_id;
  else
    update public.bill_customers set name = trim(p ->> 'name'), phone = coalesce(p ->> 'phone', phone), address = coalesce(p ->> 'address', address),
      area = coalesce(p ->> 'area', area), note = coalesce(p ->> 'note', note), active = coalesce((p ->> 'active')::boolean, active), updated_at = now()
    where id = v_id;
    if not found then raise exception 'Không tìm thấy khách hàng' using errcode = 'P0002'; end if;
  end if;
  for r in select * from jsonb_to_recordset(coalesce(p -> 'accounts', '[]'::jsonb)) as x(id uuid, code text, provider text, active boolean) loop
    if exists (select 1 from public.bill_accounts a where a.code = r.code and a.id is distinct from r.id) then
      raise exception 'Mã điện % đã thuộc một khách hàng khác', r.code using errcode = '23505';
    end if;
    if r.id is null then
      insert into public.bill_accounts (customer_id, code, provider) values (v_id, r.code, nullif(r.provider, ''));
    else
      update public.bill_accounts set code = r.code, provider = nullif(r.provider, ''), active = coalesce(r.active, active)
      where id = r.id and customer_id = v_id;
      if not found then raise exception 'Không tìm thấy mã điện' using errcode = 'P0002'; end if;
    end if;
  end loop;
  insert into public.audit_log (actor, action, target, detail)
  values (auth.uid(), case when v_created then 'bill.customer_create' else 'bill.customer_update' end, v_id::text, null);
  return v_id;
end $$;

-- Marks bills paid / unpaid / unknown at the electricity company, by hand. Returns how many changed.
create or replace function public.bill_set_status(p_ids uuid[], p_status text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  update public.bill_invoices set pay_status = p_status, status_source = 'manual', status_at = now(), updated_at = now()
  where id = any (p_ids) and voided_at is null and pay_status <> p_status;
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_log (actor, action, detail) values (auth.uid(), 'bill.set_status', jsonb_build_object('status', p_status, 'n', n));
  end if;
  return n;
end $$;

-- Takes bills out (a wrong file or month) or puts them back. Nothing is deleted.
create or replace function public.bill_set_void(p_ids uuid[], p_void boolean)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_admin();
  update public.bill_invoices set voided_at = case when p_void then now() end, updated_at = now()
  where id = any (p_ids) and (voided_at is not null) <> p_void;
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_log (actor, action, detail)
    values (auth.uid(), case when p_void then 'bill.void' else 'bill.restore' end, jsonb_build_object('n', n));
  end if;
  return n;
end $$;

-- The file itself is made in the admin's browser; this only notes that one was.
create or replace function public.bill_note_export(p_rows int, p_total bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  insert into public.audit_log (actor, action, detail) values (auth.uid(), 'bill.export', jsonb_build_object('rows', p_rows, 'total', p_total));
end $$;

revoke all on function private.bill_log_change from public, anon, authenticated;
revoke all on function public.bill_list, public.bill_customer_list, public.bill_customer_history, public.bill_overview, public.bill_missing,
  public.bill_import_check, public.bill_import, public.bill_save_customer, public.bill_set_status, public.bill_set_void, public.bill_note_export
  from public, anon;
grant execute on function public.bill_list, public.bill_customer_list, public.bill_customer_history, public.bill_overview, public.bill_missing,
  public.bill_import_check, public.bill_import, public.bill_save_customer, public.bill_set_status, public.bill_set_void, public.bill_note_export
  to authenticated;
