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

-- Economy: saldo Rupiah global per pemain (daily reset 12:00 WIB, work cd 10 menit, loan)
create table if not exists public.economy (
  player_id text primary key,
  jid text not null default '',
  name text not null default '',
  balance bigint not null default 0 check (balance >= 0),
  last_daily_at timestamptz,
  last_work_at timestamptz,
  loan_limit bigint not null default 250000,
  loan_principal bigint not null default 0,
  loan_due_at timestamptz,
  loan_interest_days integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.economy
  add column if not exists loan_limit bigint not null default 250000,
  add column if not exists loan_principal bigint not null default 0,
  add column if not exists loan_due_at timestamptz,
  add column if not exists loan_interest_days integer not null default 0,
  add column if not exists loan_boost integer not null default 0,
  add column if not exists luck_charges integer not null default 0,
  add column if not exists rod_tier integer not null default 0,
  add column if not exists last_fish_at timestamptz,
  add column if not exists bank_balance bigint not null default 0,
  add column if not exists bank_interest_at timestamptz,
  add column if not exists padlocks integer not null default 0,
  add column if not exists last_rob_at timestamptz,
  add column if not exists last_robbed_at timestamptz,
  add column if not exists luck_active boolean not null default false,
  add column if not exists luck_active_uses integer not null default 0,
  add column if not exists payout_boost integer not null default 0,
  add column if not exists payout_boost_uses integer not null default 0,
  add column if not exists loan_boost_active boolean not null default false,
  add column if not exists daily_streak integer not null default 0,
  add column if not exists quest_period bigint not null default 0,
  add column if not exists quest_work integer not null default 0,
  add column if not exists quest_fish integer not null default 0,
  add column if not exists quest_game integer not null default 0,
  add column if not exists quest_claimed boolean not null default false;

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
  v_streak integer := 1;
  v_bonus bigint := 0;
  v_total bigint;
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
        'streak', coalesce(v_row.daily_streak, 0),
        'next_reset_at', v_next_reset
      );
    elsif v_last_period = v_period - 1 then
      v_streak := coalesce(v_row.daily_streak, 0) + 1;
    end if;
  end if;

  v_bonus := round(p_amount * least(greatest(v_streak - 1, 0), 10) * 0.10)::bigint;
  v_total := p_amount + v_bonus;

  if coalesce(v_row.payout_boost_uses, 0) > 0 then
    v_total := round(v_total * 1.059)::bigint;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = economy.balance + v_total,
    payout_boost_uses = case when coalesce(v_row.payout_boost_uses, 0) > 0 then v_row.payout_boost_uses - 1 else coalesce(v_row.payout_boost_uses, 0) end,
    daily_streak = v_streak,
    last_daily_at = v_now,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'claimed', true,
    'amount', v_total,
    'base_amount', p_amount,
    'streak_bonus', v_bonus,
    'streak', v_streak,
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
  p_cooldown_seconds integer default 600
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
  v_total bigint;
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

  v_total := p_amount;
  if coalesce(v_row.payout_boost_uses, 0) > 0 then
    v_total := round(p_amount * 1.059)::bigint;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = economy.balance + v_total,
    last_work_at = v_now,
    payout_boost_uses = case when coalesce(v_row.payout_boost_uses, 0) > 0 then v_row.payout_boost_uses - 1 else coalesce(v_row.payout_boost_uses, 0) end,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  perform public.add_economy_quest_progress(p_player_id, 'work', p_jid, p_name);

  return jsonb_build_object(
    'worked', true,
    'amount', v_total,
    'balance', v_row.balance,
    'next_work_at', v_now + make_interval(secs => p_cooldown_seconds)
  );
end;
$$;

