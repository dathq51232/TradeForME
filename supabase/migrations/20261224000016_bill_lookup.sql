-- Electricity bills looked up by account code (packages/shared/src/bill-lookup.js, asked by /api/bills/lookup).
-- The lookup itself runs on the web server; here is what it is compared with and how a result is kept.

alter table public.bill_invoices drop constraint if exists bill_invoices_status_source_check;
alter table public.bill_invoices add constraint bill_invoices_status_source_check check (status_source in ('import', 'manual', 'lookup'));

-- What is stored of these accounts: the customer's name and their bills, newest first. Accounts not stored are left out.
create or replace function public.bill_lookup_known(p_codes text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('code', a.code, 'name', c.name, 'bills', coalesce((
      select jsonb_agg(jsonb_build_object('year', i.year, 'month', i.month, 'seq', i.seq, 'amount', i.amount, 'invoice_no', i.invoice_no,
             'pay_status', i.pay_status, 'status_at', i.status_at, 'voided', i.voided_at is not null) order by i.year desc, i.month desc, i.seq desc)
      from public.bill_invoices i where i.account_id = a.id), '[]'::jsonb)))
    from public.bill_accounts a join public.bill_customers c on c.id = a.customer_id where a.code = any (p_codes)), '[]'::jsonb);
end $$;

-- Keeps looked-up bills with the rules of an import, and notes that the status was confirmed now, even when it is the same.
create or replace function public.bill_lookup_save(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  v_result := public.bill_import('Tra mã qua AppotaPay', p_rows); -- refuses everyone but an admin
  update public.bill_invoices i set status_source = 'lookup', status_at = now()
  from jsonb_to_recordset(p_rows) as r(code text, year int, month int, seq int, status text)
  join public.bill_accounts a on a.code = r.code
  where i.account_id = a.id and i.year = r.year and i.month = r.month and i.seq = coalesce(r.seq, 1) and r.status is not null;
  return v_result;
end $$;

revoke all on function public.bill_lookup_known, public.bill_lookup_save from public, anon, authenticated;
grant execute on function public.bill_lookup_known, public.bill_lookup_save to authenticated;
