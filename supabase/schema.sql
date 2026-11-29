-- Jalankan sekali di Supabase SQL Editor
create table if not exists public.leaderboard (
  chat text not null,
  player_id text not null,
  jid text not null default '',
  name text not null default '',
  total integer not null default 0,
  games jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (chat, player_id)
);

create or replace function public.add_leaderboard_score(
  p_chat text,
  p_player_id text,
  p_jid text,
  p_name text,
  p_game text,
  p_points integer default 1
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total integer;
begin
  insert into public.leaderboard (chat, player_id, jid, name, total, games, updated_at)
  values (
    p_chat,
    p_player_id,
    coalesce(p_jid, ''),
    coalesce(p_name, ''),
    p_points,
    jsonb_build_object(p_game, p_points),
    now()
  )
  on conflict (chat, player_id) do update
  set
    jid = coalesce(nullif(excluded.jid, ''), leaderboard.jid),
    name = coalesce(nullif(excluded.name, ''), leaderboard.name),
    total = leaderboard.total + p_points,
    games = jsonb_set(
      coalesce(leaderboard.games, '{}'::jsonb),
      array[p_game],
      to_jsonb(coalesce((leaderboard.games ->> p_game)::integer, 0) + p_points),
      true
    ),
    updated_at = now()
  returning total into v_total;

  return v_total;
end;
$$;

-- Migrasi data leaderboard sebelumnya
insert into public.leaderboard (chat, player_id, jid, name, total, games)
values
  ('120363407329844372@g.us', '26788298227726', '26788298227726@lid', 'Marcel', 29, '{"anime": 28, "tebakbendera": 1}'::jsonb),
  ('120363407329844372@g.us', '57956355858508', '57956355858508@lid', 'Rasy', 4, '{"anime": 1, "tebakbendera": 3}'::jsonb)
on conflict (chat, player_id) do nothing;

-- Economy: saldo Rupiah global per pemain (daily reset 12:00 WIB, work cd 2 jam)
create table if not exists public.economy (
  player_id text primary key,
  jid text not null default '',
  name text not null default '',
  balance bigint not null default 0 check (balance >= 0),
  last_daily_at timestamptz,
  last_work_at timestamptz,
  updated_at timestamptz not null default now()
);

create or replace function public.claim_economy_daily(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_amount bigint default 25000
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_period bigint := floor((extract(epoch from v_now) - 18000) / 86400)::bigint;
  v_next_reset timestamptz := to_timestamp((v_period + 1) * 86400 + 18000);
  v_row public.economy%rowtype;
  v_last_period bigint;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  if v_row.last_daily_at is not null then
    v_last_period := floor((extract(epoch from v_row.last_daily_at) - 18000) / 86400)::bigint;
    if v_last_period >= v_period then
      return jsonb_build_object(
        'claimed', false,
        'balance', v_row.balance,
        'next_reset_at', v_next_reset
      );
    end if;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = economy.balance + p_amount,
    last_daily_at = v_now,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'claimed', true,
    'amount', p_amount,
    'balance', v_row.balance,
    'next_reset_at', v_next_reset
  );
end;
$$;

create or replace function public.claim_economy_work(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_amount bigint default 10000,
  p_cooldown_seconds integer default 7200
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.economy%rowtype;
  v_next_work timestamptz;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  if v_row.last_work_at is not null then
    v_next_work := v_row.last_work_at + make_interval(secs => p_cooldown_seconds);
    if v_next_work > v_now then
      return jsonb_build_object(
        'worked', false,
        'balance', v_row.balance,
        'next_work_at', v_next_work
      );
    end if;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = economy.balance + p_amount,
    last_work_at = v_now,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'worked', true,
    'amount', p_amount,
    'balance', v_row.balance,
    'next_work_at', v_now + make_interval(secs => p_cooldown_seconds)
  );
end;
$$;

create or replace function public.adjust_economy_balance(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_delta bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance bigint;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select balance into v_balance
  from public.economy
  where player_id = p_player_id
  for update;

  if v_balance + p_delta < 0 then
    return jsonb_build_object(
      'ok', false,
      'balance', v_balance
    );
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_balance + p_delta,
    updated_at = now()
  where player_id = p_player_id
  returning balance into v_balance;

  return jsonb_build_object(
    'ok', true,
    'balance', v_balance
  );
end;
$$;

create or replace function public.transfer_economy_balance(
  p_from_id text,
  p_from_jid text default '',
  p_from_name text default '',
  p_to_id text default '',
  p_to_jid text default '',
  p_amount bigint default 0,
  p_unlimited boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from_balance bigint := 0;
  v_to_balance bigint := 0;
begin
  if p_amount <= 0 or coalesce(p_to_id, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  if not p_unlimited and p_from_id = p_to_id then
    return jsonb_build_object('ok', false, 'reason', 'SELF_TRANSFER');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_to_id, coalesce(p_to_jid, ''), '')
  on conflict (player_id) do nothing;

  if not p_unlimited then
    insert into public.economy (player_id, jid, name)
    values (p_from_id, coalesce(p_from_jid, ''), coalesce(p_from_name, ''))
    on conflict (player_id) do nothing;

    if p_from_id < p_to_id then
      select balance into v_from_balance from public.economy where player_id = p_from_id for update;
      select balance into v_to_balance from public.economy where player_id = p_to_id for update;
    else
      select balance into v_to_balance from public.economy where player_id = p_to_id for update;
      select balance into v_from_balance from public.economy where player_id = p_from_id for update;
    end if;

    if v_from_balance < p_amount then
      return jsonb_build_object('ok', false, 'reason', 'INSUFFICIENT_BALANCE', 'from_balance', v_from_balance);
    end if;

    update public.economy
    set
      jid = coalesce(nullif(p_from_jid, ''), economy.jid),
      name = coalesce(nullif(p_from_name, ''), economy.name),
      balance = v_from_balance - p_amount,
      updated_at = now()
    where player_id = p_from_id
    returning balance into v_from_balance;
  else
    select balance into v_to_balance from public.economy where player_id = p_to_id for update;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_to_jid, ''), economy.jid),
    balance = v_to_balance + p_amount,
    updated_at = now()
  where player_id = p_to_id
  returning balance into v_to_balance;

  return jsonb_build_object(
    'ok', true,
    'from_balance', v_from_balance,
    'to_balance', v_to_balance,
    'unlimited', p_unlimited
  );
end;
$$;