create or replace function public.adjust_economy_balance(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_delta bigint default 0,
  p_income boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance bigint;
  v_row public.economy%rowtype;
  v_delta bigint := p_delta;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;
  v_balance := v_row.balance;

  if p_delta < 0 then
    p_income := false;
  end if;

  if p_income and p_delta > 0 and coalesce(v_row.payout_boost_uses, 0) > 0 then
    v_delta := round(p_delta * 1.059)::bigint;
  end if;

  if v_balance + v_delta < 0 then
    return jsonb_build_object(
      'ok', false,
      'balance', v_balance
    );
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_balance + v_delta,
    payout_boost_uses = case when p_income and p_delta > 0 and coalesce(v_row.payout_boost_uses, 0) > 0 then v_row.payout_boost_uses - 1 else coalesce(v_row.payout_boost_uses, 0) end,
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

create or replace function public.get_economy_loan_status(
  p_player_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.economy%rowtype;
  v_overdue_days integer := 0;
  v_new_days integer := 0;
  v_interest bigint := 0;
begin
  select * into v_row from public.economy where player_id = p_player_id;
  if not found then
    return jsonb_build_object(
      'balance', 0,
      'loan_limit', 250000,
      'boosted_limit', 250000,
      'loan_boost', 0,
      'loan_principal', 0,
      'interest', 0,
      'total_due', 0,
      'overdue_days', 0,
      'loan_due_at', null
    );
  end if;

  if v_row.loan_principal > 0 and v_row.loan_due_at is not null and v_now > v_row.loan_due_at then
    v_overdue_days := ceil(extract(epoch from (v_now - v_row.loan_due_at)) / 86400.0)::integer;
  end if;
  v_new_days := greatest(0, v_overdue_days - coalesce(v_row.loan_interest_days, 0));
  if v_row.loan_principal > 0 and v_new_days > 0 then
    v_interest := floor(v_row.loan_principal * 0.05 * v_new_days)::bigint;
  end if;

  return jsonb_build_object(
    'balance', v_row.balance,
    'loan_limit', v_row.loan_limit,
    'boosted_limit', case when coalesce(v_row.loan_boost_active, false) then floor(v_row.loan_limit * 1.89)::bigint else v_row.loan_limit end,
    'loan_boost', coalesce(v_row.loan_boost, 0),
    'loan_boost_active', coalesce(v_row.loan_boost_active, false),
    'loan_principal', v_row.loan_principal,
    'interest', v_interest,
    'total_due', v_row.loan_principal + v_interest,
    'overdue_days', v_overdue_days,
    'loan_due_at', v_row.loan_due_at
  );
end;
$$;

create or replace function public.take_economy_loan(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_amount bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_due timestamptz := v_now + interval '1 day';
  v_row public.economy%rowtype;
  v_boost_used boolean := false;
  v_max_allowed bigint := 0;
begin
  if p_amount <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  if v_row.loan_principal > 0 then
    return jsonb_build_object(
      'ok', false,
      'reason', 'ACTIVE_LOAN',
      'loan_principal', v_row.loan_principal,
      'loan_due_at', v_row.loan_due_at
    );
  end if;

  v_max_allowed := v_row.loan_limit;
  if p_amount > v_row.loan_limit then
    if coalesce(v_row.loan_boost_active, false) then
      v_max_allowed := floor(v_row.loan_limit * 1.89)::bigint;
      if p_amount <= v_max_allowed then
        v_boost_used := true;
      end if;
    end if;

    if not v_boost_used then
      return jsonb_build_object(
        'ok', false,
        'reason', 'EXCEEDS_LIMIT',
        'loan_limit', v_row.loan_limit,
        'boosted_limit', v_max_allowed,
        'loan_boost', coalesce(v_row.loan_boost, 0),
        'loan_boost_active', coalesce(v_row.loan_boost_active, false)
      );
    end if;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance + p_amount,
    loan_principal = p_amount,
    loan_due_at = v_due,
    loan_interest_days = 0,
    loan_boost_active = case when v_boost_used then false else coalesce(v_row.loan_boost_active, false) end,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'amount', p_amount,
    'balance', v_row.balance,
    'loan_limit', v_row.loan_limit,
    'loan_boost', v_row.loan_boost,
    'loan_boost_active', v_row.loan_boost_active,
    'boost_used', v_boost_used,
    'loan_due_at', v_row.loan_due_at
  );
end;
$$;

create or replace function public.repay_economy_loan(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_amount bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.economy%rowtype;
  v_overdue_days integer := 0;
  v_new_days integer := 0;
  v_added_interest bigint := 0;
  v_total_due bigint := 0;
  v_pay bigint := 0;
  v_remaining bigint := 0;
  v_on_time boolean := false;
  v_new_limit bigint := 0;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  if v_row.loan_principal <= 0 then
    return jsonb_build_object(
      'ok', false,
      'reason', 'NO_LOAN',
      'balance', v_row.balance,
      'loan_limit', v_row.loan_limit
    );
  end if;

  if v_row.loan_due_at is not null and v_now > v_row.loan_due_at then
    v_overdue_days := ceil(extract(epoch from (v_now - v_row.loan_due_at)) / 86400.0)::integer;
  end if;
  v_new_days := greatest(0, v_overdue_days - coalesce(v_row.loan_interest_days, 0));
  if v_new_days > 0 then
    v_added_interest := floor(v_row.loan_principal * 0.05 * v_new_days)::bigint;
  end if;
  v_total_due := v_row.loan_principal + v_added_interest;

  if p_amount is null then
    v_pay := v_total_due;
  else
    v_pay := least(p_amount, v_total_due);
  end if;

  if v_pay <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  if v_row.balance < v_pay then
    return jsonb_build_object(
      'ok', false,
      'reason', 'INSUFFICIENT_BALANCE',
      'balance', v_row.balance,
      'total_due', v_total_due,
      'overdue_days', v_overdue_days
    );
  end if;

  v_remaining := v_total_due - v_pay;

  if v_remaining = 0 then
    v_on_time := (v_row.loan_due_at is null or v_now <= v_row.loan_due_at);
    v_new_limit := case
      when v_on_time then least(floor(v_row.loan_limit * 1.25)::bigint, 1000000000000::bigint)
      else v_row.loan_limit
    end;

    update public.economy
    set
      jid = coalesce(nullif(p_jid, ''), economy.jid),
      name = coalesce(nullif(p_name, ''), economy.name),
      balance = v_row.balance - v_pay,
      loan_principal = 0,
      loan_due_at = null,
      loan_interest_days = 0,
      loan_limit = v_new_limit,
      updated_at = v_now
    where player_id = p_player_id
    returning * into v_row;

    return jsonb_build_object(
      'ok', true,
      'paid', v_pay,
      'remaining', 0,
      'paid_off', true,
      'on_time', v_on_time,
      'balance', v_row.balance,
      'loan_limit', v_row.loan_limit
    );
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance - v_pay,
    loan_principal = v_remaining,
    loan_interest_days = v_overdue_days,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'paid', v_pay,
    'remaining', v_row.loan_principal,
    'paid_off', false,
    'on_time', false,
    'balance', v_row.balance,
    'loan_limit', v_row.loan_limit,
    'loan_due_at', v_row.loan_due_at
  );
end;
$$;

create or replace function public.buy_economy_item(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_item_id text default '',
  p_qty integer default 1,
  p_unit_price bigint default 0,
  p_rod_tier integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.economy%rowtype;
  v_total bigint;
begin
  if p_qty <= 0 or p_unit_price <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  if p_rod_tier > 0 and p_qty <> 1 then
    return jsonb_build_object('ok', false, 'reason', 'SINGLE_ONLY');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  if p_rod_tier > 0 and coalesce(v_row.rod_tier, 0) >= p_rod_tier then
    return jsonb_build_object(
      'ok', false,
      'reason', 'ALREADY_OWNED',
      'rod_tier', v_row.rod_tier
    );
  end if;

  v_total := p_unit_price * p_qty;
  if v_row.balance < v_total then
    return jsonb_build_object(
      'ok', false,
      'reason', 'INSUFFICIENT_BALANCE',
      'balance', v_row.balance,
      'total_cost', v_total
    );
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance - v_total,
    loan_boost = case when p_item_id = 'boost_loan' then coalesce(v_row.loan_boost, 0) + p_qty else coalesce(v_row.loan_boost, 0) end,
    luck_charges = case when p_item_id = 'boost_luck' then coalesce(v_row.luck_charges, 0) + p_qty else coalesce(v_row.luck_charges, 0) end,
    payout_boost = case when p_item_id = 'boost_payout' then coalesce(v_row.payout_boost, 0) + p_qty else coalesce(v_row.payout_boost, 0) end,
    padlocks = case when p_item_id = 'padlock' then coalesce(v_row.padlocks, 0) + p_qty else coalesce(v_row.padlocks, 0) end,
    rod_tier = case when p_rod_tier > 0 then p_rod_tier else coalesce(v_row.rod_tier, 0) end,
    updated_at = now()
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'total_cost', v_total,
    'balance', v_row.balance,
    'loan_boost', v_row.loan_boost,
    'luck_charges', v_row.luck_charges,
    'payout_boost', v_row.payout_boost,
    'padlocks', v_row.padlocks,
    'rod_tier', v_row.rod_tier
  );
end;
$$;

create or replace function public.start_coinflip_bet(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_bet bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.economy%rowtype;
  v_boosted boolean := false;
begin
  if p_bet <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  if v_row.balance < p_bet then
    return jsonb_build_object('ok', false, 'balance', v_row.balance);
  end if;

  v_boosted := coalesce(v_row.luck_active_uses, 0) > 0;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance - p_bet,
    luck_active_uses = case when v_boosted then v_row.luck_active_uses - 1 else coalesce(v_row.luck_active_uses, 0) end,
    updated_at = now()
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'balance', v_row.balance,
    'boosted', v_boosted,
    'luck_charges', v_row.luck_charges,
    'luck_active_uses', v_row.luck_active_uses
  );
end;
$$;

create or replace function public.use_economy_item(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_item_id text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.economy%rowtype;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  if p_item_id = 'boost_luck' then
    if coalesce(v_row.luck_charges, 0) <= 0 then
      return jsonb_build_object('ok', false, 'reason', 'NO_STOCK', 'luck_charges', 0);
    end if;
    update public.economy
    set
      jid = coalesce(nullif(p_jid, ''), economy.jid),
      name = coalesce(nullif(p_name, ''), economy.name),
      luck_charges = v_row.luck_charges - 1,
      luck_active_uses = coalesce(v_row.luck_active_uses, 0) + 8,
      updated_at = now()
    where player_id = p_player_id
    returning * into v_row;
    return jsonb_build_object(
      'ok', true,
      'item_id', 'boost_luck',
      'luck_charges', v_row.luck_charges,
      'luck_active_uses', v_row.luck_active_uses
    );
  end if;

  if p_item_id = 'boost_payout' then
    if coalesce(v_row.payout_boost, 0) <= 0 then
      return jsonb_build_object('ok', false, 'reason', 'NO_STOCK', 'payout_boost', 0);
    end if;
    update public.economy
    set
      jid = coalesce(nullif(p_jid, ''), economy.jid),
      name = coalesce(nullif(p_name, ''), economy.name),
      payout_boost = v_row.payout_boost - 1,
      payout_boost_uses = coalesce(v_row.payout_boost_uses, 0) + 8,
      updated_at = now()
    where player_id = p_player_id
    returning * into v_row;
    return jsonb_build_object(
      'ok', true,
      'item_id', 'boost_payout',
      'payout_boost', v_row.payout_boost,
      'payout_boost_uses', v_row.payout_boost_uses
    );
  end if;

  if p_item_id = 'boost_loan' then
    if coalesce(v_row.loan_boost, 0) <= 0 then
      return jsonb_build_object('ok', false, 'reason', 'NO_STOCK', 'loan_boost', 0);
    end if;
    if coalesce(v_row.loan_boost_active, false) then
      return jsonb_build_object('ok', false, 'reason', 'ALREADY_ACTIVE', 'loan_boost', v_row.loan_boost);
    end if;
    update public.economy
    set
      jid = coalesce(nullif(p_jid, ''), economy.jid),
      name = coalesce(nullif(p_name, ''), economy.name),
      loan_boost = v_row.loan_boost - 1,
      loan_boost_active = true,
      updated_at = now()
    where player_id = p_player_id
    returning * into v_row;
    return jsonb_build_object(
      'ok', true,
      'item_id', 'boost_loan',
      'loan_boost', v_row.loan_boost,
      'loan_boost_active', true
    );
  end if;

  return jsonb_build_object('ok', false, 'reason', 'NOT_USABLE');
end;
$$;

create or replace function public.claim_economy_fish(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_rewards jsonb default '[0,0,0]'::jsonb,
  p_cooldown_seconds integer default 180
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.economy%rowtype;
  v_next_fish timestamptz;
  v_tier integer;
  v_reward bigint;
  v_boosted boolean := false;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  v_tier := coalesce(v_row.rod_tier, 0);
  if v_tier <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'NO_ROD', 'rod_tier', 0);
  end if;

  if v_row.last_fish_at is not null then
    v_next_fish := v_row.last_fish_at + make_interval(secs => p_cooldown_seconds);
    if v_next_fish > v_now then
      return jsonb_build_object(
        'ok', false,
        'reason', 'COOLDOWN',
        'rod_tier', v_tier,
        'balance', v_row.balance,
        'next_fish_at', v_next_fish
      );
    end if;
  end if;

  v_reward := coalesce((p_rewards ->> (v_tier - 1))::bigint, 0);
  v_boosted := coalesce(v_row.payout_boost_uses, 0) > 0;
  if v_boosted then
    v_reward := round(v_reward * 1.059)::bigint;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance + v_reward,
    last_fish_at = v_now,
    payout_boost_uses = case when v_boosted then v_row.payout_boost_uses - 1 else coalesce(v_row.payout_boost_uses, 0) end,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  perform public.add_economy_quest_progress(p_player_id, 'fish', p_jid, p_name);

  return jsonb_build_object(
    'ok', true,
    'rod_tier', v_tier,
    'reward', v_reward,
    'boost', case when v_boosted then 1 else 0 end,
    'balance', v_row.balance,
    'next_fish_at', v_now + make_interval(secs => p_cooldown_seconds)
  );
end;
$$;

create or replace function public.calc_bank_interest(
  p_bank bigint,
  p_since timestamptz,
  p_now timestamptz
)
returns table(new_bank bigint, interest_earned bigint, hours_applied integer, new_since timestamptz)
language plpgsql
as $$
declare
  v_hours integer := 0;
  v_eff integer := 0;
  v_bal bigint := coalesce(p_bank, 0);
  v_i integer;
begin
  if v_bal <= 0 then
    return query select 0::bigint, 0::bigint, 0, null::timestamptz;
    return;
  end if;
  if p_since is null or p_now <= p_since then
    return query select v_bal, 0::bigint, 0, coalesce(p_since, p_now);
    return;
  end if;
  v_hours := floor(extract(epoch from (p_now - p_since)) / 3600.0)::integer;
  if v_hours <= 0 then
    return query select v_bal, 0::bigint, 0, p_since;
    return;
  end if;
  v_eff := least(v_hours, 168);
  for v_i in 1..v_eff loop
    v_bal := least(1000000000000::bigint, v_bal + floor(v_bal * 0.004)::bigint);
  end loop;
  return query select
    v_bal,
    greatest(0::bigint, v_bal - p_bank),
    v_eff,
    case when v_hours > 168 then p_now else p_since + make_interval(hours => v_hours) end;
end;
$$;

create or replace function public.get_economy_bank(
  p_player_id text,
  p_jid text default '',
  p_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.economy%rowtype;
  v_calc record;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  select * into v_calc
  from public.calc_bank_interest(coalesce(v_row.bank_balance, 0), v_row.bank_interest_at, v_now);

  if v_calc.interest_earned > 0 or v_row.bank_interest_at is distinct from v_calc.new_since then
    update public.economy
    set
      jid = coalesce(nullif(p_jid, ''), economy.jid),
      name = coalesce(nullif(p_name, ''), economy.name),
      bank_balance = v_calc.new_bank,
      bank_interest_at = v_calc.new_since,
      updated_at = v_now
    where player_id = p_player_id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'balance', v_row.balance,
    'bank_balance', coalesce(v_row.bank_balance, 0),
    'interest_earned', v_calc.interest_earned,
    'hours_applied', v_calc.hours_applied,
    'next_interest_at', case when coalesce(v_row.bank_balance, 0) > 0 and v_calc.new_since is not null then v_calc.new_since + interval '1 hour' else null end
  );
end;
$$;

create or replace function public.deposit_economy_bank(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_amount bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.economy%rowtype;
  v_calc record;
begin
  if p_amount <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  select * into v_calc
  from public.calc_bank_interest(coalesce(v_row.bank_balance, 0), v_row.bank_interest_at, v_now);

  if v_row.balance < p_amount then
    return jsonb_build_object(
      'ok', false,
      'reason', 'INSUFFICIENT_BALANCE',
      'balance', v_row.balance,
      'bank_balance', v_calc.new_bank
    );
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance - p_amount,
    bank_balance = v_calc.new_bank + p_amount,
    bank_interest_at = v_now,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'amount', p_amount,
    'balance', v_row.balance,
    'bank_balance', v_row.bank_balance,
    'interest_earned', v_calc.interest_earned,
    'hours_applied', v_calc.hours_applied,
    'next_interest_at', v_now + interval '1 hour'
  );
end;
$$;

create or replace function public.withdraw_economy_bank(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_amount bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.economy%rowtype;
  v_calc record;
  v_remaining bigint := 0;
begin
  if p_amount <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row
  from public.economy
  where player_id = p_player_id
  for update;

  select * into v_calc
  from public.calc_bank_interest(coalesce(v_row.bank_balance, 0), v_row.bank_interest_at, v_now);

  if v_calc.new_bank < p_amount then
    return jsonb_build_object(
      'ok', false,
      'reason', 'INSUFFICIENT_BANK',
      'balance', v_row.balance,
      'bank_balance', v_calc.new_bank
    );
  end if;

  v_remaining := v_calc.new_bank - p_amount;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance + p_amount,
    bank_balance = v_remaining,
    bank_interest_at = case when v_remaining > 0 then v_calc.new_since else null end,
    updated_at = v_now
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'amount', p_amount,
    'balance', v_row.balance,
    'bank_balance', v_row.bank_balance,
    'interest_earned', v_calc.interest_earned,
    'hours_applied', v_calc.hours_applied,
    'next_interest_at', case when v_remaining > 0 and v_calc.new_since is not null then v_calc.new_since + interval '1 hour' else null end
  );
end;
$$;

create or replace function public.rob_economy_player(
  p_attacker_id text,
  p_attacker_jid text default '',
  p_attacker_name text default '',
  p_target_id text default '',
  p_target_jid text default '',
  p_success boolean default false,
  p_steal_pct integer default 20,
  p_cooldown_seconds integer default 600,
  p_target_cooldown_seconds integer default 1800,
  p_min_balance bigint default 10000,
  p_max_steal bigint default 150000,
  p_padlock_fine bigint default 15000
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_att public.economy%rowtype;
  v_tgt public.economy%rowtype;
  v_next_rob timestamptz;
  v_next_robbed timestamptz;
  v_steal bigint := 0;
  v_fine bigint := 0;
begin
  if coalesce(p_attacker_id, '') = '' or coalesce(p_target_id, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_INPUT');
  end if;

  if p_attacker_id = p_target_id then
    return jsonb_build_object('ok', false, 'reason', 'SELF_ROB');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_attacker_id, coalesce(p_attacker_jid, ''), coalesce(p_attacker_name, ''))
  on conflict (player_id) do nothing;

  insert into public.economy (player_id, jid, name)
  values (p_target_id, coalesce(p_target_jid, ''), '')
  on conflict (player_id) do nothing;

  if p_attacker_id < p_target_id then
    select * into v_att from public.economy where player_id = p_attacker_id for update;
    select * into v_tgt from public.economy where player_id = p_target_id for update;
  else
    select * into v_tgt from public.economy where player_id = p_target_id for update;
    select * into v_att from public.economy where player_id = p_attacker_id for update;
  end if;

  if v_att.last_rob_at is not null then
    v_next_rob := v_att.last_rob_at + make_interval(secs => p_cooldown_seconds);
    if v_next_rob > v_now then
      return jsonb_build_object(
        'ok', false,
        'reason', 'COOLDOWN',
        'next_rob_at', v_next_rob,
        'attacker_balance', v_att.balance
      );
    end if;
  end if;

  if v_att.balance < p_min_balance then
    return jsonb_build_object(
      'ok', false,
      'reason', 'ATTACKER_POOR',
      'attacker_balance', v_att.balance
    );
  end if;

  if v_tgt.balance < p_min_balance then
    return jsonb_build_object(
      'ok', false,
      'reason', 'TARGET_POOR',
      'target_balance', v_tgt.balance
    );
  end if;

  if v_tgt.last_robbed_at is not null then
    v_next_robbed := v_tgt.last_robbed_at + make_interval(secs => p_target_cooldown_seconds);
    if v_next_robbed > v_now then
      return jsonb_build_object(
        'ok', false,
        'reason', 'TARGET_COOLDOWN',
        'next_robbed_at', v_next_robbed
      );
    end if;
  end if;

  if coalesce(v_tgt.padlocks, 0) > 0 then
    v_fine := least(v_att.balance, p_padlock_fine);

    update public.economy
    set
      jid = coalesce(nullif(p_attacker_jid, ''), economy.jid),
      name = coalesce(nullif(p_attacker_name, ''), economy.name),
      balance = v_att.balance - v_fine,
      last_rob_at = v_now,
      updated_at = v_now
    where player_id = p_attacker_id
    returning * into v_att;

    update public.economy
    set
      jid = coalesce(nullif(p_target_jid, ''), economy.jid),
      padlocks = v_tgt.padlocks - 1,
      updated_at = v_now
    where player_id = p_target_id
    returning * into v_tgt;

    return jsonb_build_object(
      'ok', false,
      'reason', 'PADLOCKED',
      'fine', v_fine,
      'attacker_balance', v_att.balance,
      'padlocks', v_tgt.padlocks
    );
  end if;

  if p_success then
    v_steal := least(
      v_tgt.balance,
      p_max_steal,
      greatest(1000::bigint, floor(v_tgt.balance * (p_steal_pct / 100.0))::bigint)
    );

    update public.economy
    set
      jid = coalesce(nullif(p_attacker_jid, ''), economy.jid),
      name = coalesce(nullif(p_attacker_name, ''), economy.name),
      balance = v_att.balance + v_steal,
      last_rob_at = v_now,
      updated_at = v_now
    where player_id = p_attacker_id
    returning * into v_att;

    update public.economy
    set
      jid = coalesce(nullif(p_target_jid, ''), economy.jid),
      balance = v_tgt.balance - v_steal,
      last_robbed_at = v_now,
      updated_at = v_now
    where player_id = p_target_id
    returning * into v_tgt;

    return jsonb_build_object(
      'ok', true,
      'robbed', true,
      'amount', v_steal,
      'attacker_balance', v_att.balance,
      'target_balance', v_tgt.balance
    );
  end if;

  v_fine := least(
    v_att.balance,
    greatest(5000::bigint, least(50000::bigint, floor(v_att.balance * 0.2)::bigint))
  );

  update public.economy
  set
    jid = coalesce(nullif(p_attacker_jid, ''), economy.jid),
    name = coalesce(nullif(p_attacker_name, ''), economy.name),
    balance = v_att.balance - v_fine,
    last_rob_at = v_now,
    updated_at = v_now
  where player_id = p_attacker_id
  returning * into v_att;

  update public.economy
  set
    jid = coalesce(nullif(p_target_jid, ''), economy.jid),
    balance = v_tgt.balance + v_fine,
    updated_at = v_now
  where player_id = p_target_id
  returning * into v_tgt;

  return jsonb_build_object(
    'ok', true,
    'robbed', false,
    'fine', v_fine,
    'attacker_balance', v_att.balance,
    'target_balance', v_tgt.balance
  );
end;
$$;


-- Daily quest: progres disimpan di kolom economy, reset 12:00 WIB (sama dengan daily).
create or replace function public.get_economy_quest(p_player_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period bigint := floor((extract(epoch from now()) - 18000) / 86400)::bigint;
  v_row public.economy%rowtype;
begin
  select * into v_row from public.economy where player_id = p_player_id;
  if not found or v_row.quest_period <> v_period then
    return jsonb_build_object('period', v_period, 'work', 0, 'fish', 0, 'game', 0, 'claimed', false);
  end if;
  return jsonb_build_object(
    'period', v_period,
    'work', coalesce(v_row.quest_work, 0),
    'fish', coalesce(v_row.quest_fish, 0),
    'game', coalesce(v_row.quest_game, 0),
    'claimed', coalesce(v_row.quest_claimed, false)
  );
end;
$$;

create or replace function public.add_economy_quest_progress(
  p_player_id text,
  p_kind text,
  p_jid text default '',
  p_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period bigint := floor((extract(epoch from now()) - 18000) / 86400)::bigint;
  v_row public.economy%rowtype;
  v_work integer := 0;
  v_fish integer := 0;
  v_game integer := 0;
begin
  if p_kind not in ('work', 'fish', 'game') then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_KIND');
  end if;

  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row from public.economy where player_id = p_player_id for update;

  if v_row.quest_period = v_period then
    v_work := coalesce(v_row.quest_work, 0);
    v_fish := coalesce(v_row.quest_fish, 0);
    v_game := coalesce(v_row.quest_game, 0);
  end if;

  if p_kind = 'work' then v_work := v_work + 1;
  elsif p_kind = 'fish' then v_fish := v_fish + 1;
  else v_game := v_game + 1;
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    quest_period = v_period,
    quest_work = v_work,
    quest_fish = v_fish,
    quest_game = v_game,
    quest_claimed = case when v_row.quest_period = v_period then coalesce(v_row.quest_claimed, false) else false end,
    updated_at = now()
  where player_id = p_player_id;

  return jsonb_build_object('ok', true, 'period', v_period, 'work', v_work, 'fish', v_fish, 'game', v_game);
end;
$$;

create or replace function public.claim_economy_quest(
  p_player_id text,
  p_jid text default '',
  p_name text default '',
  p_work_target integer default 1,
  p_fish_target integer default 2,
  p_game_target integer default 3,
  p_reward bigint default 75000
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period bigint := floor((extract(epoch from now()) - 18000) / 86400)::bigint;
  v_row public.economy%rowtype;
begin
  insert into public.economy (player_id, jid, name)
  values (p_player_id, coalesce(p_jid, ''), coalesce(p_name, ''))
  on conflict (player_id) do nothing;

  select * into v_row from public.economy where player_id = p_player_id for update;

  if v_row.quest_period <> v_period then
    return jsonb_build_object('ok', false, 'reason', 'NO_PROGRESS');
  end if;
  if coalesce(v_row.quest_claimed, false) then
    return jsonb_build_object('ok', false, 'reason', 'ALREADY_CLAIMED', 'balance', v_row.balance);
  end if;
  if coalesce(v_row.quest_work, 0) < p_work_target
     or coalesce(v_row.quest_fish, 0) < p_fish_target
     or coalesce(v_row.quest_game, 0) < p_game_target then
    return jsonb_build_object('ok', false, 'reason', 'INCOMPLETE', 'balance', v_row.balance);
  end if;

  update public.economy
  set
    jid = coalesce(nullif(p_jid, ''), economy.jid),
    name = coalesce(nullif(p_name, ''), economy.name),
    balance = v_row.balance + p_reward,
    quest_claimed = true,
    updated_at = now()
  where player_id = p_player_id
  returning * into v_row;

  return jsonb_build_object('ok', true, 'reward', p_reward, 'balance', v_row.balance);
end;
$$;
