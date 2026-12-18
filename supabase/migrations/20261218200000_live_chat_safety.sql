-- Account-level Live Chat strikes. Only trusted gateways and project owners can call these RPCs.
create table public.live_chat_safety_accounts (
  player_id uuid primary key references auth.users(id) on delete cascade,
  strikes smallint not null default 0 check (strikes between 0 and 3),
  restored_at timestamptz not null default '-infinity',
  restore_count integer not null default 0
);

create table public.live_chat_safety_attempts (
  player_id uuid not null references public.live_chat_safety_accounts(player_id) on delete cascade,
  request_hash text not null,
  message_hash text not null,
  decision smallint not null check (decision between 0 and 3),
  created_at timestamptz not null,
  restore_count integer not null,
  primary key (player_id, request_hash)
);

create index live_chat_safety_attempts_recent
  on public.live_chat_safety_attempts (player_id, restore_count, created_at desc);

alter table public.live_chat_safety_accounts enable row level security;
alter table public.live_chat_safety_attempts enable row level security;
revoke all on public.live_chat_safety_accounts, public.live_chat_safety_attempts
  from public, anon, authenticated;

create function public.live_chat_moderate(
  p_player uuid,
  p_request text default null,
  p_message text default null,
  p_violation boolean default false,
  p_check_repeat boolean default false
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  current_strikes integer;
  current_restore_count integer;
  prior_message text;
  prior_decision integer;
  moment timestamptz;
  decision integer := 0;
begin
  if p_request is null then
    select strikes into current_strikes from public.live_chat_safety_accounts
      where player_id = p_player;
    return case when current_strikes = 3 then 3 else 0 end;
  end if;
  if p_request !~ '^[0-9a-f]{64}$' or p_message is null or p_message !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Live Chat attempt';
  end if;

  insert into public.live_chat_safety_accounts (player_id) values (p_player)
    on conflict (player_id) do nothing;
  select strikes, restore_count into current_strikes, current_restore_count
    from public.live_chat_safety_accounts where player_id = p_player for update;
  if current_strikes = 3 then
    return 3;
  end if;

  moment := pg_catalog.clock_timestamp();
  select message_hash, a.decision into prior_message, prior_decision
    from public.live_chat_safety_attempts a
    where player_id = p_player and request_hash = p_request;
  if found then
    return case when prior_message = p_message then prior_decision else 4 end;
  end if;

  if p_violation or (
    select count(*) >= 6 from public.live_chat_safety_attempts
      where player_id = p_player and restore_count = current_restore_count
        and created_at > moment - interval '12 seconds'
  ) or (p_check_repeat and (
    select count(*) >= 2 from public.live_chat_safety_attempts
      where player_id = p_player and restore_count = current_restore_count
        and message_hash = p_message and created_at > moment - interval '45 seconds'
  )) then
    decision := current_strikes + 1;
    update public.live_chat_safety_accounts set strikes = decision where player_id = p_player;
  end if;

  -- Retain recent request decisions for safe retries; retain the account strike count independently.
  delete from public.live_chat_safety_attempts
    where player_id = p_player and created_at < moment - interval '1 day';
  insert into public.live_chat_safety_attempts
    (player_id, request_hash, message_hash, decision, created_at, restore_count)
    values (p_player, p_request, p_message, decision, moment, current_restore_count);
  return decision;
end;
$$;

create function public.restore_live_chat_access(p_player uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.live_chat_safety_accounts
    set strikes = 0, restored_at = pg_catalog.clock_timestamp(), restore_count = restore_count + 1
    where player_id = p_player and strikes > 0;
  return found;
end;
$$;

revoke all on function public.live_chat_moderate(uuid, text, text, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.live_chat_moderate(uuid, text, text, boolean, boolean)
  to service_role;
-- Owner restoration is available through the project's SQL Editor.
revoke all on function public.restore_live_chat_access(uuid)
  from public, anon, authenticated, service_role;
