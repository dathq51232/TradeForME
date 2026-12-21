-- Alerts follow the signals with a measured track record, and every signal is logged the moment it is read.
--
-- 1. Two new kinds of alert (pattern-cron, on closed candles):
--      structure  a close past the last swing low / high (gãy đáy / phá đỉnh) on a timeframe where such breaks did
--                 better than a coin on real candles (30m and up), with the RSI past 30 / 70 in the break's direction
--      reject     a reversal candle at the slow EMA, on the side and confluence that did better than a coin
--    Small wedges scored like a coin (34.6% against 34.2% on 14,102 breaks): their alert is switched off, and off
--    by default.
--    30m joins the timeframes that can be followed.
-- 2. signal_log: one row per signal, written when the cron first reads it on a closed candle (never rewritten), with
--    the two levels that decide it; a later run records which level price reached first. This is the track record of
--    the readings as they were shown live, free of hindsight and of repainting. Signed-in users can read it.
--
-- Every statement tolerates an object that is already there, so the file can run on a database where it was
-- applied by hand first (production was: db push stopped at the first statement and nothing after it deployed).
alter table public.pattern_alert_settings
  add column if not exists structure boolean not null default true,
  add column if not exists rejects boolean not null default true,
  alter column wedges set default false;
update public.pattern_alert_settings set wedges = false where wedges;

alter table public.pattern_alert_settings drop constraint if exists pattern_alert_settings_timeframes_check;
alter table public.pattern_alert_settings add constraint pattern_alert_settings_timeframes_check
  check (timeframes <@ array['5m', '15m', '30m', '1h', '4h', '1D']);

-- p_events: [{type: 'formed'|'breakout'|'wedge'|'candle'|'structure'|'reject', symbol, tf, key, title, body}]
create or replace function public.pattern_notify(p_events jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e jsonb; s record; v_rows int; v_out jsonb := '[]';
begin
  for e in select * from jsonb_array_elements(coalesce(p_events, '[]')) loop
    for s in
      select p.user_id, pr.telegram_chat_id from public.pattern_alert_settings p join public.profiles pr on pr.id = p.user_id
      where p.enabled and (e ->> 'symbol') = any (p.symbols) and (e ->> 'tf') = any (p.timeframes)
        and case e ->> 'type' when 'formed' then p.formed when 'breakout' then p.breakout
                              when 'wedge' then p.wedges when 'candle' then p.candles
                              when 'structure' then p.structure when 'reject' then p.rejects else false end
    loop
      insert into private.pattern_sent (user_id, key) values (s.user_id, e ->> 'key') on conflict do nothing;
      get diagnostics v_rows = row_count;
      continue when v_rows = 0;
      insert into public.notifications (user_id, level, title, body, link)
      values (s.user_id, 'info', e ->> 'title', e ->> 'body', '/charts?symbol=' || (e ->> 'symbol'));
      if nullif(s.telegram_chat_id, '') is not null then
        v_out := v_out || jsonb_build_object('chat_id', s.telegram_chat_id, 'text', '📐 ' || (e ->> 'title') || E'\n' || coalesce(e ->> 'body', ''));
      end if;
    end loop;
  end loop;
  delete from private.pattern_sent where sent_at < now() - interval '30 days';
  return v_out;
end $$;

-- ========== signal log ==========
create table if not exists public.signal_log (
  id bigint generated always as identity primary key,
  key text not null unique,                 -- symbol|tf|kind|what it is: the same reading is logged once
  symbol text not null,
  tf text not null,
  kind text not null,                       -- structure, phase, upthrust, spring, div, hiddenDiv, candle, wedge, pattern, wave4, top, waveC, resume
  dir smallint not null check (dir in (-1, 1)),
  title text not null,
  emitted_at timestamptz not null,          -- the close of the candle the signal was read on
  price numeric not null,                   -- that candle's close
  hit numeric not null,                     -- the level that proves it right
  fail numeric not null,                    -- the level that proves it wrong
  base numeric not null,                    -- what a coin scores with these two levels
  horizon int not null,                     -- candles it has to reach one of them
  detail jsonb not null default '{}',
  outcome text check (outcome in ('hit', 'miss', 'expired')),
  resolved_at timestamptz,
  r numeric,                                -- in units of its risk: |hit - price| / |fail - price| on a hit, -1 on a miss
  created_at timestamptz not null default now()
);
create index if not exists signal_log_open on public.signal_log (symbol, tf) where outcome is null;
create index if not exists signal_log_kind on public.signal_log (kind, tf, emitted_at desc);
create index if not exists signal_log_symbol on public.signal_log (symbol, emitted_at desc);
alter table public.signal_log enable row level security;
-- market readings, the same for everyone: any signed-in user may read; only the cron's functions write
drop policy if exists "signal_log: signed-in users read" on public.signal_log;
create policy "signal_log: signed-in users read" on public.signal_log for select to authenticated using (true);
revoke all on public.signal_log from anon;
revoke insert, update, delete, truncate on public.signal_log from authenticated;

-- p_events: [{key, symbol, tf, kind, dir, title, emitted_at (unix seconds), price, hit, fail, base, horizon, detail}]
-- A key already logged is left as it was first written. Returns how many were new.
create or replace function public.signal_log_add(p_events jsonb)
returns int
language plpgsql security definer set search_path = '' as $$
declare v_rows int;
begin
  insert into public.signal_log (key, symbol, tf, kind, dir, title, emitted_at, price, hit, fail, base, horizon, detail)
  select e ->> 'key', e ->> 'symbol', e ->> 'tf', e ->> 'kind', (e ->> 'dir')::smallint, e ->> 'title',
         to_timestamp((e ->> 'emitted_at')::double precision), (e ->> 'price')::numeric, (e ->> 'hit')::numeric,
         (e ->> 'fail')::numeric, (e ->> 'base')::numeric, (e ->> 'horizon')::int, coalesce(e -> 'detail', '{}')
  from jsonb_array_elements(coalesce(p_events, '[]')) e
  on conflict (key) do nothing;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- The signals of these (symbol, timeframe) pairs still waiting for a level: p_pairs [{symbol, tf}]
-- -> [{id, symbol, tf, dir, price, hit, fail, horizon, emitted_at (unix seconds)}]
create or replace function public.signal_log_open(p_pairs jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'symbol', s.symbol, 'tf', s.tf, 'dir', s.dir, 'price', s.price,
    'hit', s.hit, 'fail', s.fail, 'horizon', s.horizon, 'emitted_at', extract(epoch from s.emitted_at)::bigint)), '[]')
  from public.signal_log s
  where s.outcome is null and exists (
    select 1 from jsonb_array_elements(coalesce(p_pairs, '[]')) p where p ->> 'symbol' = s.symbol and p ->> 'tf' = s.tf);
$$;

-- p_rows: [{id, outcome: 'hit'|'miss'|'expired', resolved_at (unix seconds), r}]. An outcome is written once.
create or replace function public.signal_log_resolve(p_rows jsonb)
returns int
language plpgsql security definer set search_path = '' as $$
declare v_rows int;
begin
  update public.signal_log s
  set outcome = x ->> 'outcome', resolved_at = to_timestamp((x ->> 'resolved_at')::double precision), r = (x ->> 'r')::numeric
  from jsonb_array_elements(coalesce(p_rows, '[]')) x
  where s.id = (x ->> 'id')::bigint and s.outcome is null and x ->> 'outcome' in ('hit', 'miss', 'expired');
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- The live track record by kind and timeframe (one symbol, or all with null):
-- [{kind, tf, n, hit, miss, expired, open, base, r, since (unix seconds)}]; base and r are means over hits and misses.
create or replace function public.signal_log_stats(p_symbol text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t)), '[]') from (
    select s.kind, s.tf, count(*)::int as n,
      count(*) filter (where s.outcome = 'hit')::int as hit, count(*) filter (where s.outcome = 'miss')::int as miss,
      count(*) filter (where s.outcome = 'expired')::int as expired, count(*) filter (where s.outcome is null)::int as open,
      round(avg(s.base) filter (where s.outcome in ('hit', 'miss')), 4) as base,
      round(avg(s.r) filter (where s.outcome in ('hit', 'miss')), 4) as r,
      extract(epoch from min(s.emitted_at))::bigint as since
    from public.signal_log s
    where p_symbol is null or s.symbol = p_symbol
    group by s.kind, s.tf
  ) t;
$$;

revoke all on function public.signal_log_add, public.signal_log_open, public.signal_log_resolve from public, anon, authenticated;
revoke all on function public.signal_log_stats from public, anon;
grant execute on function public.signal_log_stats to authenticated;
